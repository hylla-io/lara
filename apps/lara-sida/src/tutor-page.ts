/**
 * The tutor: one input, the conversation, hints before answers, and pointers that open the
 * concept in the course. What it is asked about comes from the hash (#concept=<id>, #problem=<id>
 * or #unit=<id>), set by the course's "Ask the tutor" links, and shows as a chip the person can
 * remove; each place keeps its own conversation. Under the box, one quiet action makes an explainer:
 * "Explain this to me" of the place, or "Show me" of what is typed. The page asks the server first
 * whether the tutor is on (GET /api/tutor): when it is not, it says so in one calm sentence and
 * offers no input, so nothing can be asked that cannot be answered. The conversation is the
 * server's, read back on each visit. Replies are model output: text only; their mathematics, inline ($x^2$, $2$)
 * or on its own line, is drawn through the shared renderer (math-inline.ts), never set as HTML.
 */
import type { TutorBlockView } from "lara-delat";
import { API_COURSE_GRAPH, asCourse, asGraph, asProblem, courseHref, routePath, sentence } from "./course-data.ts";
import { announce, el, getJson, must, postJson } from "./dom.ts";
import { inlineMathNodes } from "./math-inline.ts";
import { mathSvg } from "./math-view.ts";
import { mountShell } from "./shell.ts";
import { inApplet, needsMacWords } from "./transport.ts";
import { appletParts } from "./applet-boot.ts";
import { type DeviceHost, deviceModel, deviceState } from "./device-models.ts";
import { deviceFailure } from "./device-settings.ts";
import { askOnDevice, type DevicePlace, keptTurnsAt, OFFLINE_TUTOR_LEDE } from "./device-tutor.ts";
import type { CostView } from "lara-delat";
import { type About, aboutHash, aboutPlace, addCost, API_TUTOR_ASK, askBody, askFailure, asTutorReply, asTutorState, costWords, explainAction, followUps, parseAbout, proseOfMath, statePath, todayCostWords, type TutorPiece, tutorPieces, type Turn, tutorWho, unitHref } from "./tutor-data.ts";
import { makeHref } from "./explainer-data.ts";

const shell = mountShell({ place: "tutor", trail: [{ label: "Tutor" }] });
shell.sync(null);

const thread = must<HTMLOListElement>("#thread");
const form = must<HTMLFormElement>("#ask-form");
const box = must<HTMLTextAreaElement>("#q");
const ask = must<HTMLButtonElement>("#ask");
const off = must<HTMLElement>("#off");
const offWords = must<HTMLElement>("#off-words");
const aboutLine = must<HTMLElement>("#about");
const aboutName = must<HTMLAnchorElement>("#about-name");
const aboutDrop = must<HTMLButtonElement>("#about-drop");
const lede = must<HTMLElement>("#lede");
const explain = must<HTMLAnchorElement>("#explain");

let about: About = parseAbout(location.hash);
const titles = new Map<string, string>();
const books = new Map<string, string>();

// ---- the thread: the server keeps it ------------------------------------------------------------

let turns: Turn[] = [];
let on = false;
/** Inside Zephium with the Mac off and a connection chosen: the tutor runs on this device. */
let onDevice = false;
/** The question being answered on this device; aborted when the page or the place is left, which cancels its stream. */
let asking: AbortController | null = null;
addEventListener("pagehide", () => asking?.abort());

/** Where the page asks, as the device's tutor names it, with the name the page knows. */
function devicePlace(): DevicePlace {
  const p = aboutPlace(about);
  if (p === null) return null;
  return { kind: p.kind, id: p.id, title: p.kind === "unit" ? placeTitle : (titles.get(p.id) ?? null) };
}

/** One small line that opens an idea in the course, with where the books say it when they do. */
function pointerLine(conceptId: string | null, text: string, where: string | null): HTMLElement {
  if (conceptId === null) return el("p", { class: "ref small muted", text: "In your books: " + text });
  const link = el("a", { text, attrs: { href: courseHref({ kind: "concept", id: conceptId }) } });
  return el("p", { class: "ref small" }, where === null ? [link] : [link, el("span", { class: "muted", text: " · " + where })]);
}

function blockNode(b: TutorBlockView, hints: number): HTMLElement {
  switch (b.kind) {
    case "text":
      return el("p", {}, inlineMathNodes(b.text));
    case "math": {
      // A sentence sent as mathematics reads as a sentence, its symbols set inline.
      const prose = proseOfMath(b.latex);
      if (prose !== null) return el("p", {}, inlineMathNodes(prose));
      const svg = mathSvg({ latex: b.latex, em: 19 });
      return el("div", { class: "bmath" }, [svg ?? el("code", { text: b.latex })]);
    }
    case "concept":
      return pointerLine(b.conceptId, b.text && b.text.trim() !== "" ? b.text : (titles.get(b.conceptId) ?? "Open the idea"), null);
    case "section":
      return pointerLine(null, [books.get(b.source) ?? b.source, b.chapter, b.section].filter((x) => x).join(", ") + (b.text ? ". " + b.text : ""), null);
    case "hint": {
      // The line above already says it is a hint; a number shows only when there are several.
      const text = el("p", {}, inlineMathNodes(b.text));
      return el("div", { class: "hint" }, hints > 1 ? [el("p", { class: "hint-n", text: "Hint " + b.level }), text] : [text]);
    }
    case "answer":
      return el("div", { class: "answer" }, [el("p", {}, inlineMathNodes(b.text))]);
    case "next": {
      const p = el("p", {}, ["Next: ", ...inlineMathNodes(b.text)]);
      return b.conceptId ? el("div", {}, [p, pointerLine(b.conceptId, titles.get(b.conceptId) ?? "Open the idea", null)]) : p;
    }
    case "check": {
      const parts: Node[] = [el("p", {}, inlineMathNodes(b.question))];
      if (b.answer) parts.push(el("details", { class: "more" }, [el("summary", { text: "Show the answer" }), el("div", { class: "body" }, [el("p", {}, inlineMathNodes(b.answer))])]));
      return el("div", { class: "check" }, parts);
    }
    case "unsure":
      return el("p", { class: "muted" }, inlineMathNodes(b.text));
    case "remember":
      return el("p", { class: "small muted" }, ["Noted: ", ...inlineMathNodes(b.text)]);
  }
}

function pieceNode(p: TutorPiece, hints: number): HTMLElement {
  return p.kind === "pointer" ? pointerLine(p.conceptId, p.text, p.where) : blockNode(p.block, hints);
}

function turnNode(t: Turn, last: boolean): HTMLLIElement {
  if (t.who === "you") return el("li", { class: "msg you" }, [el("div", { class: "who", text: "You" }), el("div", { class: "body" }, inlineMathNodes(t.text))]);
  const hints = t.blocks.filter((b) => b.kind === "hint").length;
  const pieces = tutorPieces(t.blocks, { concept: (id) => titles.get(id), book: (id) => books.get(id) });
  const body = el("div", { class: "body" }, pieces.map((p) => pieceNode(p, hints)));
  if (last && on) {
    const asks = followUps(t, about).map((f, i) => {
      const b = el("button", { class: "btn", text: f.label, attrs: { type: "button" } });
      b.addEventListener("click", () => void send(f.question));
      return b;
    });
    if (asks.length > 0) body.append(el("div", { class: "btns", attrs: { role: "group", "aria-label": "Ask on" } }, asks));
  }
  // What this answer cost, said once, quietly, under the answer just given; a reload or the next question drops it.
  if (fresh !== null && fresh.turn === t) body.append(el("p", { class: "small muted cost", text: fresh.words }));
  return el("li", { class: "msg tutor" }, [el("div", { class: "who", text: tutorWho(t.blocks) }), body]);
}

/** The answer just given and the words of what it cost; null once another question is asked. */
let fresh: { readonly turn: Turn; readonly words: string } | null = null;
/** Today's calls and their cost, from GET /api/tutor, with each answer since added. */
let today: CostView | null = null;
const GOES = "Your question, and the idea it is about, go to the tutor's model. At most 50 questions a day.";

/** The line under the box: where a question goes, the daily limit, and today's total cost behind them. */
function drawGoes(): void {
  const goes = document.querySelector(".xr-under .goes");
  if (goes === null || onDevice) return;
  const t = todayCostWords(today);
  goes.textContent = t === null ? GOES : GOES + " " + t;
}

function drawThread(): void {
  thread.replaceChildren(...turns.map((t, i) => turnNode(t, i === turns.length - 1)));
  thread.hidden = turns.length === 0;
  // Off, the one sentence says why and stays; on, the lede goes once there is a conversation.
  lede.hidden = on && turns.length > 0 && !onDevice;
}

// ---- what it is about ----------------------------------------------------------------------------

/** The place's name the server gave, for a unit, whose title the graph does not hold. */
let placeTitle: string | null = null;

function drawAbout(): void {
  // The place is said once, as a chip the person can remove; the trail stays "Tutor".
  const p = aboutPlace(about);
  if (p === null || !on) {
    aboutLine.hidden = true;
    drawExplain();
    return;
  }
  const name = (p.kind === "unit" ? placeTitle : titles.get(p.id)) ?? placeTitle ?? (p.kind === "concept" ? "an idea" : p.kind === "problem" ? "a problem" : "a unit");
  aboutName.textContent = name;
  aboutName.href = p.kind === "unit" ? unitHref(p.id) : courseHref({ kind: p.kind, id: p.id });
  aboutDrop.setAttribute("aria-label", "Remove " + name + ": ask about anything");
  aboutLine.hidden = false;
  drawExplain();
}

/** The quiet second action: an explainer of the place, or "Show me" what is typed; none when neither is there. */
function drawExplain(): void {
  const action = on ? explainAction(box.value, about) : null;
  explain.hidden = action === null;
  if (action === null) return;
  explain.textContent = action.label;
  explain.href = makeHref(action.ask);
}
box.addEventListener("input", drawExplain);

aboutDrop.addEventListener("click", () => {
  about = null;
  history.replaceState(null, "", location.pathname);
  // The chip goes at once, and with it the place's turns; the talk about nothing in particular is read.
  turns = [];
  drawAbout();
  drawThread();
  void start();
  box.focus();
});

addEventListener("hashchange", () => {
  // The skip link's "#q" is not a change of subject.
  if (location.hash !== "" && !/^#(concept|problem|unit)=/.test(location.hash)) return;
  about = parseAbout(location.hash);
  // Each place keeps its own conversation: the new place's turns are read.
  void start();
});

async function names(): Promise<void> {
  const [course, graph] = await Promise.all([getJson(routePath({ kind: "today" })), getJson(API_COURSE_GRAPH)]);
  for (const b of asCourse(course.body)?.books ?? []) books.set(b.id, b.title);
  for (const n of asGraph(graph.body)?.nodes ?? []) titles.set(n.id, n.title);
  if (about !== null && "problem" in about && !titles.has(about.problem)) {
    const p = await getJson(routePath({ kind: "problem", id: about.problem }));
    const prob = p.status === 200 ? asProblem(p.body)?.problem : null;
    if (prob) titles.set(prob.id, prob.title);
  }
}

// ---- asking --------------------------------------------------------------------------------------

let busy = false;

async function send(question: string): Promise<void> {
  if (busy) return;
  const made = askBody(question, about);
  if ("problem" in made) {
    showOff(made.problem, false);
    box.focus();
    return;
  }
  busy = true;
  fresh = null;
  ask.setAttribute("aria-disabled", "true");
  off.hidden = true;
  const asked: Turn = { who: "you", text: question.trim() };
  turns.push(asked);
  drawThread();
  const waiting = el("li", { class: "msg tutor" }, [el("div", { class: "who", text: "Tutor" }), el("div", { class: "body thinking" }, [el("span", { class: "spin", attrs: { "aria-hidden": "true" } }), "Thinking…"])]);
  thread.append(waiting);
  waiting.scrollIntoView({ block: "nearest" });
  if (onDevice) return sendOnDevice(question, asked, waiting);
  const res = await postJson(API_TUTOR_ASK, made.body);
  busy = false;
  ask.setAttribute("aria-disabled", "false");
  waiting.remove();
  const reply = res.status === 200 ? asTutorReply(res.body) : null;
  if (reply === null || !reply.on) {
    // Not answered: the question goes back into the box, and the page says why.
    turns = turns.filter((t) => t !== asked);
    drawThread();
    if (box.value.trim() === "") box.value = question.trim();
    showOff(reply && !reply.on ? reply.reason : res.status === null ? needsMacWords(askFailure(res.status, res.body)) : askFailure(res.status, res.body), true);
    return;
  }
  box.value = "";
  drawExplain();
  const answered: Turn = { who: "tutor", blocks: reply.blocks, hintLevel: reply.hintLevel, gaveAnswer: reply.gaveAnswer };
  turns.push(answered);
  const words = costWords(reply.cost);
  fresh = words === null ? null : { turn: answered, words };
  if (reply.cost !== undefined) today = addCost(today, reply.cost);
  drawThread();
  drawGoes();
  thread.lastElementChild?.scrollIntoView({ block: "start" });
  announce(tutorWho(reply.blocks) + ": " + (thread.lastElementChild?.querySelector(".body")?.textContent ?? ""));
}

/** One question answered on this device: the answer streams in, and is drawn once it has passed the tutor's checks. */
async function sendOnDevice(question: string, asked: Turn, waiting: HTMLLIElement): Promise<void> {
  const applet = appletParts();
  const state = applet === null ? null : await deviceState(applet.host as unknown as DeviceHost);
  const body = waiting.querySelector(".body");
  let written = 0;
  const controller = new AbortController();
  asking = controller;
  let reply: Awaited<ReturnType<typeof askOnDevice>> | null = null;
  let failure: string | null = null;
  if (applet === null || state === null || state.kind !== "ready") failure = "The tutor cannot be reached just now. Try again in a moment.";
  else {
    const host = applet.host as unknown as DeviceHost;
    try {
      reply = await askOnDevice(
        { model: deviceModel("tutor", { host, events: globalThis, connection: state.connection, settings: state.settings }), kv: host.kv },
        {
          question: question.trim(),
          place: devicePlace(),
          signal: controller.signal,
          onDelta: (t) => {
            written += t.length;
            if (body !== null) body.lastChild!.textContent = "Writing the answer on this device… " + written.toLocaleString("en-US") + " characters";
          },
        },
      );
    } catch (e) {
      failure = deviceFailure(e);
    }
  }
  if (asking === controller) asking = null;
  busy = false;
  ask.setAttribute("aria-disabled", "false");
  waiting.remove();
  if (controller.signal.aborted) {
    turns = turns.filter((t) => t !== asked);
    drawThread();
    return;
  }
  if (reply === null) {
    turns = turns.filter((t) => t !== asked);
    drawThread();
    if (box.value.trim() === "") box.value = question.trim();
    showOff(failure ?? "The tutor could not answer just now. Try again in a moment.", true);
    return;
  }
  box.value = "";
  drawExplain();
  turns.push({ who: "tutor", blocks: reply.blocks as unknown as TutorBlockView[], hintLevel: reply.hintLevel, gaveAnswer: reply.gaveAnswer });
  drawThread();
  thread.lastElementChild?.scrollIntoView({ block: "start" });
  announce(tutorWho(reply.blocks as unknown as TutorBlockView[]) + ": " + (thread.lastElementChild?.querySelector(".body")?.textContent ?? ""));
}

function showOff(words: string, loud: boolean): void {
  offWords.textContent = words;
  off.hidden = false;
  off.setAttribute("role", loud ? "alert" : "status");
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void send(box.value);
});
box.addEventListener("keydown", (e) => {
  // Enter asks; Shift-Enter starts a new line.
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    void send(box.value);
  }
});

/** Asks the server whether the tutor is on and for the kept conversation; off, no input is shown. */
async function start(): Promise<void> {
  // A question still being answered for another place stops here.
  asking?.abort();
  const [state] = await Promise.all([getJson(statePath(about)), names()]);
  onDevice = false;
  if (state.status === null && inApplet() && (await startOnDevice())) return;
  const s = state.status === 200 ? asTutorState(state.body) : null;
  const place = (state.body as { place?: { title?: unknown } } | null)?.place;
  placeTitle = typeof place?.title === "string" ? place.title : null;
  on = s?.on === true;
  turns = s?.turns ?? [];
  fresh = null;
  today = s?.today ?? null;
  drawGoes();
  if (!on) lede.textContent = s === null ? needsMacWords("The tutor cannot be reached just now. Try again in a moment.") : sentence(s.reason ?? "The tutor is not switched on on your Mac yet");
  form.hidden = !on;
  drawAbout();
  drawThread();
  if (turns.length > 0) thread.lastElementChild?.scrollIntoView({ block: "start" });
}
/** The Mac does not answer: with a chosen connection, the tutor runs on this device; false when it cannot. */
async function startOnDevice(): Promise<boolean> {
  const applet = appletParts();
  if (applet === null) return false;
  const s = await deviceState(applet.host as unknown as DeviceHost);
  if (s.kind !== "ready") {
    lede.textContent = needsMacWords("The tutor cannot be reached just now.") + " " + (s.kind === "no-connections" ? "Add a connection in Zephium's Settings › Applets to ask the tutor with the Mac off." : "Choose a connection in Lära's Settings, under “When the Mac is off”, to ask the tutor with the Mac off.");
    on = false;
    turns = [];
    form.hidden = true;
    drawAbout();
    drawThread();
    return true;
  }
  onDevice = true;
  on = true;
  placeTitle = null;
  const kept = await keptTurnsAt((applet.host as unknown as DeviceHost).kv, devicePlace());
  turns = kept.flatMap((t): Turn[] => [{ who: "you", text: t.question }, { who: "tutor", blocks: t.blocks as unknown as TutorBlockView[], hintLevel: t.hintLevel, gaveAnswer: t.gaveAnswer }]);
  lede.textContent = OFFLINE_TUTOR_LEDE;
  // What goes where, on this device: the Mac's line (its model, its 50 a day) is not true here.
  const goes = document.querySelector(".xr-under .goes");
  if (goes !== null) goes.textContent = "Your question goes from this device to " + s.settings.tutorModel + ", through your connection " + s.connection + ". Lära stops at your number of tokens a day.";
  form.hidden = false;
  drawAbout();
  drawThread();
  // On this device the lede stays: it says what the tutor cannot see.
  lede.hidden = false;
  return true;
}

void start();
// keep the about line's hash in step when the page was opened with one
if (about !== null && location.hash !== aboutHash(about)) history.replaceState(null, "", location.pathname + aboutHash(about));
