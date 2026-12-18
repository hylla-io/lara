/**
 * Browser entry of the notebook page. Wires the pure parts (history, outbox, gestures, tools,
 * lasso, pan) to the DOM: Pencil capture through linje/pen on a tall sheet of paper, an SVG of
 * outlined strokes, the tool bar, selection, reading, the server sync and the "what the page
 * receives" panel. Pages and the reading panel live in their own modules.
 */
import { canKeepWriting, restoreOriginal, type Shape, smoothStroke, type Stroke, strokePath } from "linje";
import { attachPen, type HoverPoint, type PenAttachment } from "linje/pen";
import { API_CONFIG, configForStatus, type NotebookConfig, parseConfig, unreadIds } from "./api.ts";
import { announce, getJson, must, ok, reducedMotion } from "./dom.ts";
import { createTapRecogniser, type TapInput } from "./gestures.ts";
import { addCleaned, addStroke, applyOp, clearAll, emptyInk, eraseStrokes, type InkState, type InkStep, moveStrokes, redo, replaceStroke, undo, visibleStrokes } from "./history.ts";
import { lassoSelect, rectContains, strokesBox } from "./lasso.ts";
import { createPanRecogniser } from "./pan.ts";
import { initPages } from "./pages-view.ts";
import { readStrokes } from "./read-action.ts";
import { initReading } from "./reading-view.ts";
import { paperHeight, parseRuling, RULING_KEY, RULINGS } from "./ruling.ts";
import { createRateMeter } from "./meter.ts";
import { dismissRefused, emptyOutbox, enqueue, type OutboxState, type SendResult, settle, syncStatus, take } from "./outbox.ts";
import { refusedExport, refusedNotice, sendResultFor } from "./refused.ts";
import { describePencil, parsePencilDetail, PENCIL_EVENT } from "./pencil.ts";
import { strokesHit } from "./erase.ts";
import { initSections } from "./sections-view.ts";
import { NOTEBOOK_SNAP, parseSnapSetting, SNAP_KEY, snapFor, snapSettingText, snapWords } from "./snap-policy.ts";
import { afterPencilTap, choose, type InkTool, palmRuleFor, styleFor, type ToolChoice } from "./tools.ts";
import { API_STROKES, fromWire, isPageId, parseSavedOutbox, parseStrokeList, requestFor, saveOutboxText, toWire, type WireOp } from "./wire.ts";

const SVG_NS = "http://www.w3.org/2000/svg";
const ERASER_RADIUS = 10;
const LOG_LIMIT = 50;

const query = new URLSearchParams(location.search).get("page") ?? "p1";
const page = isPageId(query) ? query : "p1";
const queueKey = "lara-unsent:" + page;

const paper = must<HTMLElement>("#paper");
const surface = must<HTMLElement>("#surface");
const selectionLayer = must<SVGGElement>("#selection");
const strokesLayer = must<SVGGElement>("#strokes");
const liveLayer = must<SVGGElement>("#live");
const status = must<HTMLElement>("#status");
const undoButton = must<HTMLButtonElement>("#undo");
const redoButton = must<HTMLButtonElement>("#redo");
const clearButton = must<HTMLButtonElement>("#clear");
const toolButtons = [...document.querySelectorAll<HTMLButtonElement>("[data-tool]")];
const fingerButton = must<HTMLButtonElement>("#finger-draws");
const refusedBox = must<HTMLElement>("#refused");
const refusedText = must<HTMLElement>("#refused-text");
const refusedActions = must<HTMLElement>("#refused-actions");
const refusedCopy = must<HTMLButtonElement>("#refused-copy");
const refusedDismiss = must<HTMLButtonElement>("#refused-dismiss");
const refusedData = must<HTMLTextAreaElement>("#refused-data");
const refusedDataLabel = must<HTMLElement>("#refused-data-label");
const refusedCopyStatus = must<HTMLElement>("#refused-copy-status");

let ink: InkState = emptyInk();
let tools: ToolChoice = { current: "pen", previous: "pencil" };
let outbox: OutboxState<WireOp> = emptyOutbox(parseSavedOutbox(readQueue()));
let fingerDraws = false;
let loaded = false;
let serverDown = false;
/** Ids of the selected strokes, all visible. */
let selected: ReadonlySet<string> = new Set();

const reading = initReading({ page });
initPages({ page });
const sections = initSections({ page, reading, strokes: () => visibleStrokes(ink) });

const pageHand = must<HTMLButtonElement>("#page-hand");
pageHand.addEventListener("click", () => {
  const on = pageHand.getAttribute("aria-pressed") !== "true";
  pageHand.setAttribute("aria-pressed", String(on));
  reading.wholePageInHand(on);
  announce(on ? "Every reading on this page is shown in your hand." : "Readings are shown as text again.");
});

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
  const box = strokesBox(visible);
  surface.style.height = paperHeight({ inkBottom: box ? box.y + box.h : 0, viewport: paper.clientHeight || 800 }) + "px";
  setSelection([...selected].filter((id) => keep.has(id)));
  reading.place();
}

// ---- selection -------------------------------------------------------------------------------

const selectBar = must<HTMLElement>("#select-bar");
const selectCount = must<HTMLElement>("#select-count");
const selectRead = must<HTMLButtonElement>("#select-read");
const selectDelete = must<HTMLButtonElement>("#select-delete");
const selectDone = must<HTMLButtonElement>("#select-done");
const selectSmooth = must<HTMLButtonElement>("#select-smooth");
const selectRestore = must<HTMLButtonElement>("#select-restore");
const MOVE_STEP = 8;

const selectedStrokes = (): Stroke[] => visibleStrokes(ink).filter((s) => selected.has(s.meta.id));

function selectionBox(): ReturnType<typeof strokesBox> {
  return strokesBox(selectedStrokes(), 6);
}

function setSelection(ids: readonly string[]): void {
  const had = selected.size;
  selected = new Set(ids);
  for (const [id, path] of drawn) path.classList.toggle("selected", selected.has(id));
  selectionLayer.replaceChildren();
  const box = selectionBox();
  if (box) {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", box.x.toFixed(1));
    rect.setAttribute("y", box.y.toFixed(1));
    rect.setAttribute("width", box.w.toFixed(1));
    rect.setAttribute("height", box.h.toFixed(1));
    rect.setAttribute("class", "select-box");
    selectionLayer.appendChild(rect);
  }
  selectBar.hidden = selected.size === 0;
  const one = selected.size === 1 ? selectedStrokes()[0] : undefined;
  selectSmooth.hidden = one === undefined;
  selectRestore.hidden = one?.written === undefined;
  const n = selected.size;
  selectCount.textContent = n + (n === 1 ? " stroke selected" : " strokes selected");
  if (n !== had && n > 0) announce(selectCount.textContent);
}

function moveSelection(dx: number, dy: number): void {
  const moved = moveStrokes(ink, { ids: [...selected], dx, dy, makeId: randomId });
  if (moved.ops.length === 0) return;
  step(moved);
  setSelection(moved.ids);
}

function deleteSelection(): void {
  const ids = [...selected];
  setSelection([]);
  step(eraseStrokes(ink, ids));
  announce(ids.length + (ids.length === 1 ? " stroke deleted. Undo brings it back." : " strokes deleted. Undo brings them back."));
}

/** "Smooth this stroke": the one selected stroke redrawn along a smooth curve, its writing kept inside it. */
function smoothSelected(): void {
  const one = selected.size === 1 ? selectedStrokes()[0] : undefined;
  if (one === undefined) return;
  let next: Stroke;
  try {
    next = canKeepWriting(one) ? smoothStroke(one, { id: randomId() }) : one;
  } catch {
    next = one;
  }
  if (next === one) return announce("This stroke cannot be smoothed: it is too short or too long.");
  // The new stroke is selected before the step draws it, so the bar, and the focus in it, stay.
  selected = new Set([next.meta.id]);
  step(replaceStroke(ink, one.meta.id, next));
  announce("Smoothed. Undo, or Back to my ink, brings back the stroke as written.");
}

/** The ink as written, for a stroke that hold-to-clean-up or smoothing redrew. */
function restoreSelected(): void {
  const one = selected.size === 1 ? selectedStrokes()[0] : undefined;
  if (one?.written === undefined) return;
  const back = restoreOriginal(one);
  selected = new Set([back.meta.id]);
  step(replaceStroke(ink, one.meta.id, back));
  // This button hides once the ink is back; the focus moves to its neighbour.
  selectSmooth.focus();
  announce("Your ink as written is back.");
}

selectSmooth.addEventListener("click", smoothSelected);
selectRestore.addEventListener("click", restoreSelected);
selectDelete.addEventListener("click", deleteSelection);
selectDone.addEventListener("click", () => {
  setSelection([]);
  (toolButtons.find((b) => b.getAttribute("aria-pressed") === "true") ?? undoButton).focus();
});
selectRead.addEventListener("click", () => void readNow(selectedStrokes()));

function step(next: InkStep): void {
  if (next.ops.length === 0) return;
  ink = next.state;
  outbox = enqueue(outbox, next.ops.map(toWire));
  saveQueue();
  render();
  sections.inkChanged();
  void flush();
}

// ---- live strokes and the eraser -----------------------------------------------------------

const live = new Map<string, { el: SVGPathElement; d: string }>();
/** The clean stroke's id of a snapped stroke in progress, and the id its live path is kept under. */
const snapping = new Map<string, string>();

/** A stroke's centre line as path data, for the live layer. */
function centreLine(stroke: Stroke): string {
  return stroke.samples.map((p, i) => (i === 0 ? "M" : "L") + p.x.toFixed(1) + " " + p.y.toFixed(1)).join("");
}

function showSnapped(liveId: string | undefined, stroke: Stroke): void {
  const l = liveId === undefined ? undefined : live.get(liveId);
  if (!l) return;
  l.d = centreLine(stroke);
  l.el.classList.add("snapped");
  frame ??= requestAnimationFrame(paintLive);
}

// A faint dot where the Pencil's tip will land, while it hovers above the glass.
const hoverDot = document.createElementNS(SVG_NS, "circle");
hoverDot.setAttribute("class", "hover-dot");
hoverDot.style.display = "none";
liveLayer.appendChild(hoverDot);
let hoverFrame: number | null = null;
let hoverAt: HoverPoint | null = null;

function paintHover(): void {
  hoverFrame = null;
  if (hoverAt === null) {
    hoverDot.style.display = "none";
    return;
  }
  hoverDot.setAttribute("cx", hoverAt.x.toFixed(1));
  hoverDot.setAttribute("cy", hoverAt.y.toFixed(1));
  hoverDot.setAttribute("r", (Math.max(1.5, styleFor(tools.current).baseWidth / 2) + 1).toFixed(1));
  hoverDot.style.display = "";
}

function hover(at: HoverPoint | null): void {
  hoverAt = at;
  hoverFrame ??= requestAnimationFrame(paintHover);
}
const erasing = new Set<string>();
/** Strokes captured with the select tool: a lasso path, or a drag that moves the selection. */
const selecting = new Map<string, { mode: "lasso"; points: { x: number; y: number }[] } | { mode: "move"; from: { x: number; y: number }; dx: number; dy: number }>();

function dragSelection(dx: number, dy: number): void {
  const t = "translate(" + dx.toFixed(1) + " " + dy.toFixed(1) + ")";
  for (const id of selected) drawn.get(id)?.setAttribute("transform", t);
  selectionLayer.setAttribute("transform", t);
}

function endDrag(): void {
  for (const id of selected) drawn.get(id)?.removeAttribute("transform");
  selectionLayer.removeAttribute("transform");
}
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

const penCallbacks = {
  makeId: randomId,
  onHover(at: HoverPoint) {
    hover(at);
  },
  onHoverEnd() {
    hover(null);
  },
  onSnap(shape: Shape, stroke: Stroke, original: Stroke) {
    snapping.set(stroke.meta.id, original.meta.id);
    showSnapped(original.meta.id, stroke);
    announce(snapWords(shape.kind));
  },
  onAdjust(_shape: Shape, stroke: Stroke) {
    // Each change of the shape redraws it; only the snap itself is announced.
    const liveId = snapping.get(stroke.meta.id) ?? (snapping.size === 1 ? [...snapping.values()][0] : undefined);
    showSnapped(liveId, stroke);
  },
  onStart(stroke: Stroke) {
    hover(null);
    if (tools.current === "select") {
      const at = stroke.samples[0] ?? { x: 0, y: 0 };
      const box = selectionBox();
      if (box && rectContains(box, at)) {
        selecting.set(stroke.meta.id, { mode: "move", from: at, dx: 0, dy: 0 });
        return;
      }
      selecting.set(stroke.meta.id, { mode: "lasso", points: [...stroke.samples] });
      const el = document.createElementNS(SVG_NS, "path");
      el.setAttribute("class", "lasso");
      liveLayer.appendChild(el);
      live.set(stroke.meta.id, { el, d: "" });
      addLivePoints(stroke.meta.id, stroke.samples);
      return;
    }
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
  onPoint(stroke: Stroke, added: readonly { x: number; y: number }[]) {
    const sel = selecting.get(stroke.meta.id);
    if (sel?.mode === "move") {
      const last = added[added.length - 1];
      if (last) {
        sel.dx = last.x - sel.from.x;
        sel.dy = last.y - sel.from.y;
        dragSelection(sel.dx, sel.dy);
      }
      return;
    }
    if (sel) {
      sel.points.push(...added);
      addLivePoints(stroke.meta.id, added);
      return;
    }
    if (stroke.meta.tool === "eraser") eraseAt(added);
    else addLivePoints(stroke.meta.id, added);
  },
  onEnd(stroke: Stroke, original?: Stroke) {
    const sel = selecting.get(stroke.meta.id);
    if (sel) {
      selecting.delete(stroke.meta.id);
      live.get(stroke.meta.id)?.el.remove();
      live.delete(stroke.meta.id);
      if (sel.mode === "move") {
        endDrag();
        moveSelection(sel.dx, sel.dy);
      } else {
        setSelection(lassoSelect({ strokes: visibleStrokes(ink), path: sel.points }));
        if (selected.size === 0) announce("Nothing selected.");
      }
      return;
    }
    if (stroke.meta.tool === "eraser") return endErase(true);
    const liveId = original?.meta.id ?? stroke.meta.id;
    snapping.delete(stroke.meta.id);
    live.get(liveId)?.el.remove();
    live.delete(liveId);
    // A snapped stroke keeps the ink as written inside it, so undo can bring that back.
    step(original === undefined ? addStroke(ink, stroke) : addCleaned(ink, stroke));
  },
  onCancel(stroke: Stroke) {
    const sel = selecting.get(stroke.meta.id);
    if (sel) {
      selecting.delete(stroke.meta.id);
      if (sel.mode === "move") endDrag();
      live.get(stroke.meta.id)?.el.remove();
      live.delete(stroke.meta.id);
      return;
    }
    if (stroke.meta.tool === "eraser") return endErase(false);
    for (const [cleanId, liveId] of snapping) if (liveId === stroke.meta.id) snapping.delete(cleanId);
    live.get(stroke.meta.id)?.el.remove();
    live.delete(stroke.meta.id);
  },
};

// The palm rule is fixed when the pen is attached, so the finger switch attaches it again.
let pen: PenAttachment | null = null;
function readSnap(): boolean {
  try {
    return parseSnapSetting(localStorage.getItem(SNAP_KEY));
  } catch {
    return true;
  }
}
/** Hold-to-clean-up: on for the pen and pencil until the person switches it off; read at each stroke's start. */
let snapOn = readSnap();
const snapButton = must<HTMLButtonElement>("#snap-shapes");
snapButton.setAttribute("aria-checked", String(snapOn));
snapButton.addEventListener("click", () => {
  snapOn = !snapOn;
  snapButton.setAttribute("aria-checked", String(snapOn));
  try {
    localStorage.setItem(SNAP_KEY, snapSettingText(snapOn));
  } catch {
    // The choice lasts until the page closes.
  }
});

function attach(): void {
  pen?.detach();
  pen = attachPen(surface, {
    ...penCallbacks,
    style: () => ({ ...styleFor(tools.current), snap: snapFor({ place: "notebook", tool: tools.current, on: snapOn }) }),
    palm: palmRuleFor({ fingerDraws }),
    // linje keeps hold-to-clean-up off unless asked; each stroke's style says whether it may snap.
    snap: NOTEBOOK_SNAP,
  });
}
attach();

// ---- tools, buttons, keys, finger taps ------------------------------------------------------

function setTools(next: ToolChoice): void {
  tools = next;
  for (const b of toolButtons) b.setAttribute("aria-pressed", String(b.dataset.tool === tools.current));
}

for (const b of toolButtons) {
  b.addEventListener("click", () => setTools(choose(tools, b.dataset.tool as InkTool)));
}
fingerButton.addEventListener("click", () => {
  fingerDraws = !fingerDraws;
  fingerButton.setAttribute("aria-checked", String(fingerDraws));
  attach();
});
undoButton.addEventListener("click", () => step(undo(ink)));
redoButton.addEventListener("click", () => step(redo(ink)));
clearButton.addEventListener("click", () => step(clearAll(ink)));

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Keys that act on the selection, when the focus is not in a control that needs them. */
function selectionKey(e: KeyboardEvent): boolean {
  if (selected.size === 0 || e.metaKey || e.ctrlKey || e.altKey) return false;
  const t = e.target as HTMLElement | null;
  if (t && (t.closest("input, textarea, select, #reading, #pages, details") !== null)) return false;
  const arrow = ARROWS[e.key];
  if (arrow) {
    const n = e.shiftKey ? MOVE_STEP * 4 : MOVE_STEP;
    moveSelection(arrow[0] * n, arrow[1] * n);
    return true;
  }
  if (e.key === "Delete" || e.key === "Backspace") {
    deleteSelection();
    return true;
  }
  if (e.key === "Escape") {
    setSelection([]);
    return true;
  }
  return false;
}

document.addEventListener("keydown", (e) => {
  if (selectionKey(e)) {
    e.preventDefault();
    return;
  }
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "z") step(e.shiftKey ? redo(ink) : undo(ink));
  else if (key === "y" && !e.shiftKey) step(redo(ink));
  else return;
  e.preventDefault();
});

const taps = createTapRecogniser();
const pan = createPanRecogniser();
const tapInput = (e: PointerEvent, kind: TapInput["kind"]): void => {
  const input = { kind, pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY };
  // Two fingers scroll the paper: the surface takes every pointer, so the page scrolls itself.
  const moved = pan.handle(input);
  if (moved) paper.scrollBy({ left: moved.dx, top: moved.dy, behavior: "auto" });
  const result = taps.handle({ ...input, time: e.timeStamp });
  if (result) step(result.action === "undo" ? undo(ink) : redo(ink));
};
surface.addEventListener("pointerdown", (e) => tapInput(e, "down"));
surface.addEventListener("pointermove", (e) => tapInput(e, "move"));
surface.addEventListener("pointerup", (e) => tapInput(e, "up"));
surface.addEventListener("pointercancel", (e) => tapInput(e, "cancel"));

// ---- ruling ----------------------------------------------------------------------------------

const rulingSelect = must<HTMLSelectElement>("#ruling");
function setRuling(value: string | null): void {
  const ruling = parseRuling(value);
  rulingSelect.value = ruling;
  for (const r of RULINGS) surface.classList.toggle("ruling-" + r, r === ruling);
}
setRuling((() => {
  try {
    return localStorage.getItem(RULING_KEY);
  } catch {
    return null;
  }
})());
rulingSelect.addEventListener("change", () => {
  setRuling(rulingSelect.value);
  try {
    localStorage.setItem(RULING_KEY, rulingSelect.value);
  } catch {
    // The choice lasts until the page closes.
  }
});

// ---- reading ---------------------------------------------------------------------------------

const readPage = must<HTMLButtonElement>("#read-page");
const readerNote = must<HTMLElement>("#reader-note");
const readProgress = must<HTMLElement>("#read-progress");
const readProgressText = must<HTMLElement>("#read-progress-text");
const readMessage = must<HTMLElement>("#read-message");
/** Until the config answers, reading may be tried; the server's answer then says why not. */
let config: NotebookConfig | null = null;
let readBusy = false;

function paintReader(): void {
  const why = config && !config.reader.ready ? config.reader.why : "";
  readerNote.textContent = why;
  readerNote.hidden = why === "";
  for (const b of [readPage, selectRead]) b.setAttribute("aria-disabled", String(why !== "" || readBusy));
}

function say(text: string): void {
  // The alert is re-filled so the same message is announced again.
  readMessage.textContent = "";
  requestAnimationFrame(() => (readMessage.textContent = text));
}

async function readNow(strokes: readonly Stroke[]): Promise<void> {
  if (readBusy) return;
  if (config && !config.reader.ready) return say(config.reader.why);
  if (strokes.length === 0) return say("There is no ink here to read.");
  readBusy = true;
  paintReader();
  readMessage.textContent = "";
  readProgress.hidden = false;
  readProgressText.textContent = "Reading " + strokes.length + (strokes.length === 1 ? " stroke…" : " strokes…");
  try {
    const outcome = await readStrokes({ page, strokes });
    if (outcome.ok) {
      reading.add(outcome.record);
      sections.readingAdded(outcome.record.id);
      sections.readingsChanged();
      const n = outcome.record.reading.blocks.length;
      announce("Read. " + n + (n === 1 ? " block" : " blocks") + " in the reading.");
    } else {
      say(outcome.message);
    }
  } finally {
    readBusy = false;
    readProgress.hidden = true;
    readProgressText.textContent = "";
    paintReader();
  }
}

readPage.addEventListener("click", () => {
  const visible = visibleStrokes(ink);
  const unread = new Set(unreadIds(visible.map((s) => s.meta.id), reading.records()));
  if (unread.size === 0 && visible.length > 0) return say("Every stroke on this page has been read.");
  void readNow(visible.filter((s) => unread.has(s.meta.id)));
});

async function loadConfig(): Promise<void> {
  const answer = await getJson(API_CONFIG);
  config = ok(answer) ? parseConfig(answer.body) : answer.status === null ? null : configForStatus(answer.status);
  paintReader();
}

paintReader();
void loadConfig();
void reading.load().then(() => sections.readingsChanged());
globalThis.addEventListener("resize", () => render());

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
    if (outbox.pending.length === 0 && outbox.refused.length === 0) localStorage.removeItem(queueKey);
    else localStorage.setItem(queueKey, saveOutboxText(outbox));
  } catch {
    // Private mode or a full store: the queue still lives in memory until the page closes.
  }
}

function showStatus(): void {
  const text = syncStatus(outbox, serverDown);
  status.hidden = text === "";
  if (status.textContent !== text) status.textContent = text;
}

/** Shows the refused changes: a visible notice that a screen reader announces, with a way out. */
function showRefused(): void {
  const text = refusedNotice(outbox.refused);
  const any = text !== "";
  // The alert stays in the page, only visually hidden when empty, so a new text is announced.
  refusedBox.classList.toggle("visually-hidden", !any);
  refusedActions.hidden = !any;
  if (refusedText.textContent !== text) refusedText.textContent = text;
  if (!any) {
    refusedData.hidden = true;
    refusedDataLabel.hidden = true;
    refusedData.value = "";
    refusedCopyStatus.textContent = "";
  }
}

refusedCopy.addEventListener("click", () => {
  const data = refusedExport(outbox.refused);
  // The clipboard needs a secure context, which plain http over Tailscale is not: then the data
  // is shown in a selected text box for the person to copy by hand.
  refusedData.value = data;
  const showBox = (): void => {
    refusedData.hidden = false;
    refusedDataLabel.hidden = false;
    refusedData.focus();
    refusedData.select();
    refusedCopyStatus.textContent = "The stroke data is selected in the box below. Copy it from there.";
  };
  const clip = globalThis.isSecureContext ? navigator.clipboard : undefined;
  if (clip === undefined) return showBox();
  clip.writeText(data).then(
    () => (refusedCopyStatus.textContent = "Copied the stroke data."),
    () => showBox(),
  );
});

refusedDismiss.addEventListener("click", () => {
  outbox = dismissRefused(outbox);
  saveQueue();
  showRefused();
  // The dismissed notice took the focus with it; give it to the tool bar.
  (toolButtons.find((b) => b.getAttribute("aria-pressed") === "true") ?? undoButton).focus();
});

let retryTimer: ReturnType<typeof setTimeout> | null = null;

async function send(op: WireOp): Promise<SendResult> {
  const { path, body } = requestFor(op, page);
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    const text = res.ok ? "" : await res.text().catch(() => "");
    return sendResultFor({ status: res.status, body: text });
  } catch {
    return { outcome: "unreachable" };
  }
}

async function flush(): Promise<void> {
  for (;;) {
    const next = take(outbox, Date.now());
    if (!next) break;
    outbox = next.state;
    const result = await send(next.item);
    outbox = settle(outbox, result, Date.now());
    saveQueue();
    if (result.outcome === "refused") showRefused();
    if (result.outcome === "unreachable") break;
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
showRefused();
void load();

// ---- the "what the page receives" panel -------------------------------------------------------

const panel = must<HTMLDetailsElement>("#inspector");
const out = (name: string): HTMLElement => must<HTMLElement>('[data-out="' + name + '"]');
const fields = {
  type: out("type"),
  pressure: out("pressure"),
  tilt: out("tilt"),
  angles: out("angles"),
  twist: out("twist"),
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
    fields.twist.textContent = e.pointerType === "pen" ? e.twist + "°" : "n/a";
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
