/**
 * The agent on the notebook page: summoned from the ≡ menu ("Agent"), it lives in a side sheet (the right third on
 * an iPad, so the canvas stays usable; a bottom sheet on a phone) and acts on the page at once. This file is the view;
 * the words and shapes are agent-data.ts, the calls agent-client.ts (the Mac) or device-agent.ts (this device).
 *
 * - The sheet: which model answers and what is sent where (one line each), the conversation (the agent's words with
 *   maths drawn; its question with answers to tap; what each turn cost), three quick asks that act on the selection
 *   (Tidy this, Line these up, Make this a section; by rule when there is no model, and it says so), the box, and
 *   the History: what changed, by whom, newest last, with "Go back to here" on each turn still applied.
 * - One turn is one undo: each turn leaves a mark in the page's undo history (agent-data.ts markOp), so two fingers
 *   take the whole turn back and three fingers do it again under fresh ids.
 * - The neat layer: drawn over the page in place of the ink it covers (vector shapes and labels with maths); its dot
 *   shows the ink again with one tap, and the neat drawing with the next.
 * - By hand: with the Select tool (finger, Pencil or mouse), or a long press of a finger with any tool, a section, a
 *   text box or a neat drawing is grabbed and dragged; a tap picks it, and its corner resizes a section or text box;
 *   arrow keys move a picked one and Enter puts it there. Each drag is one turn, in the history, one undo.
 * Rule Zero: focus moves into the sheet and back to its opener, every control is named, replies are announced, the
 * targets are 44 points, nothing moves with reduced motion.
 */
import type { Op } from "lara-yta";
import { type AgentClient, failed, type TurnAsk } from "./agent-client.ts";
import { answersOf, type AgentState, type AgentTurn, type Box, conversation, inBox, markOf, markOp, modelWords, type Neat, QUICK_ASKS, type QuickAsk, REQUEST_MAX, shapePath, shownChanges, stepBackTurns, turnCostWords, type TurnReply } from "./agent-data.ts";
import { canvasIcon } from "./canvas-icons.ts";
import { announce, el } from "./dom.ts";
import { createReads } from "./fresh-reads.ts";
import { fitDisplayMath, inlineMathNodes } from "./math-inline.ts";
import { routeLine } from "./route-view.ts";
import { routeApart } from "./route-words.ts";
import { mountSpeechButton } from "./speech-button.ts";

/** What the page gives the agent: its parts, its view, its selection, and a way to read the page again. */
export interface AgentHost {
  readonly page: string;
  readonly app: HTMLElement;
  /** The canvas's box (#main): the neat layer is drawn in it, under the overlay. */
  readonly main: HTMLElement;
  readonly overlay: HTMLElement;
  readonly canvas: HTMLElement;
  view(): { readonly x: number; readonly y: number; readonly scale: number };
  size(): { readonly width: number; readonly height: number };
  tool(): string;
  /** The strokes the Select tool's lasso holds. */
  selectedStrokes(): readonly string[];
  insideSelection(p: { readonly x: number; readonly y: number }): boolean;
  regions(): readonly { readonly id: string; readonly rect: Box; readonly strokeIds: readonly string[]; readonly result?: { readonly kind: string } }[];
  sectionName(id: string): string;
  /** Reads the strokes and the canvas again, after the agent wrote. */
  refresh(): Promise<void>;
  /** Starts a section's conversion as the page always does. */
  convert(region: string, want: string): void;
  /** Puts a mark in the undo history, recorded, not applied. */
  record(op: Op): void;
  /** The ink to draw changed (a neat layer covers more or less). */
  redrawInk(): void;
  /** The page stops handling this pointer: the agent took it (a long press). */
  takePointer(id: number): void;
  /** The Mac's routes, or this device's engine when the Mac is off. */
  client(): Promise<AgentClient>;
  /** The page's converted text, which helps the microphone spell its names; none when left out. */
  pageText?(): string;
  /** A screen point in page units, the page's turn counted; left out, the canvas's box is read. */
  pageAt?(clientX: number, clientY: number): { readonly x: number; readonly y: number };
  /** The section picked now, or null: the page shows its frame's handle and outline (section-objects.ts). */
  picked?(section: string | null): void;
}

export interface AgentPage {
  open(opener: HTMLElement | null): void;
  close(): void;
  readonly isOpen: boolean;
  /** The sheet itself, for the page to put the Do · Explain switch in. */
  readonly element: HTMLElement;
  /** Something on the page is picked or lassoed, for the agent to act on. */
  hasSelection(): boolean;
  /** Strokes a neat drawing stands in for: the page does not draw them. */
  covered(): ReadonlySet<string>;
  /** The view moved: the neat layer and the dots follow. */
  place(): void;
  /** A mark came back by undo or redo: the turn is taken back or done again. "dead": a turn already so, skip it. */
  replay(op: Op, dir: "undo" | "redo" | null): "none" | "live" | "dead";
  pointerDown(e: PointerEvent, at: { x: number; y: number }): boolean;
  pointerMove(e: PointerEvent, at: { x: number; y: number }): boolean;
  pointerUp(e: PointerEvent, cancelled: boolean): boolean;
  /** Reads the page's agent state: the neat layers, the conversation and the history. */
  load(): Promise<void>;
  /** Picks a section, as a tap on it does: its frame shows, after the given element in the focus order. */
  pickSection(id: string, after?: HTMLElement): void;
  /** The section picked now, or null. */
  pickedSection(): string | null;
  /** Lets the picked item go. */
  unpick(): void;
  /** Moves these items (section:, text:, stroke: references) together, as one turn: one undo. Whether it was kept. */
  move(refs: readonly string[], dx: number, dy: number, words: string): Promise<boolean>;
  /**
   * The Select bar's Delete or Duplicate of these items, as one turn where the ink is (a section's hidden ink is never
   * loaded for it): one undo. Whether it was kept.
   */
  pageTurn(action: { readonly do: "remove"; readonly items: readonly string[] } | { readonly do: "duplicate"; readonly items: readonly string[]; readonly dx: number; readonly dy: number }, words: string): Promise<boolean>;
}

/** What works with no model, said once in the sheet. */
const RULE_LINE = "Tidy, Line these up and Make this a section work by rule, on the page: nothing is sent.";

const LONG_PRESS_MS = 450;
const SLOP_PX = 10;

type Item = { readonly ref: string; readonly box: Box; readonly name: string; readonly resizable: boolean };
type Drag = { readonly id: number; readonly item: Item; readonly from: { x: number; y: number }; dx: number; dy: number; readonly kind: "move" | "resize"; moved: boolean };

export function createAgentPage(host: AgentHost): AgentPage {
  /** The agent's state, read and written: one from before a turn, an undo or a move is not shown after it (fresh-reads.ts). */
  const reads = createReads();
  const agent = async (): Promise<AgentClient> => {
    const c = await host.client();
    return {
      device: c.device,
      state: (page) => c.state(page),
      turn: (ask) => reads.write(c.turn(ask)),
      act: (page, actions) => reads.write(c.act(page, actions)),
      undo: (page, turn) => reads.write(c.undo(page, turn)),
      redo: (page, turn) => reads.write(c.redo(page, turn)),
      neat: (page, neat, show) => reads.write(c.neat(page, neat, show)),
    };
  };

  // ---- the sheet ---------------------------------------------------------------------------------
  const close = el("button", { class: "btn icon quiet", attrs: { type: "button", "aria-label": "Close the agent", "data-act": "close-agent" } }, [canvasIcon("close", true)]);
  const head = el("div", { class: "nt-head" }, [el("h2", { text: "Agent", attrs: { id: "agent-h" } })]);
  const modelLine = el("p", { class: "small agent-model", attrs: { id: "agent-model" } });
  const sendsLine = el("p", { class: "small muted goes", attrs: { id: "agent-sends" } });
  // Where the words go, said once: the model in the lines, OpenRouter and the companies behind a closed "Where it goes".
  const sendsRoute = routeLine(sendsLine);
  const lede = el("p", { class: "nt-lede", attrs: { role: "status", id: "agent-lede" } });
  const thread = el("ol", { class: "thread nt-thread", attrs: { "aria-label": "Conversation with the agent", id: "agent-thread" } });
  const quick = el("div", { class: "btns agent-quick", attrs: { role: "group", "aria-label": "Quick asks, on what you selected" } });
  const quickButtons = new Map<QuickAsk, HTMLButtonElement>();
  for (const q of QUICK_ASKS) {
    const b = el("button", { class: "btn", text: q.label, attrs: { type: "button", "data-quick": q.quick } });
    b.addEventListener("click", () => void send(q.request, q.quick));
    quickButtons.set(q.quick, b);
    quick.append(b);
  }
  const box = el("textarea", { attrs: { id: "agent-q", rows: "2", maxlength: String(REQUEST_MAX), autocomplete: "off", enterkeyhint: "send", "aria-label": "Ask the agent", "aria-describedby": "agent-sends" } });
  const sendButton = el("button", { class: "btn primary", text: "Send", attrs: { type: "submit", id: "agent-send" } });
  const form = el("form", { class: "field nt-form", attrs: { id: "agent-form" } }, [box, sendButton]);
  const historyList = el("ol", { class: "rows agent-history", attrs: { "aria-label": "What changed on this page, newest last" } });
  // History is a view of its own: opened, it takes the conversation's place (so neither is cut short), with Back.
  // In the head, beside Close, so it is in reach however long the conversation and however small the sheet.
  const history = el("button", { class: "btn quiet agent-history-open", text: "History", attrs: { type: "button", id: "agent-history-open", "aria-controls": "agent-history", "aria-expanded": "false", title: "What changed on this page, by you and the agent" } });
  head.append(history, close);
  const historyBack = el("button", { class: "btn quiet", attrs: { type: "button", id: "agent-history-back", "data-act": "history-back" } }, ["‹ Back to the conversation"]);
  const historyView = el("section", { class: "agent-history-view", attrs: { id: "agent-history", "aria-labelledby": "agent-history-h" } }, [
    el("div", { class: "agent-history-head" }, [historyBack, el("h3", { text: "History", attrs: { id: "agent-history-h" } })]),
    historyList,
  ]);
  historyView.hidden = true;
  const sheet = el("aside", { class: "note-tutor p-tutor agent-sheet", attrs: { id: "agent-sheet", "aria-labelledby": "agent-h" } }, [head, modelLine, lede, thread, quick, form, sendsLine, sendsRoute.details, historyView]);
  sheet.hidden = true;
  host.app.append(sheet);
  // Talk to the agent: the words land in the box; the page's converted text helps spell its names.
  mountSpeechButton(box, { before: sendButton, after: form, context: () => host.pageText?.() ?? "" });

  // ---- the neat layer and the grab ---------------------------------------------------------------
  const layer = el("div", { class: "neat-layer", attrs: { "aria-hidden": "true", id: "neat-layer" } });
  host.overlay.before(layer);
  const dots = new Map<string, HTMLButtonElement>();
  const ghost = el("div", { class: "agent-ghost", attrs: { "aria-hidden": "true" } });
  /** The grab's parts sit in the overlay only while shown: at rest the overlay holds nothing of the agent's. */
  const shown = (node: HTMLElement, on: boolean): void => {
    node.hidden = !on;
    if (on && !node.isConnected) host.overlay.append(node);
    else if (!on) node.remove();
  };
  const pickFrame = el("button", { class: "agent-pick", attrs: { type: "button", id: "agent-pick" } });
  const corner = el("button", { class: "agent-corner", attrs: { type: "button", "aria-label": "Resize: drag this corner" } });

  let state: AgentState | null = null;
  let opener: HTMLElement | null = null;
  let busy = false;
  let picked: Item | null = null;
  let keyOffset = { dx: 0, dy: 0 };
  let drag: Drag | null = null;
  let pending: { id: number; x: number; y: number; item: Item; at: { x: number; y: number }; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Each mark, by the turn it now stands for (a redo makes a new turn). */
  const marks = new Map<string, string>();
  let queue: Promise<unknown> = Promise.resolve();
  const later = (work: () => Promise<unknown>): void => void (queue = queue.then(work).catch(() => undefined));

  const say = (text: string, bad = false): void => {
    lede.textContent = text;
    lede.hidden = text === "";
    lede.classList.toggle("bad", bad);
  };

  const neatList = (): readonly Neat[] => state?.neat ?? [];

  const covered = (): Set<string> => {
    const out = new Set<string>();
    for (const n of neatList()) if (n.show === "neat") for (const id of n.cover.strokeIds) out.add(id);
    return out;
  };

  // ---- drawing -----------------------------------------------------------------------------------

  const SVG = "http://www.w3.org/2000/svg";
  const drawNeat = (): void => {
    const parts: Element[] = [];
    for (const n of neatList()) {
      if (n.show === "ink") continue;
      const svg = document.createElementNS(SVG, "svg");
      svg.setAttribute("class", "neat-shapes");
      svg.setAttribute("width", "1");
      svg.setAttribute("height", "1");
      svg.dataset.neat = n.id;
      for (const s of n.shapes) {
        const p = document.createElementNS(SVG, "path");
        p.setAttribute("d", shapePath(s));
        svg.append(p);
      }
      parts.push(svg);
      for (const l of n.labels) {
        const label = el("div", { class: "neat-label" }, inlineMathNodes(l.text, l.size));
        label.style.left = l.at[0] + "px";
        label.style.top = l.at[1] + "px";
        label.style.fontSize = l.size + "px";
        parts.push(label);
      }
    }
    layer.replaceChildren(...parts);
    // A dot on each neat drawing: one tap shows the ink, the next the neat drawing again.
    const live = new Set(neatList().map((n) => n.id));
    for (const [id, b] of dots) if (!live.has(id)) (b.remove(), dots.delete(id));
    for (const n of neatList()) {
      let b = dots.get(n.id);
      if (b === undefined) {
        b = el("button", { class: "handle neat-handle", attrs: { type: "button", "data-neat": n.id } });
        const id = n.id;
        b.addEventListener("click", () => void toggleInk(id));
        dots.set(n.id, b);
        host.overlay.append(b);
      }
      const ink = n.show === "ink";
      b.dataset.show = n.show;
      b.setAttribute("aria-label", ink ? "Your ink: show the neat drawing" : "Neat drawing: show my ink");
      b.title = ink ? "Show the neat drawing" : "Show my ink";
    }
    place();
  };

  /** A pointer's place in page units: the page's own mapping when it gives one (a turned page), else the canvas's box. */
  const pageAt = (e: { readonly clientX: number; readonly clientY: number }): { x: number; y: number } => {
    if (host.pageAt) return { ...host.pageAt(e.clientX, e.clientY) };
    const v = host.view();
    const rect = host.canvas.getBoundingClientRect();
    return { x: v.x + (e.clientX - rect.left) / v.scale, y: v.y + (e.clientY - rect.top) / v.scale };
  };
  const toScreen = (x: number, y: number): { x: number; y: number } => {
    const v = host.view();
    return { x: (x - v.x) * v.scale, y: (y - v.y) * v.scale };
  };

  const placeBox = (node: HTMLElement, b: Box): void => {
    const a = toScreen(b.x, b.y);
    const s = host.view().scale;
    node.style.transform = "translate(" + a.x + "px, " + a.y + "px)";
    node.style.width = Math.max(4, b.w * s) + "px";
    node.style.height = Math.max(4, b.h * s) + "px";
  };

  function place(): void {
    const v = host.view();
    layer.style.transform = "translate(" + -v.x * v.scale + "px, " + -v.y * v.scale + "px) scale(" + v.scale + ")";
    for (const n of neatList()) {
      const b = dots.get(n.id);
      if (b === undefined) continue;
      const at = toScreen(n.rect.x + n.rect.w, n.rect.y);
      b.style.transform = "translate(" + (at.x - 8) + "px, " + (at.y - 36) + "px)";
    }
    if (drag !== null) {
      const d = drag;
      placeBox(ghost, d.kind === "move" ? { ...d.item.box, x: d.item.box.x + d.dx, y: d.item.box.y + d.dy } : { ...d.item.box, w: Math.max(20, d.item.box.w + d.dx), h: Math.max(20, d.item.box.h + d.dy) });
    }
    if (picked !== null) {
      const b = { ...picked.box, x: picked.box.x + keyOffset.dx, y: picked.box.y + keyOffset.dy };
      placeBox(pickFrame, b);
      const c = toScreen(b.x + b.w, b.y + b.h);
      corner.style.transform = "translate(" + (c.x - 22) + "px, " + (c.y - 22) + "px)";
    }
  }

  // ---- the sheet's content -----------------------------------------------------------------------

  const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

  const problemsNode = (problems: AgentTurn["problems"]): HTMLElement | null =>
    problems.length === 0 ? null : el("p", { class: "small agent-problems", text: "Not all of it was done: " + problems.slice(0, 4).map((p) => p.reason).join("; ") + (problems.length > 4 ? "; and " + (problems.length - 4) + " more." : ".") });

  const turnNodes = (t: AgentTurn, last: boolean): HTMLLIElement[] => {
    const out: HTMLLIElement[] = [el("li", { class: "msg you" }, [el("div", { class: "who", text: "You" }), el("div", { class: "body" }, inlineMathNodes(t.request ?? ""))])];
    const body = el("div", { class: "body" });
    for (const s of t.say) body.append(el("p", {}, inlineMathNodes(s)));
    if (t.ask !== undefined) {
      body.append(el("p", { class: "agent-ask" }, inlineMathNodes(t.ask)));
      // The question is answered by a tap; the box takes any other answer.
      if (last && t.state === "applied") {
        const answers = answersOf(t.ask).map((a) => {
          const b = el("button", { class: "btn", text: a, attrs: { type: "button", "data-answer": a } });
          b.addEventListener("click", () => void send(a));
          return b;
        });
        body.append(el("div", { class: "btns agent-answers", attrs: { role: "group", "aria-label": "Answer the agent" } }, answers));
      }
    }
    const problems = problemsNode(t.problems);
    if (problems !== null) body.append(problems);
    const words = turnCostWords(t, state?.costKind ?? "reported") + (t.state === "undone" ? " Taken back." : "");
    body.append(el("p", { class: "small muted agent-cost", text: words }));
    const who = t.by === "agent" ? "Agent" : t.by === "rule" ? "Done by rule" : "Done";
    out.push(el("li", { class: "msg tutor" + (t.state === "undone" ? " undone" : ""), attrs: { "data-turn": t.turn } }, [el("div", { class: "who", text: who }), body]));
    return out;
  };

  const drawSheet = (): void => {
    if (state === null) return;
    const s = state;
    void agent().then((c) => {
      const model = routeApart(modelWords(s, c.device));
      const off = !s.on && c.device === null;
      // Off, the line says only that no model is set up, with the way to choose one; what still works by rule is said
      // once, in the line under the quick asks.
      modelLine.replaceChildren(model.head);
      if (off) modelLine.append(" ", el("a", { class: "btn link", text: "Choose a model", attrs: { href: "/settings.html#models-sect" } }));
      form.hidden = off;
      sendsLine.hidden = false;
      sendsRoute.set(s.on || c.device !== null ? s.sends : RULE_LINE, model.route);
    });
    const talk = conversation(s.turns);
    thread.replaceChildren(...talk.flatMap((t, i) => turnNodes(t, i === talk.length - 1)));
    thread.hidden = talk.length === 0;
    // A formula a little wider than the sheet is set to its width, once it is laid out.
    requestAnimationFrame(() => fitDisplayMath(thread));
    // One line per event: a turn taken back is said by its undo line only (agent-data.ts shownChanges).
    historyList.replaceChildren(
      ...shownChanges(s.changes).map(({ row: c, index: i }) => {
        const words = cap(c.text);
        const row = el("li", { class: "agent-change" + (c.by === "agent" ? " by-agent" : "") }, [el("span", { text: words })]);
        if (c.turn !== undefined && c.state === "applied") {
          const back = el("button", { class: "btn quiet", text: "Go back to here", attrs: { type: "button", "aria-label": "Go back to before: " + words } });
          back.addEventListener("click", () => void stepBack(i));
          row.append(back);
        }
        return row;
      }),
    );
    history.hidden = s.changes.length === 0;
    requestAnimationFrame(() => (thread.scrollTop = thread.scrollHeight));
  };

  async function load(): Promise<void> {
    const c = await agent();
    const s = await reads.read(() => c.state(host.page), (x) => !failed(x));
    // A newer read's answer shows already.
    if (s === null) return;
    if (failed(s)) {
      if (!sheet.hidden) say(s.error, true);
      return;
    }
    const before = [...covered()].sort().join(",");
    state = s;
    drawNeat();
    if ([...covered()].sort().join(",") !== before) host.redrawInk();
    if (!sheet.hidden) drawSheet();
  }

  // ---- acting ------------------------------------------------------------------------------------

  const visible = (): TurnAsk["visible"] => {
    const v = host.view();
    const z = host.size();
    return { x: v.x, y: v.y, w: z.width / v.scale, h: z.height / v.scale };
  };

  const selection = (): TurnAsk["selection"] => {
    const strokes = host.selectedStrokes();
    const refs = picked !== null ? [picked.ref] : [];
    return refs.length === 0 && strokes.length === 0 ? undefined : { ...(refs.length > 0 ? { refs } : {}), ...(strokes.length > 0 ? { strokes } : {}) };
  };

  /** After a turn was written: its mark in the undo history, the page read again, conversions started, the sheet drawn. */
  const took = async (reply: TurnReply, words: string | null): Promise<void> => {
    if (reply.turn !== undefined) {
      marks.set(reply.turn, reply.turn);
      host.record(markOp(reply.turn));
    }
    await host.refresh();
    await load();
    for (const c of reply.convert) host.convert(c.region, c.want);
    if (words !== null) announce(words);
  };

  async function send(text0?: string, quickAsk?: QuickAsk): Promise<void> {
    if (busy) return;
    const request = (text0 ?? box.value).trim();
    if (request === "") {
      say("Write what you would like the agent to do.");
      box.focus();
      return;
    }
    busy = true;
    sendButton.setAttribute("aria-disabled", "true");
    for (const b of quickButtons.values()) b.setAttribute("aria-disabled", "true");
    say("");
    const mine = el("li", { class: "msg you" }, [el("div", { class: "who", text: "You" }), el("div", { class: "body" }, inlineMathNodes(request))]);
    const waiting = el("li", { class: "msg tutor" }, [el("div", { class: "who", text: "Agent" }), el("div", { class: "body thinking" }, [el("span", { class: "spin", attrs: { "aria-hidden": "true" } }), "Working…"])]);
    thread.hidden = false;
    thread.append(mine, waiting);
    waiting.scrollIntoView({ block: "nearest" });
    const c = await agent();
    const sel = selection();
    const v = visible();
    const reply = await c.turn({ page: host.page, request, ...(v !== undefined ? { visible: v } : {}), ...(sel !== undefined ? { selection: sel } : {}), ...(quickAsk !== undefined ? { quick: quickAsk } : {}) });
    busy = false;
    sendButton.setAttribute("aria-disabled", "false");
    for (const b of quickButtons.values()) b.setAttribute("aria-disabled", "false");
    waiting.remove();
    if (failed(reply)) {
      mine.remove();
      say(reply.error, true);
      return;
    }
    if (reply.off !== undefined) {
      mine.remove();
      say(reply.off, true);
      return;
    }
    if (text0 === undefined) box.value = "";
    if (!reply.ok) {
      mine.remove();
      say("Nothing was changed: " + (reply.problems[0]?.reason ?? "the agent's answer could not be used") + ".", true);
      return;
    }
    unpick();
    await took(reply, "Agent: " + [...reply.say, ...(reply.ask !== undefined ? [reply.ask] : [])].join(" "));
  }

  const turnState = (turn: string): AgentTurn["state"] | null => state?.turns.find((t) => t.turn === turn)?.state ?? null;

  const undoTurn = async (turn: string): Promise<void> => {
    const c = await agent();
    const out = await c.undo(host.page, turn);
    if (failed(out)) return say(out.error, true);
    await host.refresh();
    await load();
    announce(out.problems.length > 0 ? "Taken back, but not all: " + out.problems[0]!.reason + "." : "Taken back.");
  };

  const redoTurn = async (mark: string, turn: string): Promise<void> => {
    const c = await agent();
    const out = await c.redo(host.page, turn);
    if (failed(out)) return say(out.error, true);
    if (!out.ok) return announce("It could not be done again: " + (out.problems[0]?.reason ?? "the page changed") + ".");
    if (out.turn !== undefined) marks.set(mark, out.turn);
    await host.refresh();
    await load();
    announce("Done again.");
  };

  async function stepBack(index: number): Promise<void> {
    const turns = stepBackTurns(state?.changes ?? [], index);
    for (const t of turns) {
      const c = await agent();
      const out = await c.undo(host.page, t);
      if (failed(out)) return say(out.error, true);
    }
    await host.refresh();
    await load();
    announce(turns.length === 1 ? "Went back one change." : "Went back " + turns.length + " changes.");
  }

  async function toggleInk(id: string): Promise<void> {
    const n = neatList().find((x) => x.id === id);
    if (n === undefined) return;
    const show = n.show === "ink" ? "neat" : "ink";
    const c = await agent();
    if (!(await c.neat(host.page, id, show))) return say("That did not change just now. Try again.", true);
    await load();
    announce(show === "ink" ? "Showing your ink." : "Showing the neat drawing.");
    dots.get(id)?.focus({ preventScroll: true });
  }

  // ---- by hand -----------------------------------------------------------------------------------

  const items = (): Item[] => {
    const out: Item[] = [];
    for (const n of neatList()) if (n.show !== "ink") out.push({ ref: "neat:" + n.id, box: n.rect, name: "the neat drawing", resizable: false });
    const regions = [...host.regions()].sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h);
    for (const r of regions) {
      const text = r.strokeIds.length === 0 && r.result?.kind === "text";
      out.push({ ref: (text ? "text:" : "section:") + r.id, box: r.rect, name: host.sectionName(r.id), resizable: true });
    }
    return out;
  };
  const hit = (p: { x: number; y: number }): Item | null => {
    const pad = 6 / host.view().scale;
    return items().find((i) => inBox(i.box, p, pad)) ?? null;
  };

  const sectionOf = (item: Item | null): string | null => (item !== null && (item.ref.startsWith("section:") || item.ref.startsWith("text:")) ? item.ref.slice(item.ref.indexOf(":") + 1) : null);

  function unpick(): void {
    const was = picked;
    picked = null;
    if (was !== null) host.picked?.(null);
    keyOffset = { dx: 0, dy: 0 };
    shown(pickFrame, false);
    shown(corner, false);
  }

  function pick(item: Item, after?: HTMLElement, quiet = false): void {
    picked = item;
    keyOffset = { dx: 0, dy: 0 };
    shown(pickFrame, true);
    shown(corner, item.resizable);
    // Next in the focus order after what picked it (a section's handle): Tab reaches the frame, whose arrow keys move it.
    if (after?.isConnected) after.after(pickFrame, ...(item.resizable ? [corner] : []));
    host.picked?.(sectionOf(item));
    pickFrame.setAttribute("aria-label", cap(item.name) + ", picked. Arrow keys move it, Enter puts it there, Escape lets it go. The agent's quick asks act on it.");
    place();
    if (!quiet) announce(cap(item.name) + " picked. Drag it, or use the arrow keys and Enter. Escape lets it go.");
  }

  const startDrag = (id: number, item: Item, from: { x: number; y: number }, kind: "move" | "resize"): void => {
    drag = { id, item, from, dx: 0, dy: 0, kind, moved: false };
    shown(ghost, true);
    ghost.classList.toggle("resize", kind === "resize");
    place();
  };

  const commit = async (item: Item, kind: "move" | "resize", dx: number, dy: number): Promise<void> => {
    const r = (n: number): number => Math.round(n * 100) / 100;
    const action = kind === "move" ? { do: "move", items: [item.ref], dx: r(dx), dy: r(dy) } : { do: "resize", section: item.ref, rect: { x: r(item.box.x), y: r(item.box.y), w: r(Math.max(20, item.box.w + dx)), h: r(Math.max(20, item.box.h + dy)) } };
    const c = await agent();
    const out = await c.act(host.page, [action]);
    if (failed(out) || !out.ok) {
      announce(failed(out) ? out.error : "That move was not kept: " + (out.problems[0]?.reason ?? "the page changed") + ".");
      return;
    }
    const kept = picked?.ref === item.ref;
    await took(out, (kind === "move" ? "Moved " : "Resized ") + item.name + ".");
    if (kept) {
      const again = items().find((i) => i.ref === item.ref);
      if (again !== undefined) pick(again);
      else unpick();
    }
  };

  corner.addEventListener("pointerdown", (e) => {
    if (picked === null || !picked.resizable) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      corner.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may be gone already.
    }
    startDrag(e.pointerId, picked, pageAt(e), "resize");
  });
  corner.addEventListener("pointermove", (e) => {
    if (drag === null || drag.id !== e.pointerId) return;
    const p = pageAt(e);
    drag.dx = p.x - drag.from.x;
    drag.dy = p.y - drag.from.y;
    drag.moved = true;
    place();
  });
  const cornerUp = (e: PointerEvent): void => {
    if (drag === null || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    shown(ghost, false);
    if (d.moved && e.type === "pointerup") void commit(d.item, "resize", d.dx, d.dy);
  };
  corner.addEventListener("pointerup", cornerUp);
  corner.addEventListener("pointercancel", cornerUp);

  pickFrame.addEventListener("keydown", (e) => {
    if (picked === null) return;
    const step = e.shiftKey ? 50 : 10;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (m !== undefined) {
      e.preventDefault();
      keyOffset = { dx: keyOffset.dx + m[0], dy: keyOffset.dy + m[1] };
      place();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const { dx, dy } = keyOffset;
      const item = picked;
      keyOffset = { dx: 0, dy: 0 };
      if (dx !== 0 || dy !== 0) void commit(item, "move", dx, dy);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      unpick();
      host.canvas.focus();
    }
  });
  // The frame itself is for the keys; a press on it lets the canvas take the pointer (a drag starts there).
  pickFrame.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const at = pageAt(e);
    if (picked === null) return;
    try {
      pickFrame.setPointerCapture(e.pointerId);
    } catch {
      // The pointer may be gone already.
    }
    startDrag(e.pointerId, picked, at, "move");
  });
  pickFrame.addEventListener("pointermove", (e) => {
    if (drag === null || drag.id !== e.pointerId) return;
    const p = pageAt(e);
    drag.dx = p.x - drag.from.x;
    drag.dy = p.y - drag.from.y;
    if (Math.hypot(drag.dx, drag.dy) * host.view().scale > 3) drag.moved = true;
    place();
  });
  const frameUp = (e: PointerEvent): void => {
    if (drag === null || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    shown(ghost, false);
    if (d.moved && e.type === "pointerup") void commit(d.item, "move", d.dx, d.dy);
    else pickFrame.focus({ preventScroll: true });
  };
  pickFrame.addEventListener("pointerup", frameUp);
  pickFrame.addEventListener("pointercancel", frameUp);

  const canGrab = (e: PointerEvent): boolean => host.tool() === "select" && e.button === 0;

  // ---- the sheet's own events --------------------------------------------------------------------

  /** History in the conversation's place, or the conversation again; the focus goes to the control that comes back. */
  const showHistory = (on: boolean, focus = true): void => {
    sheet.classList.toggle("history-open", on);
    historyView.hidden = !on;
    history.setAttribute("aria-expanded", String(on));
    if (!focus) return;
    if (on) historyBack.focus({ preventScroll: true });
    else if (!history.hidden) history.focus({ preventScroll: true });
    else close.focus({ preventScroll: true });
  };
  history.addEventListener("click", () => showHistory(true));
  historyBack.addEventListener("click", () => showHistory(false));

  const shut = (): void => {
    if (sheet.hidden) return;
    showHistory(false, false);
    sheet.hidden = true;
    host.app.classList.remove("tutor-open");
    const back = opener;
    opener = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void send();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      void send();
    }
  });
  close.addEventListener("click", shut);
  sheet.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      // Escape in History goes back to the conversation first; then it closes the sheet.
      if (!historyView.hidden) showHistory(false);
      else shut();
    }
  });

  return {
    open(from) {
      opener = from;
      sheet.hidden = false;
      host.app.classList.add("tutor-open");
      say("");
      drawSheet();
      close.focus({ preventScroll: true });
      void load().then(() => {
        if (!form.hidden && document.activeElement === close) box.focus({ preventScroll: true });
      });
    },
    close: shut,
    get isOpen() {
      return !sheet.hidden;
    },
    element: sheet,
    hasSelection: () => picked !== null || host.selectedStrokes().length > 0,
    covered,
    place,
    replay(op, dir) {
      const mark = markOf(op);
      if (mark === null || dir === null) return "none";
      const turn = marks.get(mark) ?? mark;
      const now = turnState(turn);
      if (dir === "undo") {
        if (now === "undone") return "dead";
        later(() => undoTurn(turn));
        return "live";
      }
      if (now === "applied") return "dead";
      later(() => redoTurn(mark, turn));
      return "live";
    },
    pointerDown(e, at) {
      if (drag !== null) return true;
      // A second finger: a gesture (two fingers undo, pan or pinch), not a tap on a section.
      if (pending !== null && e.pointerId !== pending.id) {
        clearTimeout(pending.timer);
        pending = null;
      }
      if (picked !== null && !inBox(picked.box, at)) unpick();
      const item = hit(at);
      if (item === null) return false;
      if (canGrab(e)) {
        if (host.insideSelection(at)) return false;
        try {
          host.canvas.setPointerCapture(e.pointerId);
        } catch {
          // The pointer may be gone already.
        }
        startDrag(e.pointerId, item, at, "move");
        e.preventDefault();
        return true;
      }
      if (e.pointerType === "touch") {
        if (pending !== null) clearTimeout(pending.timer);
        const id = e.pointerId;
        pending = {
          id,
          x: e.clientX,
          y: e.clientY,
          item,
          at,
          timer: setTimeout(() => {
            const p = pending;
            pending = null;
            if (p === null || p.id !== id) return;
            host.takePointer(id);
            startDrag(id, p.item, p.at, "move");
            announce("Holding " + p.item.name + ". Drag it, then lift.");
          }, LONG_PRESS_MS),
        };
      }
      return false;
    },
    pointerMove(e, at) {
      if (pending !== null && pending.id === e.pointerId && Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > SLOP_PX) {
        clearTimeout(pending.timer);
        pending = null;
      }
      if (pending !== null && e.isPrimary === false) {
        clearTimeout(pending.timer);
        pending = null;
      }
      if (drag === null || drag.id !== e.pointerId) return false;
      drag.dx = at.x - drag.from.x;
      drag.dy = at.y - drag.from.y;
      if (Math.hypot(drag.dx, drag.dy) * host.view().scale > 3) drag.moved = true;
      place();
      return true;
    },
    pointerUp(e, cancelled) {
      if (pending !== null && pending.id === e.pointerId) {
        clearTimeout(pending.timer);
        const p = pending;
        pending = null;
        // A finger's quick tap on a section picks it: its frame and its one handle come on demand.
        if (!cancelled && e.pointerType === "touch" && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= SLOP_PX) pick(p.item);
      }
      if (drag === null || drag.id !== e.pointerId) return false;
      const d = drag;
      drag = null;
      shown(ghost, false);
      if (cancelled) return true;
      if (!d.moved) pick(d.item);
      else void commit(d.item, d.kind, d.dx, d.dy);
      return true;
    },
    load,
    pickSection(id, after) {
      const item = items().find((i) => i.ref === "section:" + id || i.ref === "text:" + id);
      if (item === undefined) return;
      if (picked?.ref === item.ref) {
        if (after?.isConnected && pickFrame.previousElementSibling !== after) after.after(pickFrame, ...(item.resizable ? [corner] : []));
        return;
      }
      pick(item, after, true);
    },
    pickedSection: () => sectionOf(picked),
    unpick,
    async pageTurn(action, words) {
      if (action.items.length === 0) return false;
      const c = await agent();
      const out = await c.act(host.page, [{ ...action, items: [...action.items] }]);
      if (failed(out) || !out.ok) {
        announce(failed(out) ? out.error : "That was not done: " + (out.problems[0]?.reason ?? "the page changed") + ".");
        return false;
      }
      if (picked !== null && action.do === "remove" && action.items.includes(picked.ref)) unpick();
      await took(out, words);
      return true;
    },
    async move(refs, dx, dy, words) {
      const r = (n: number): number => Math.round(n * 100) / 100;
      if (refs.length === 0 || (r(dx) === 0 && r(dy) === 0)) return false;
      const c = await agent();
      const out = await c.act(host.page, [{ do: "move", items: [...refs], dx: r(dx), dy: r(dy) }]);
      if (failed(out) || !out.ok) {
        announce(failed(out) ? out.error : "That move was not kept: " + (out.problems[0]?.reason ?? "the page changed") + ".");
        return false;
      }
      const again = picked === null ? null : items().find((i) => i.ref === picked!.ref) ?? null;
      await took(out, words);
      if (again !== null) {
        const now = items().find((i) => i.ref === again.ref);
        if (now !== undefined) pick(now, undefined, true);
      }
      return true;
    },
  };
}
