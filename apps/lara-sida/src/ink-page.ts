/**
 * Browser entry of the ink page. Wires the pure parts (history, outbox, gestures, tools) to
 * the DOM: Pencil capture through linje/pen, an SVG of outlined strokes, the tool bar, the
 * server sync and the "what the page receives" panel.
 */
import { type Stroke, strokePath } from "linje";
import { attachPen } from "linje/pen";
import { createTapRecogniser, type TapInput } from "./gestures.ts";
import { addStroke, applyOp, clearAll, emptyInk, eraseStrokes, type InkState, type InkStep, redo, undo, visibleStrokes } from "./history.ts";
import { createRateMeter } from "./meter.ts";
import { emptyOutbox, enqueue, isUnreachable, type OutboxState, type SendOutcome, settle, take } from "./outbox.ts";
import { describePencil, parsePencilDetail, PENCIL_EVENT } from "./pencil.ts";
import { strokesHit } from "./erase.ts";
import { afterPencilTap, choose, type InkTool, styleFor, type ToolChoice } from "./tools.ts";
import { API_STROKES, fromWire, isPageId, parseQueue, parseStrokeList, requestFor, toWire, type WireOp } from "./wire.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const ERASER_RADIUS = 10;
const LOG_LIMIT = 50;

function must<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error("lara-sida: the page has no " + selector);
  return el;
}

const reducedMotion = (): boolean => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const query = new URLSearchParams(location.search).get("page") ?? "p1";
const page = isPageId(query) ? query : "p1";
const queueKey = "lara-unsent:" + page;

const surface = must<HTMLElement>("#surface");
const strokesLayer = must<SVGGElement>("#strokes");
const liveLayer = must<SVGGElement>("#live");
const status = must<HTMLElement>("#status");
const undoButton = must<HTMLButtonElement>("#undo");
const redoButton = must<HTMLButtonElement>("#redo");
const clearButton = must<HTMLButtonElement>("#clear");
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-tool]")];

let ink: InkState = emptyInk();
let tools: ToolChoice = { current: "pen", previous: "pencil" };
let outbox: OutboxState<WireOp> = emptyOutbox(parseQueue(readQueue()));
let loaded = false;
let serverDown = false;

/** A random stroke id. crypto.randomUUID needs a secure context, which plain http over Tailscale is not. */
function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---- drawing -------------------------------------------------------------------------------

const drawn = new Map<string, SVGPathElement>();

function outlineOf(stroke: Stroke): SVGPathElement {
  const out = strokePath(stroke);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", out.d);
  path.setAttribute("fill", stroke.meta.color);
  path.setAttribute("fill-rule", "nonzero");
  path.setAttribute("opacity", out.opacity.toFixed(3));
  path.dataset.id = stroke.meta.id;
  return path;
}

/** Brings the SVG in line with the visible strokes, in their order. */
function render(): void {
  const visible = visibleStrokes(ink);
  const keep = new Set(visible.map((s) => s.meta.id));
  for (const [id, el] of drawn) {
    if (!keep.has(id)) {
      el.remove();
      drawn.delete(id);
    }
  }
  let before: ChildNode | null = strokesLayer.firstChild;
  for (const stroke of visible) {
    let el = drawn.get(stroke.meta.id);
    if (!el) {
      el = outlineOf(stroke);
      drawn.set(stroke.meta.id, el);
    }
    if (el !== before) strokesLayer.insertBefore(el, before);
    before = el.nextSibling;
  }
  surface.setAttribute("aria-label", "Writing surface, " + visible.length + (visible.length === 1 ? " stroke" : " strokes"));
  undoButton.disabled = ink.undo.length === 0;
  redoButton.disabled = ink.redo.length === 0;
  clearButton.disabled = visible.length === 0;
}

function step(next: InkStep): void {
  if (next.ops.length === 0) return;
  ink = next.state;
  outbox = enqueue(outbox, next.ops.map(toWire));
  saveQueue();
  render();
  void flush();
}

// ---- live strokes and the eraser -----------------------------------------------------------

const live = new Map<string, { el: SVGPathElement; d: string }>();
const erasing = new Set<string>();
let frame: number | null = null;

function paintLive(): void {
  frame = null;
  for (const l of live.values()) l.el.setAttribute("d", l.d);
}

function addLivePoints(id: string, points: readonly { x: number; y: number }[]): void {
  const l = live.get(id);
  if (!l) return;
  for (const p of points) l.d += (l.d === "" ? "M" : "L") + p.x.toFixed(1) + " " + p.y.toFixed(1);
  frame ??= requestAnimationFrame(paintLive);
}

function eraseAt(points: readonly { x: number; y: number }[]): void {
  const visible = visibleStrokes(ink).filter((s) => !erasing.has(s.meta.id));
  for (const p of points) {
    for (const id of strokesHit({ strokes: visible, at: p, radius: ERASER_RADIUS })) {
      erasing.add(id);
      drawn.get(id)?.classList.add("erasing");
    }
  }
}

function endErase(commit: boolean): void {
  for (const id of erasing) drawn.get(id)?.classList.remove("erasing");
  if (commit) step(eraseStrokes(ink, [...erasing]));
  erasing.clear();
}

attachPen(surface, {
  style: () => styleFor(tools.current),
  // Fingers do not draw: they are free for the undo and redo taps, and a palm leaves no mark.
  palm: { touch: "ignore" },
  makeId: randomId,
  onStart(stroke) {
    if (stroke.meta.tool === "eraser") {
      eraseAt(stroke.samples);
      return;
    }
    const el = document.createElementNS(SVG_NS, "path");
    el.setAttribute("class", "live");
    el.setAttribute("stroke-width", String(stroke.meta.baseWidth));
    liveLayer.appendChild(el);
    live.set(stroke.meta.id, { el, d: "" });
    addLivePoints(stroke.meta.id, stroke.samples);
  },
  onPoint(stroke, added) {
    if (stroke.meta.tool === "eraser") eraseAt(added);
    else addLivePoints(stroke.meta.id, added);
  },
  onEnd(stroke) {
    if (stroke.meta.tool === "eraser") return endErase(true);
    live.get(stroke.meta.id)?.el.remove();
    live.delete(stroke.meta.id);
    step(addStroke(ink, stroke));
  },
  onCancel(stroke) {
    if (stroke.meta.tool === "eraser") return endErase(false);
    live.get(stroke.meta.id)?.el.remove();
    live.delete(stroke.meta.id);
  },
});

// ---- tools, buttons, keys, finger taps ------------------------------------------------------

function setTools(next: ToolChoice): void {
  tools = next;
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tools.current));
}

for (const b of toolButtons) {
  b.addEventListener("click", () => setTools(choose(tools, b.dataset.tool as InkTool)));
}
undoButton.addEventListener("click", () => step(undo(ink)));
redoButton.addEventListener("click", () => step(redo(ink)));
clearButton.addEventListener("click", () => step(clearAll(ink)));

document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "z") step(e.shiftKey ? redo(ink) : undo(ink));
  else if (key === "y" && !e.shiftKey) step(redo(ink));
  else return;
  e.preventDefault();
});

const taps = createTapRecogniser();
const tapInput = (e: PointerEvent, kind: TapInput["kind"]): void => {
  const result = taps.handle({ kind, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, time: e.timeStamp });
  if (result) step(result.action === "undo" ? undo(ink) : redo(ink));
};
surface.addEventListener("pointerdown", (e) => tapInput(e, "down"));
surface.addEventListener("pointermove", (e) => tapInput(e, "move"));
surface.addEventListener("pointerup", (e) => tapInput(e, "up"));
surface.addEventListener("pointercancel", (e) => tapInput(e, "cancel"));

// ---- the server -----------------------------------------------------------------------------

function readQueue(): string | null {
  try {
    return localStorage.getItem(queueKey);
  } catch {
    return null;
  }
}

function saveQueue(): void {
  try {
    if (outbox.pending.length === 0) localStorage.removeItem(queueKey);
    else localStorage.setItem(queueKey, JSON.stringify(outbox.pending));
  } catch {
    // Private mode or a full store: the queue still lives in memory until the page closes.
  }
}

function showStatus(): void {
  const n = outbox.pending.length;
  if (isUnreachable(outbox) || serverDown) {
    status.hidden = false;
    status.textContent = "Server unreachable. " + n + " unsent " + (n === 1 ? "change" : "changes") + ".";
  } else {
    status.hidden = true;
    status.textContent = "";
  }
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;

async function send(op: WireOp): Promise<SendOutcome> {
  const { path, body } = requestFor(op, page);
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    if (res.ok) return "stored";
    return res.status >= 400 && res.status < 500 ? "refused" : "unreachable";
  } catch {
    return "unreachable";
  }
}

async function flush(): Promise<void> {
  for (;;) {
    const next = take(outbox, Date.now());
    if (!next) break;
    outbox = next.state;
    const outcome = await send(next.item);
    if (outcome === "refused") console.warn("lara-sida: the server refused a change; it is dropped", next.item);
    outbox = settle(outbox, outcome, Date.now());
    saveQueue();
    if (outcome === "unreachable") break;
  }
  showStatus();
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  if (outbox.retryAt !== null && outbox.pending.length > 0) {
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, Math.max(0, outbox.retryAt - Date.now()));
  }
}

async function load(): Promise<void> {
  try {
    const res = await fetch(API_STROKES + "?page=" + encodeURIComponent(page), { cache: "no-store" });
    if (!res.ok) throw new Error("status " + res.status);
    const { strokes, bad } = parseStrokeList(await res.json());
    if (bad > 0) console.warn("lara-sida: " + bad + " stored strokes failed the decoder");
    for (const stroke of strokes) ink = applyOp(ink, { kind: "add", stroke });
    loaded = true;
    serverDown = false;
  } catch {
    serverDown = true;
  }
  render();
  await flush();
  if (!loaded) setTimeout(() => void load(), 5000);
}

// Unsent changes from an earlier visit are shown at once, then the server's strokes join them.
for (const op of outbox.pending) {
  try {
    ink = applyOp(ink, fromWire(op));
  } catch {
    // Dropped by parseQueue already; nothing to show.
  }
}
render();
void load();

// ---- the "what the page receives" panel -------------------------------------------------------

const panel = must<HTMLDetailsElement>("#inspector");
const out = (name: string): HTMLElement => must<HTMLElement>('[data-out="' + name + '"]');
const fields = {
  type: out("type"),
  pressure: out("pressure"),
  tilt: out("tilt"),
  angles: out("angles"),
  rate: out("rate"),
  coalesced: out("coalesced"),
  host: out("host"),
};
const pencilLog = must<HTMLOListElement>("#pencil-log");
const pencilNote = must<HTMLElement>("#pencil-note");
const meter = createRateMeter();
let last: (PointerEvent & { altitudeAngle?: number; azimuthAngle?: number }) | null = null;
let coalesced = 0;
let panelFrame: number | null = null;

const deg = (rad: number | undefined): string => (rad === undefined ? "n/a" : ((rad * 180) / Math.PI).toFixed(1) + "°");

function paintPanel(): void {
  panelFrame = null;
  const e = last;
  if (e) {
    fields.type.textContent = e.pointerType || "n/a";
    fields.pressure.textContent = e.pressure.toFixed(3);
    fields.tilt.textContent = e.tiltX + "°, " + e.tiltY + "°";
    fields.angles.textContent = deg(e.altitudeAngle) + ", " + deg(e.azimuthAngle);
    fields.rate.textContent = meter.rate(performance.now()).toFixed(0);
    fields.coalesced.textContent = String(coalesced);
  }
  const host = (globalThis as { appletHost?: { pencil?: unknown } }).appletHost;
  fields.host.textContent = host === undefined ? "absent" : host.pencil === undefined ? "present, no pencil" : "present, with pencil";
  pencilNote.hidden = host?.pencil !== undefined;
}

const watchPointer = (e: PointerEvent): void => {
  meter.add(e.timeStamp);
  last = e;
  if (e.type === "pointermove") coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents().length : 0;
  if (panel.open) panelFrame ??= requestAnimationFrame(paintPanel);
};
for (const type of ["pointerdown", "pointermove", "pointerup"] as const) {
  surface.addEventListener(type, watchPointer, { passive: true });
}
panel.addEventListener("toggle", () => {
  if (panel.open) paintPanel();
});
paintPanel();

globalThis.addEventListener(PENCIL_EVENT, (event) => {
  const detail = parsePencilDetail((event as CustomEvent<unknown>).detail);
  const li = document.createElement("li");
  li.textContent = detail ? describePencil(detail) : "an event this page does not understand";
  pencilLog.prepend(li);
  while (pencilLog.children.length > LOG_LIMIT) pencilLog.lastElementChild?.remove();
  pencilLog.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  if (detail?.kind === "tap") setTools(afterPencilTap(tools, detail.preferred));
});
