/**
 * The tutor: one input, the conversation, hints before answers, and pointers that open the
 * concept in the course. What it is asked about comes from the hash (#concept=<id> or
 * #problem=<id>), set by the course's "Ask the tutor" links. The page asks the server first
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
import { needsMacWords } from "./transport.ts";
import { type About, aboutHash, API_TUTOR, API_TUTOR_ASK, askBody, askFailure, asTutorReply, asTutorState, followUps, parseAbout, proseOfMath, type TutorPiece, tutorPieces, type Turn, tutorWho } from "./tutor-data.ts";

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

let about: About = parseAbout(location.hash);
const titles = new Map<string, string>();
const books = new Map<string, string>();

// ---- the thread: the server keeps it ------------------------------------------------------------

let turns: Turn[] = [];
let on = false;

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
  return el("li", { class: "msg tutor" }, [el("div", { class: "who", text: tutorWho(t.blocks) }), body]);
}

function drawThread(): void {
  thread.replaceChildren(...turns.map((t, i) => turnNode(t, i === turns.length - 1)));
  thread.hidden = turns.length === 0;
  // Off, the one sentence says why and stays; on, the lede goes once there is a conversation.
  lede.hidden = on && turns.length > 0;
}

// ---- what it is about ----------------------------------------------------------------------------

function drawAbout(): void {
  // The name is said once, in the about line; the trail stays "Tutor".
  if (about === null || !on) {
    aboutLine.hidden = true;
    return;
  }
  const isConcept = "concept" in about;
  const id = "concept" in about ? about.concept : about.problem;
  const name = titles.get(id) ?? (isConcept ? "an idea" : "a problem");
  aboutName.textContent = name;
  aboutName.href = courseHref(isConcept ? { kind: "concept", id } : { kind: "problem", id });
  aboutLine.hidden = false;
}

aboutDrop.addEventListener("click", () => {
  about = null;
  history.replaceState(null, "", location.pathname);
  drawAbout();
  drawThread();
  box.focus();
});

addEventListener("hashchange", () => {
  // The skip link's "#q" is not a change of subject.
  if (location.hash !== "" && !/^#(concept|problem)=/.test(location.hash)) return;
  about = parseAbout(location.hash);
  void names().then(drawAbout);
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
  ask.setAttribute("aria-disabled", "true");
  off.hidden = true;
  const asked: Turn = { who: "you", text: question.trim() };
  turns.push(asked);
  drawThread();
  const waiting = el("li", { class: "msg tutor" }, [el("div", { class: "who", text: "Tutor" }), el("div", { class: "body thinking" }, [el("span", { class: "spin", attrs: { "aria-hidden": "true" } }), "Thinking…"])]);
  thread.append(waiting);
  waiting.scrollIntoView({ block: "nearest" });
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
  turns.push({ who: "tutor", blocks: reply.blocks, hintLevel: reply.hintLevel, gaveAnswer: reply.gaveAnswer });
  drawThread();
  thread.lastElementChild?.scrollIntoView({ block: "start" });
  announce(tutorWho(reply.blocks) + ": " + (thread.lastElementChild?.querySelector(".body")?.textContent ?? ""));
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
  const [state] = await Promise.all([getJson(API_TUTOR), names()]);
  const s = state.status === 200 ? asTutorState(state.body) : null;
  on = s?.on === true;
  turns = s?.turns ?? [];
  if (!on) lede.textContent = s === null ? needsMacWords("The tutor cannot be reached just now. Try again in a moment.") : sentence(s.reason ?? "The tutor is not switched on on your Mac yet");
  form.hidden = !on;
  drawAbout();
  drawThread();
  if (turns.length > 0) thread.lastElementChild?.scrollIntoView({ block: "start" });
}
void start();
// keep the about line's hash in step when the page was opened with one
if (about !== null && location.hash !== aboutHash(about)) history.replaceState(null, "", location.pathname + aboutHash(about));
