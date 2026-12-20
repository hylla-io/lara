/**
 * The walk, full screen: one prompt at a time on a writing surface that behaves as the notebook's
 * page does. The lines are ruled at a natural handwriting size (hand-surface.ts: small letters
 * 4.5 mm tall on an iPad) and a long prompt is wrapped onto as many lines as it needs
 * (hand-walk-layout.ts). The writer sets the size: pinch, or "Writing size" in the pen; the zoom
 * is kept with the hand, and strokes are kept in page units, so a letter is kept at the same size
 * whatever the zoom it was written at (the zoom rides with its sample as its scale).
 *
 * Fingers (hand-walk-touch.ts): one finger pans, two pinch and twist, a two-finger tap undoes, a
 * hold undoes again and again, three fingers redo; a finger never draws unless "Draw with a
 * finger" is on (the notebook's device choice); a palm does nothing (canvas-palm.ts). "Shift as you
 * go" (hand-shift.ts): after a lift near the right or bottom edge the view glides on to the next
 * writing space, never while the pen is down, and jumps under reduced motion.
 *
 * The screen is laid out as a full-screen editor: the prompt sits in a band across the top that no
 * ink and no panel enters (the writing surface starts under it), with ✕ at its top left and the
 * turn handle at its top right; the tools are the notebook's pill (hand-walk-tools.ts) on the side
 * away from the writing hand, and on a phone along the bottom; Write again and Next sit at the
 * bottom right, where a line of writing ends. The ruled lines keep equal margins left and right. A
 * palm or a stray finger that lands while the Pencil is down, or just after it lifts, never presses
 * a control. Keys: arrows move the page, + and − change the writing size, [ and ] turn it, Ctrl or
 * ⌘ Z undoes and with Shift redoes, E and P choose the eraser and the pen.
 *
 * Training has an end, and a way on: one centred block says "Your hand is ready.", with "See my
 * hand" the one primary action and two buttons that go on writing: "Keep writing" (line after line
 * from a longer pool, hand-more.ts) and "Write my own text" (typed or said, asked a sentence at a
 * time). No line and no tools show there, as nothing is written there. Each line written after the
 * walk teaches the hand as the walk's own do; ✕ stops at any time and shows the hand.
 */
import type { TrainerState } from "handstil/trainer";
import { attachPen, type PenAttachment } from "linje/pen";
import type { Stroke } from "linje";
import { PalmGuard } from "./canvas-palm.ts";
import { FINGER_KEY, fingerDraws, ONE_FINGER_PAN_KEY, parseFinger, parseOneFingerPan, parsePenInUse, PEN_IN_USE_KEY } from "./canvas-prefs.ts";
import { deviceKeep } from "./device-keep.ts";
import { watchHostOverlays } from "./host-overlays.ts";
import { fingerStyle, insideAny, type KeepOutRect } from "./touch-rules.ts";
import { announce, el, reducedMotion } from "./dom.ts";
import { erasePath } from "./erase.ts";
import { type EraserMode, eraserRadius } from "./tool-sizes.ts";
import { inkD, inkPath, svgEl } from "./hand-ink.ts";
import { progressWords } from "./hand-steps.ts";
import { createLiftShift, GLIDE_MS, shiftAfterLift } from "./hand-shift.ts";
import { boxOf, clampZoom, glideView, panBy, type Point, type Sheet, type Size, stageToPage, strokeToPage, viewBoxOf, type ViewLike, viewShowing, visiblePage, WALK_X_HEIGHT, zoomAt } from "./hand-surface.ts";
import { attachSurfaceTouch } from "./hand-walk-touch.ts";
import { mountWalkTools, type WalkTool } from "./hand-walk-tools.ts";
import { controlsSide, lineWidthFor, promptLineWidth, type RuledLine, strokesByLine, walkLines } from "./hand-walk-layout.ts";
import { nextPrompt, PART_WORDS, progressOf, type Prompt, skipPrompt, type WalkRecord, writeLines } from "./hand-walk.ts";
import { sheetCss, sheetFor, turnKey, viewKeeping } from "./notebook-turn.ts";
import { fitsLines, isExtra, nextMore, ownPrompts, writeExtra } from "./hand-more.ts";
import { mountSpeechButton } from "./speech-button.ts";
import { type PenProfile, strokeStyle } from "./pen-profile.ts";
import { angleWords, handleAngle, keyTurn, normalAngle, snapUpright } from "./surface-rotate.ts";
import { addStroke, clearInk, EMPTY_INK, redoInk, replaceStrokes, undoInk, type WalkInk } from "./walk-ink.ts";

export interface WalkHost {
  state(): TrainerState;
  walk(): WalkRecord;
  plan(): readonly Prompt[];
  /** Keeps a new state and record (and saves them). */
  commit(state: TrainerState, walk: WalkRecord): void;
  /** Leaves the walk for the hand built so far. */
  leave(): void;
  /** The pen changed in the walk: keep it as the Pen and tip page does (every device). */
  setPen(p: PenProfile): void;
  /** The eraser's size in points (the writing setting), and a new one, kept when `done`. */
  eraser(): number;
  setEraser(pt: number, done: boolean): void;
  /** The eraser's way (the writing setting): precise or whole strokes, as in the notebook. */
  eraserMode(): EraserMode;
  setEraserMode(m: EraserMode): void;
}

export interface WalkView {
  open(): void;
  close(): void;
  readonly isOpen: boolean;
}

const INK = "#1b1a18";
/** Screen pixels kept clear on each side of a line: past the pill on a wide screen, the edge's own margin on a phone. */
const MARGIN_WIDE = 84;
const MARGIN_PHONE = 16;
/** Narrower than this, the pill lies along the bottom (hand.css says the same). */
const PHONE_WIDTH = 600;
/** Where the first line's baseline sits, as a share of the stage's height. */
const FIRST_LINE_AT = 0.45;

/** Whether a finger draws on this device, as last read (the notebook's switch). */
const fingerOn = (): boolean => fingerDraws(parseFinger(deviceKeep.get(FINGER_KEY)));
const localGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};

export function mountWalk(root: HTMLElement, host: WalkHost): WalkView {
  root.classList.add("walk");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "walk-say");
  root.setAttribute("aria-describedby", "walk-text walk-keys");
  root.hidden = true;

  const bar = el("span");
  const progress = el("div", { class: "walk-progress", attrs: { "aria-hidden": "true" } }, [bar]);
  const guidesSvg = svgEl("svg", { class: "walk-guides", "aria-hidden": "true", preserveAspectRatio: "none" });
  const inkSvg = svgEl("svg", { class: "walk-ink", "aria-hidden": "true", preserveAspectRatio: "none" });
  const sheetEl = el("div", { class: "walk-sheet" });
  sheetEl.append(guidesSvg, inkSvg);
  const stage = el("div", { class: "walk-stage", attrs: { "aria-hidden": "true" } }, [sheetEl]);
  const say = el("p", { class: "walk-say", attrs: { id: "walk-say" } });
  const text = el("p", { class: "walk-text", attrs: { id: "walk-text", tabindex: "-1" } });
  const why = el("p", { class: "walk-why" });
  // At the end of the walk: one centred block, "See my hand" its one primary action, and two buttons that go on writing:
  // more lines from a longer pool, or the person's own text.
  const doneH = el("h2", { class: "walk-done-h", text: "Your hand is ready.", attrs: { id: "walk-done-h", tabindex: "-1" } });
  const see = el("button", { class: "btn primary lg walk-see", text: "See my hand", attrs: { type: "button" } });
  const keepBtn = el("button", { class: "btn walk-keep", text: "Keep writing", attrs: { type: "button" } });
  const ownBtn = el("button", { class: "btn walk-own-open", text: "Write my own text", attrs: { type: "button", "aria-expanded": "false", "aria-controls": "walk-own" } });
  const endBox = el("div", { class: "btns walk-end" }, [keepBtn, ownBtn]);
  const ownSay = el("textarea", { attrs: { id: "walk-own-say", rows: "3", maxlength: "2000", placeholder: "A few sentences you like to write" } });
  const ownUse = el("button", { class: "btn", text: "Write it", attrs: { type: "submit" } });
  const ownField = el("div", { class: "field" }, [ownSay, ownUse]);
  const ownStatus = el("p", { class: "small walk-own-status", attrs: { role: "status" } });
  const ownCancel = el("button", { class: "btn", text: "Cancel", attrs: { type: "button" } });
  const ownForm = el("form", { class: "walk-own", attrs: { id: "walk-own", "aria-labelledby": "walk-own-l" } }, [
    el("label", { text: "Type or say a few sentences. Lära asks for them one at a time.", attrs: { id: "walk-own-l", for: "walk-own-say" } }),
    ownField,
    ownStatus,
    el("div", { class: "btns" }, [ownCancel]),
  ]);
  ownForm.hidden = true;
  // Say it instead of typing: the same microphone as every other box (speech-button.ts).
  mountSpeechButton(ownSay, { before: ownUse, after: ownField });
  const done = el("section", { class: "walk-done", attrs: { "aria-labelledby": "walk-done-h" } }, [doneH, el("div", { class: "btns walk-see-row" }, [see]), endBox, ownForm]);
  done.hidden = true;
  const keys = el("p", { class: "sr", attrs: { id: "walk-keys" }, text: "Arrow keys move the page; plus and minus change the writing size; [ and ] turn it. Control or Command Z undoes, with Shift redoes. E is the eraser, P the pen." });
  const close = el("button", { class: "walk-close", text: "✕", attrs: { type: "button", "aria-label": "Stop here and see my hand" } });
  const next = el("button", { class: "btn primary walk-next", text: "Next", attrs: { type: "button" } });
  const again = el("button", { class: "btn walk-again", text: "Write again", attrs: { type: "button" } });
  const controls = el("div", { class: "walk-controls" }, [again, next]);
  const handle = el("button", { class: "walk-handle", attrs: { type: "button", role: "slider", "aria-label": "Turn the page", "aria-valuemin": "-180", "aria-valuemax": "180" } });
  handle.append(svgIcon(), el("span", { class: "turn-word", text: "Turn", attrs: { "aria-hidden": "true" } }));
  const upright = el("button", { class: "btn walk-upright", text: "Upright", attrs: { type: "button" } });
  const turnBox = el("div", { class: "walk-turn" }, [upright, handle]);
  // The band across the top: ✕ at its left, the turn at its right, the prompt between; the surface starts under it.
  const top = el("header", { class: "walk-top" }, [close, turnBox, say, text, why]);
  const toastEl = el("p", { class: "walk-toast", attrs: { "aria-hidden": "true" } });
  toastEl.hidden = true;

  let open = false;
  let prompt: Prompt | null = null;
  /** After the walk: lines from the longer pool, or the person's own text, a prompt at a time; null on the walk itself. */
  let extra: { readonly kind: "more" } | { readonly kind: "own"; readonly queue: readonly Prompt[]; readonly total: number } | null = null;
  /** The pool's prompts asked on this page so far: none comes again until all have (hand-more.ts). */
  let moreUsed: readonly string[] = [];
  let lines: RuledLine[] = [];
  let ink: WalkInk = EMPTY_INK;
  /** The zoom each stroke of this prompt was written at. */
  let scales = new Map<string, number>();
  let paths = new Map<string, SVGPathElement>();
  let livePath: SVGPathElement | null = null;
  let live: Stroke | null = null;
  let frame = 0;
  let tool: WalkTool = "pen";
  /** The eraser's pass now: its path on the page, the ink as it leaves it, the strokes it changed, and each new piece's stroke. */
  let erasing: { path: Point[]; now: Stroke[]; ids: Set<string>; origin: Map<string, string> } | null = null;
  let pieceCount = 0;
  const pieceId = (): string => "piece-" + Date.now().toString(36) + "-" + (++pieceCount).toString(36);
  let ring: SVGCircleElement | null = null;
  let eraserPt = 14;
  /** The eraser's way: shown and used at once, kept for every device as the Mac answers. */
  let eraserMode: EraserMode = "precise";
  let stageSize: Size = { width: 1000, height: 800 };
  let angle = 0;
  let sheet: Sheet = sheetFor(stageSize, 0);
  let view: ViewLike = { x: 0, y: 0, scale: 1 };
  let pen: PenAttachment | null = null;
  let untouch: (() => void) | null = null;
  const guard = new PalmGuard();
  /** The finger rule the attached pen was given. */
  let fingersDraw = false;
  /** The kind of the last pointer down on the walk: the stroke starting now is a finger's when "touch". */
  let downType = "";
  let overlays: ReturnType<typeof watchHostOverlays> | null = null;

  const tools = mountWalkTools({
    tool: () => tool,
    setTool(t) {
      tool = t;
      announce(t === "eraser" ? "Eraser. Press it again for its size." : "Pen.");
      showControls();
    },
    pen: () => host.walk().pen,
    setPen(p) {
      host.setPen(p);
      redrawInk();
    },
    eraserPt: () => eraserPt,
    eraserMode: () => eraserMode,
    setEraserMode(m) {
      eraserMode = m;
      host.setEraserMode(m);
      announce(m === "precise" ? "The eraser rubs out only where it passes." : "The eraser takes each stroke it touches.");
    },
    setEraserPt(pt, done) {
      eraserPt = pt;
      if (done) host.setEraser(pt, true);
      showControls();
    },
    zoom: () => view.scale,
    setZoom(z, done) {
      setView(zoomAt(view, clampZoom(z), centre(), sheet, stageSize));
      if (done) keepZoom();
    },
    undo: () => void undo(),
    redo: () => void redo(),
  });
  root.replaceChildren(progress, top, stage, tools.element, tools.panels, controls, done, toastEl, keys);

  // ---- the layout: the band's height, the pill's side and way, the lines' margins ---------------

  const phone = (): boolean => innerWidth < PHONE_WIDTH;
  function layout(): void {
    const p = phone();
    root.dataset.layout = p ? "phone" : "wide";
    tools.orient(p ? "horizontal" : "vertical");
    tools.element.dataset.side = root.dataset.side ?? "left";
    root.style.setProperty("--band", Math.round(top.getBoundingClientRect().height) + "px");
  }
  /** The room kept on each side of a line, the same left and right: past the pill, or a phone's edge margin. */
  function lineMargin(): number {
    if (phone()) return MARGIN_PHONE;
    const pill = tools.element.getBoundingClientRect();
    const s = stage.getBoundingClientRect();
    if (pill.width === 0 || s.width === 0) return MARGIN_WIDE;
    const clear = root.dataset.side === "right" ? s.right - pill.left : pill.right - s.left;
    return Math.max(MARGIN_PHONE, Math.ceil(clear + 16));
  }

  // ---- the sheet and the view ------------------------------------------------------------------

  const centre = (): Point => ({ x: stageSize.width / 2, y: stageSize.height / 2 });
  const measure = (): void => {
    const r = stage.getBoundingClientRect();
    stageSize = { width: r.width || innerWidth, height: r.height || innerHeight };
  };

  function placeSheet(): void {
    sheet = sheetFor(stageSize, angle);
    Object.assign(sheetEl.style, sheetCss(stageSize, sheet));
    const deg = Math.round((angle * 180) / Math.PI);
    handle.setAttribute("aria-valuenow", String(deg));
    handle.setAttribute("aria-valuetext", angleWords(angle));
    upright.hidden = deg === 0;
    placeView();
  }

  function placeView(): void {
    const vb = viewBoxOf(view, sheet);
    guidesSvg.setAttribute("viewBox", vb);
    inkSvg.setAttribute("viewBox", vb);
    stage.dataset.view = [view.x, view.y, view.scale].map((v) => Math.round(v * 100) / 100).join(",");
  }

  function setView(v: ViewLike): void {
    view = { x: v.x, y: v.y, scale: clampZoom(v.scale) };
    placeView();
  }

  /** Turns the sheet, the page under `at` (the stage's middle by default) staying where it is. */
  function setAngle(a: number, at?: Point): void {
    const before = sheet;
    angle = normalAngle(a);
    const after = sheetFor(stageSize, angle);
    view = viewKeeping(view, before, after, stageSize, at) as ViewLike;
    placeSheet();
  }

  const keepTurn = (): void => host.commit(host.state(), { ...host.walk(), turn: angle });
  function keepZoom(): void {
    const z = Math.round(view.scale * 1000) / 1000;
    if (z !== host.walk().zoom) host.commit(host.state(), { ...host.walk(), zoom: z });
    showControls();
  }

  // ---- a glide to the next writing space -----------------------------------------------------

  let glideFrame = 0;
  function stopGlide(): void {
    if (glideFrame !== 0) cancelAnimationFrame(glideFrame);
    glideFrame = 0;
  }
  function glideTo(to: ViewLike): void {
    stopGlide();
    if (reducedMotion()) {
      setView(to);
      return;
    }
    const from = view;
    const start = performance.now();
    const stepGlide = (now: number): void => {
      const t = (now - start) / GLIDE_MS;
      setView(glideView(from, to, t));
      glideFrame = t < 1 ? requestAnimationFrame(stepGlide) : 0;
    };
    glideFrame = requestAnimationFrame(stepGlide);
  }
  const margin = (): number => lineMargin() / view.scale;
  const shift = createLiftShift({
    clock: { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id) },
    decide() {
      const last = ink.past.at(-1);
      if (!open || last?.kind !== "add") return null;
      const box = boxOf([last.stroke]);
      return box ? shiftAfterLift({ visible: visiblePage(view, sheet, stageSize), last: box, lines, margin: margin() }) : null;
    },
    glide: (s) => glideTo({ x: view.x + s.dx, y: view.y + s.dy, scale: view.scale }),
    stop: stopGlide,
  });

  // ---- the lines ---------------------------------------------------------------------------------

  function drawGuides(): void {
    const n = (v: number): string => v.toFixed(2);
    guidesSvg.replaceChildren(
      ...lines.map((l, i) => {
        const g = svgEl("g", { class: "walk-line" });
        Object.assign(g.dataset, { i: String(i), text: l.text, x0: String(l.x0), x1: String(l.x1), baseline: String(l.baseline), xHeight: String(l.xHeight) });
        const line = (y: number, cls: string): SVGLineElement => svgEl("line", { x1: n(l.x0), x2: n(l.x1), y1: n(y), y2: n(y), class: cls });
        g.append(
          svgEl("rect", { x: n(l.x0), width: n(l.x1 - l.x0), y: n(l.xLine), height: n(l.xHeight), class: "walk-band" }),
          line(l.capLine, "walk-cap"),
          line(l.xLine, "walk-x"),
          line(l.baseline, "walk-base"),
          line(l.descender, "walk-desc"),
        );
        return g;
      }),
    );
  }

  // ---- the ink ---------------------------------------------------------------------------------

  const profile = (): PenProfile => host.walk().pen;

  function drawLive(): void {
    frame = 0;
    if (!live) return;
    const kept = strokeToPage(live, view, sheet, stageSize);
    livePath ??= inkSvg.appendChild(svgEl("path", { class: "hand-ink" }));
    livePath.setAttribute("d", inkD(kept, profile()).d);
  }

  function redrawInk(): void {
    paintStrokes(ink.strokes);
    showControls();
  }

  /** Draws these strokes as the ink (an eraser's pass shows what it leaves as it goes). */
  function paintStrokes(strokes: readonly Stroke[]): void {
    inkSvg.replaceChildren();
    paths = new Map(strokes.map((s) => [s.meta.id, inkSvg.appendChild(inkPath(s, profile()))]));
    livePath = null;
    ring = null;
  }

  function showControls(): void {
    const has = ink.strokes.length > 0;
    again.hidden = !has;
    if (!has && tool === "eraser" && ink.past.length === 0) tool = "pen";
    stage.dataset.tool = tool;
    tools.sync({ ink: has, canUndo: ink.past.length > 0, canRedo: ink.future.length > 0 });
  }

  function setInk(next: WalkInk): void {
    ink = next;
    redrawInk();
  }

  function undo(quiet = false): boolean {
    const r = undoInk(ink);
    if (r === null) return false;
    setInk(r);
    if (!quiet) announce("Undone.");
    return true;
  }
  function redo(quiet = false): boolean {
    const r = redoInk(ink);
    if (r === null) return false;
    setInk(r);
    if (!quiet) announce("Redone.");
    return true;
  }

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function toast(words: string): void {
    toastEl.textContent = words;
    toastEl.hidden = false;
    toastEl.classList.remove("show");
    void toastEl.offsetWidth;
    toastEl.classList.add("show");
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastEl.classList.remove("show");
    }, 1600);
  }

  /**
   * The eraser at its newest readings (erase.ts, the notebook's own): precise cuts the strokes where
   * it passes, whole strokes takes each one it touches. What it leaves shows at once; a cancelled
   * pass gives everything back.
   */
  function eraseTo(s: Stroke): void {
    if (!erasing) return;
    const pts = s.samples.slice(erasing.path.length).map((q) => stageToPage(q, view, sheet, stageSize));
    if (pts.length === 0) return;
    const from = erasing.path.at(-1) ?? null;
    erasing.path.push(...pts);
    const r = eraserRadius(eraserPt, view.scale);
    const pass = erasePath(erasing.now, from, pts, r, eraserMode, pieceId);
    if (pass.removed.length > 0) {
      for (const id of pass.removed) erasing.ids.add(erasing.origin.get(id) ?? id);
      for (const [piece, was] of pass.origin) erasing.origin.set(piece, erasing.origin.get(was) ?? was);
      erasing.now = pass.strokes;
      paintStrokes(erasing.now);
    }
    const at = pts.at(-1)!;
    ring ??= inkSvg.appendChild(svgEl("circle", { class: "walk-eraser-ring" }));
    ring.setAttribute("cx", at.x.toFixed(2));
    ring.setAttribute("cy", at.y.toFixed(2));
    ring.setAttribute("r", r.toFixed(2));
  }

  /**
   * Attaches the pen with the finger rule as it is now. Only when no stroke is being written: a
   * new attachment drops a stroke in progress (the first Pencil stroke of a first walk was lost so).
   */
  function attach(): void {
    pen?.detach();
    fingersDraw = fingerOn();
    pen = attachPen(stage, {
      // A finger's stroke the browser or a second finger cancels is dropped; the Pencil's is kept.
      style: () => fingerStyle(strokeStyle(profile(), INK), downType === "touch"),
      palm: { touch: fingersDraw ? "draw" : "ignore" },
      onStart: (s) => {
        stopGlide();
        if (tool === "eraser") {
          erasing = { path: [], now: [...ink.strokes], ids: new Set(), origin: new Map() };
          eraseTo(s);
          return;
        }
        live = s;
      },
      onPoint: (s) => {
        if (erasing) {
          eraseTo(s);
          return;
        }
        live = s;
        if (frame === 0) frame = requestAnimationFrame(drawLive);
      },
      onEnd: (s) => {
        if (erasing) {
          eraseTo(s);
          const pass = erasing;
          erasing = null;
          ring?.remove();
          ring = null;
          const ids = [...pass.ids].filter((id) => !pass.origin.has(id));
          if (ids.length > 0) {
            // A piece was written at the zoom its stroke was.
            for (const [piece, was] of pass.origin) {
              const at = scales.get(was);
              if (at !== undefined) scales.set(piece, at);
            }
            setInk(replaceStrokes(ink, pass.now));
            const whole = pass.origin.size === 0;
            announce(whole ? (ids.length === 1 ? "Erased a stroke." : "Erased " + ids.length + " strokes.") : ids.length === 1 ? "Erased part of a stroke." : "Erased parts of " + ids.length + " strokes.");
          } else paintStrokes(ink.strokes);
          return;
        }
        live = null;
        if (frame !== 0) cancelAnimationFrame(frame);
        frame = 0;
        const kept = strokeToPage(s, view, sheet, stageSize);
        scales.set(kept.meta.id, Math.round(view.scale * 1000) / 1000);
        livePath?.remove();
        livePath = null;
        ink = addStroke(ink, kept);
        paths.set(kept.meta.id, inkSvg.appendChild(inkPath(kept, profile())));
        showControls();
        shift.penUp();
      },
      onCancel: () => {
        if (erasing) {
          erasing = null;
          paintStrokes(ink.strokes);
          return;
        }
        live = null;
        livePath?.remove();
        livePath = null;
      },
    });
  }

  // ---- the prompt ------------------------------------------------------------------------------

  /** The prompt now: the walk's own first (and letters asked again), then the lines after it. */
  function pick(): Prompt | null {
    const planned = nextPrompt(host.plan(), host.walk());
    if (planned !== null) return planned;
    if (extra?.kind === "own" && extra.queue.length > 0) return extra.queue[0]!;
    if (extra?.kind === "more") {
      const width = lineWidthFor(stageSize.width, clampZoom(host.walk().zoom), WALK_X_HEIGHT, 2 * lineMargin());
      const d = nextMore(moreUsed, undefined, (p) => fitsLines(p, width, WALK_X_HEIGHT, host.state().hand.metrics));
      moreUsed = d.used;
      return d.prompt;
    }
    extra = null;
    return null;
  }

  function show(): void {
    measure();
    prompt = pick();
    ink = EMPTY_INK;
    scales = new Map();
    tool = "pen";
    shift.cancel();
    angle = normalAngle(host.walk().turn);
    const zoom = clampZoom(host.walk().zoom);
    root.dataset.side = controlsSide(host.walk().setup.handed);
    const p = progressOf(host.plan(), host.walk());
    bar.style.width = (p.fraction * 100).toFixed(1) + "%";
    const end = prompt === null;
    // The end is one block of its own: no band, no line, no tools, nothing to write on.
    done.hidden = !end;
    top.hidden = end;
    stage.hidden = end;
    tools.element.hidden = end;
    controls.hidden = end;
    root.toggleAttribute("data-end", end);
    root.setAttribute("aria-labelledby", end ? "walk-done-h" : "walk-say");
    if (end) tools.closePanel();
    tools.element.dataset.side = root.dataset.side;
    const words = prompt === null ? "your hand" : prompt.text;
    const width = promptLineWidth(words, stageSize.width, zoom, WALK_X_HEIGHT, 2 * lineMargin());
    lines = walkLines(words, width, WALK_X_HEIGHT, host.state().hand.metrics);
    if (prompt === null) {
      say.textContent = "";
      text.textContent = "";
      text.classList.remove("small-caps", "math", "lines");
      why.textContent = "";
    } else if (isExtra(prompt)) {
      say.textContent = PART_WORDS[prompt.part] + (extra?.kind === "own" ? " · " + progressWords(extra.total - extra.queue.length, extra.total) : "");
      text.textContent = lines.map((l) => l.text).join("\n");
      text.classList.remove("small-caps");
      text.classList.toggle("math", prompt.role === "math");
      text.classList.toggle("lines", lines.length > 1);
      why.textContent = "";
    } else {
      say.textContent = PART_WORDS[prompt.part] + " · " + progressWords(p.done, p.total);
      // The prompt broken as its lines are, so each line's words are plain to see.
      text.textContent = lines.map((l) => l.text).join("\n");
      text.classList.toggle("small-caps", prompt.small === true);
      text.classList.toggle("math", prompt.role === "math");
      text.classList.toggle("lines", lines.length > 1);
      why.textContent = prompt.why ?? "";
    }
    why.hidden = why.textContent === "";
    endBox.hidden = prompt !== null || !ownForm.hidden;
    if (prompt !== null) showOwn(false);
    // The band's height is known once its words are in; the surface under it is measured again.
    layout();
    measure();
    sheet = sheetFor(stageSize, angle);
    // Equal margins: a line that fits is centred; a longer one starts at the margin and the page moves along it.
    const m = lineMargin();
    const shown = (lines[0]!.x1 - lines[0]!.x0) * zoom;
    const startX = shown <= stageSize.width - 2 * m ? Math.round((stageSize.width - shown) / 2) : m;
    view = viewShowing({ x: lines[0]!.x0, y: lines[0]!.baseline }, { x: startX, y: Math.round(stageSize.height * FIRST_LINE_AT) }, zoom, sheet, stageSize);
    placeSheet();
    drawGuides();
    redrawInk();
  }

  function onNext(): void {
    if (prompt === null) {
      host.leave();
      return;
    }
    const state = host.state();
    const walk = host.walk();
    if (isExtra(prompt)) {
      // A line after the walk teaches the hand as the walk's do; an empty page passes it.
      if (ink.strokes.length === 0) announce("Skipped.");
      else {
        const r = writeExtra(state, walk, prompt, writtenLines(), scales);
        host.commit(r.state, r.walk);
        if (r.unsure.length > 0) announce(r.unsure.map((u) => u.words).join(" ") + " I will ask for those alone.");
      }
      if (extra?.kind === "own" && extra.queue[0]?.id === prompt.id) {
        const queue = extra.queue.slice(1);
        extra = queue.length > 0 ? { ...extra, queue } : null;
        if (extra === null) announce("That was all of your text.");
      }
    } else if (ink.strokes.length === 0) {
      host.commit(state, skipPrompt(walk, prompt));
      announce("Skipped.");
    } else {
      const r = writeLines(state, walk, prompt, writtenLines(), scales);
      host.commit(r.state, r.walk);
      if (r.unsure.length > 0) announce(r.unsure.map((u) => u.words).join(" ") + " I will ask for those alone.");
    }
    show();
    focusPrompt();
  }

  /** The focus on what is asked now: the prompt's words, or the end's heading (no ring: the page put it there). */
  const focusPrompt = (): void => (prompt === null ? doneH : text).focus({ preventScroll: true });

  /** The ink of this prompt, line by line, as the hand takes it in. */
  function writtenLines(): { text: string; strokes: Stroke[]; guides: { baseline: number; xHeight: number } }[] {
    const byLine = strokesByLine(ink.strokes, lines);
    return lines.map((l, i) => ({ text: l.text, strokes: byLine[i] ?? [], guides: { baseline: l.baseline, xHeight: l.xHeight } }));
  }

  // ---- after the walk: keep writing, or write my own text ---------------------------------------

  function showOwn(on: boolean): void {
    ownForm.hidden = !on;
    ownBtn.setAttribute("aria-expanded", String(on));
    if (prompt === null) endBox.hidden = on;
    if (!on) ownStatus.textContent = "";
  }
  ownSay.addEventListener("input", () => {
    ownStatus.textContent = "";
  });
  keepBtn.addEventListener("click", () => {
    extra = { kind: "more" };
    show();
    announce("More lines. Write as many as you like; ✕ stops.");
    text.focus({ preventScroll: true });
  });
  ownBtn.addEventListener("click", () => {
    showOwn(true);
    ownSay.focus();
  });
  ownCancel.addEventListener("click", () => {
    showOwn(false);
    ownBtn.focus();
  });
  ownForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const queue = ownPrompts(ownSay.value);
    if (queue.length === 0) {
      ownStatus.textContent = "Type or say a few words first.";
      ownSay.focus();
      return;
    }
    extra = { kind: "own", queue, total: queue.length };
    ownSay.value = "";
    showOwn(false);
    show();
    announce(queue.length === 1 ? "Your text is one sentence." : "Your text is " + queue.length + " sentences.");
    text.focus({ preventScroll: true });
  });

  // ---- a palm never presses a control ----------------------------------------------------------

  // The last pointer that went down: a click that follows a palm's touch is the palm's.
  let lastDownWasPalm = false;
  /** The prompt's words over the surface take no press, but a press on them is not writing. */
  const wordsOver = (): KeepOutRect[] =>
    [say, text, why].flatMap((p) => {
      if (p.hidden || p.textContent === "") return [];
      // The words' own box, not the full-width paragraph: a range hugs the text.
      const range = document.createRange();
      range.selectNodeContents(p);
      return [...range.getClientRects()].map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    });
  const keptOut = (e: PointerEvent): boolean => insideAny(e.clientX, e.clientY, overlays?.rects() ?? []) || insideAny(e.clientX, e.clientY, wordsOver());
  const onControls = (t: EventTarget | null): boolean => t instanceof Node && (controls.contains(t) || top.contains(t) || tools.element.contains(t) || tools.panels.contains(t) || done.contains(t));
  const onDownAnywhere = (e: PointerEvent): void => {
    downType = e.pointerType;
    if (stage.contains(e.target as Node) && keptOut(e)) {
      // Begun on what is not the writing surface: never a mark, whatever the pointer or the setting.
      e.preventDefault();
      e.stopPropagation();
      if (e.pointerType === "pen") guard.penSeen(e.timeStamp);
      return;
    }
    if (stage.contains(e.target as Node)) {
      if (tools.closePanel()) {
        // A press on the page that puts the pen away does only that.
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.pointerType === "pen" || e.pointerType === "mouse") shift.penDown();
      else if (e.pointerType === "touch") shift.cancel();
    }
    if (e.pointerType === "pen") {
      guard.penSeen(e.timeStamp);
      guard.penDown(e.pointerId);
      lastDownWasPalm = false;
      return;
    }
    if (e.pointerType !== "touch") {
      lastDownWasPalm = false;
      return;
    }
    const palm = guard.touchDown(e.pointerId, e.timeStamp);
    lastDownWasPalm = palm;
    if (palm && onControls(e.target)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const onUpAnywhere = (e: PointerEvent): void => {
    if (e.pointerType === "pen") guard.penUp(e.pointerId, e.timeStamp);
    else if (e.pointerType === "touch") guard.touchUp(e.pointerId);
  };
  // A click made by a palm (a touch that landed while the Pencil was down or just after; a key's
  // click has detail 0) is swallowed before any control sees it.
  const onClickAnywhere = (e: MouseEvent): void => {
    if (e.detail > 0 && lastDownWasPalm) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };
  root.addEventListener("pointerdown", onDownAnywhere, true);
  root.addEventListener("pointerup", onUpAnywhere, true);
  root.addEventListener("pointercancel", onUpAnywhere, true);
  root.addEventListener("click", onClickAnywhere, true);

  next.addEventListener("click", onNext);
  see.addEventListener("click", () => host.leave());
  again.addEventListener("click", () => {
    setInk(clearInk(ink));
    announce("Cleared. Write it again, or undo to bring it back.");
    text.focus({ preventScroll: true });
  });
  close.addEventListener("click", () => host.leave());
  upright.addEventListener("click", () => {
    setAngle(0);
    keepTurn();
    announce("The page is upright.");
    handle.focus();
  });

  // ---- keys ------------------------------------------------------------------------------------

  root.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (e.key === "Escape") {
      if (tools.closePanel()) {
        e.preventDefault();
        return;
      }
      if (!ownForm.hidden) {
        e.preventDefault();
        showOwn(false);
        ownBtn.focus();
        return;
      }
      if (t !== handle) {
        e.preventDefault();
        host.leave();
      }
      return;
    }
    // A control that reads keys of its own keeps them.
    if (t && (t.matches("input, textarea, select, [role=slider]") || t.isContentEditable)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (mod && (k === "z" || k === "y")) {
      e.preventDefault();
      const did = k === "y" || e.shiftKey ? redo() : undo();
      if (did) toast(k === "y" || e.shiftKey ? "Redone" : "Undone");
      return;
    }
    if (mod || e.altKey) return;
    const step = 0.15;
    const pan: Record<string, [number, number]> = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    const d = pan[e.key];
    if (d) {
      e.preventDefault();
      stopGlide();
      setView(panBy(view, d[0] * stageSize.width * step, d[1] * stageSize.height * step, angle));
      return;
    }
    if (e.key === "+" || e.key === "=" || e.key === "-" || e.key === "_" || e.key === "0") {
      e.preventDefault();
      const z = e.key === "0" ? 1 : e.key === "-" || e.key === "_" ? view.scale / 1.25 : view.scale * 1.25;
      setView(zoomAt(view, clampZoom(z), centre(), sheet, stageSize));
      keepZoom();
      announce("Writing size: " + (Math.round(view.scale * 100) + "%") + ".");
      return;
    }
    const turned = turnKey(e.key, angle, e.shiftKey);
    if (turned !== null) {
      e.preventDefault();
      setAngle(turned);
      keepTurn();
      announce("The page is " + angleWords(angle) + ".");
      return;
    }
    if (k === "e" || k === "p") {
      e.preventDefault();
      tool = k === "e" ? "eraser" : "pen";
      announce(tool === "eraser" ? "Eraser." : "Pen.");
      showControls();
    }
  });

  // ---- the turn handle: drag it round the middle, or arrow keys --------------------------------

  let dragging: number | null = null;
  handle.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" && guard.isPalm(e.pointerId)) return;
    dragging = e.pointerId;
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  handle.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const r = stage.getBoundingClientRect();
    setAngle(handleAngle({ x: e.clientX - r.left, y: e.clientY - r.top }, { x: r.width / 2, y: r.height / 2 }));
  });
  const endDrag = (e: PointerEvent): void => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    setAngle(snapUpright(angle));
    keepTurn();
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
  handle.addEventListener("keydown", (e) => {
    const a = keyTurn(e.key, angle, e.shiftKey);
    if (a === null) return;
    e.preventDefault();
    e.stopPropagation();
    setAngle(a);
    keepTurn();
  });

  const onResize = (): void => {
    if (!open) return;
    layout();
    measure();
    placeSheet();
  };

  const app = document.getElementById("app");
  return {
    get isOpen() {
      return open;
    },
    open() {
      if (open) return;
      open = true;
      root.hidden = false;
      if (app) app.inert = true;
      document.documentElement.classList.add("walk-open");
      overlays = watchHostOverlays(globalThis as unknown as Parameters<typeof watchHostOverlays>[0]);
      eraserPt = host.eraser();
      eraserMode = host.eraserMode();
      attach();
      // Inside ro the choice is in the host's kv: read, then used if it differs and nothing is being written.
      void deviceKeep.load(FINGER_KEY).then(() => {
        if (open && live === null && erasing === null && fingerOn() !== fingersDraw) attach();
      });
      untouch = attachSurfaceTouch(stage, {
        guard,
        view: () => view,
        setView,
        angle: () => angle,
        setAngle,
        sheet: () => sheet,
        stage: () => stageSize,
        clampScale: clampZoom,
        fingersDraw: () => fingersDraw,
        oneFingerPans: () => parseOneFingerPan(localGet(ONE_FINGER_PAN_KEY)),
        penInUseMs: () => parsePenInUse(localGet(PEN_IN_USE_KEY)) * 1000,
        undo,
        redo,
        toast,
        announce,
        moving() {
          shift.cancel();
        },
        settled() {
          keepZoom();
          if (normalAngle(host.walk().turn) !== angle) keepTurn();
        },
      });
      addEventListener("resize", onResize);
      show();
      focusPrompt();
    },
    close() {
      if (!open) return;
      open = false;
      pen?.detach();
      pen = null;
      overlays?.stop();
      overlays = null;
      untouch?.();
      untouch = null;
      shift.cancel();
      tools.closePanel();
      extra = null;
      showOwn(false);
      removeEventListener("resize", onResize);
      root.hidden = true;
      if (app) app.inert = false;
      document.documentElement.classList.remove("walk-open");
      ink = EMPTY_INK;
    },
  };
}

function svgIcon(): SVGSVGElement {
  const s = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "i" });
  s.append(svgEl("path", { d: "M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4" }));
  return s;
}
