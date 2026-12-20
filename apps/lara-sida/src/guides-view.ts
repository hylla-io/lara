/**
 * Temporary guides on the notebook page, the DOM side of notebook-guides.ts. ≡ › Paper › "Guides
 * for a part" asks for a box: drag it out on the page (or, by keyboard, one is placed at the middle
 * of the view). The box shows lines, a grid or dots only inside it; it is moved, resized and turned
 * by three small handles (each 44 px, each with arrow keys), its spacing set by Closer and Wider,
 * and "Done" takes it away. Its guides are drawn on the marks layer: never ink, never synced, never
 * in the picture a section sends to the reader. "Keep my lines straight" (off unless switched on)
 * lays each written line in the box onto its guide, rigidly, as one step Undo takes back.
 */
import type { Stroke } from "linje";
import { el } from "./dom.ts";
import {
  boxFromDrag, corners, fitBaseline, GUIDE_KINDS, GUIDE_WORDS, type GuideBox, type GuideKind, guideMarks, moveBox, nudgeFor, PITCH, pitchWords, type Point, resizeBox, type Rigid, rowAt, toBox, turnBox,
} from "./notebook-guides.ts";

export interface GuidesHost {
  /** The overlay on the page's sheet: the box's handles and bar turn with the page. */
  readonly overlay: HTMLElement;
  toCanvas(clientX: number, clientY: number): Point;
  /** A page point on the sheet, in CSS pixels. */
  toScreen(p: Point): Point;
  scale(): number;
  /** The page point at the middle of the view. */
  centre(): Point;
  /** Draw the marks layer again. */
  redraw(): void;
  say(words: string): void;
  startPitch(): Promise<{ readonly pitch: number; readonly xRatio: number }>;
  /** The pen is writing now: a line is never moved under it. */
  penDown(): boolean;
  /** The strokes still on the page, of these ids, that are plain ink (no clean shape). */
  strokes(ids: readonly string[]): Stroke[];
  /** Moves these strokes by a rigid move as one step of the history, with a short settle. */
  nudge(strokes: readonly Stroke[], move: Rigid): void;
  focusCanvas(): void;
}

export interface GuidesView {
  /** Asks for a box: the next drag on the page makes one. */
  ask(): void;
  /** Places a box at the middle of the view (the keyboard's way). */
  placeAtCentre(): Promise<void>;
  /** Places a box over these two corners (a selection's "Guides"); false when it is too small. */
  openOver(a: Point, b: Point): Promise<boolean>;
  readonly asking: boolean;
  readonly box: GuideBox | null;
  /** Draws the guides and the box being dragged out, in page units, on the marks layer. */
  draw(c: CanvasRenderingContext2D, px: number, colours: { readonly rule: string; readonly accent: string; readonly muted: string }): void;
  /** Places the handles again (the view moved). */
  place(): void;
  /** A stroke was written: kept for "Keep my lines straight" when it lies in the box. */
  inkWritten(stroke: Stroke): void;
  /** Takes the box away ("Done", Escape). */
  close(focus: boolean): void;
}

const LINE_PAUSE_MS = 1400;

/** Keeps a pointer's moves on this element; a pointer already gone is let go (its up or cancel still ends the drag). */
function capturePointer(target: Element, id: number): void {
  try {
    target.setPointerCapture(id);
  } catch {
    // Gone already.
  }
}
const STEP = 8;

export function mountGuides(host: GuidesHost): GuidesView {
  let box: GuideBox | null = null;
  let asking = false;
  let drag: { from: Point; to: Point } | null = null;

  // ---- asking for a box: a layer over the page that takes one drag ----------------------------
  const capture = el("div", { class: "guides-capture", attrs: { "aria-hidden": "true" } });
  capture.hidden = true;
  const hint = el("p", { class: "guides-hint", attrs: { role: "status" } }, ["Drag out a box where you will write. ", el("button", { class: "btn quiet", text: "Cancel", attrs: { type: "button", id: "guides-cancel" } })]);
  hint.hidden = true;
  // On the page only while asked for: at rest the overlay holds none of it.
  let captured: number | null = null;
  capture.addEventListener("pointerdown", (e) => {
    if (captured !== null) return;
    captured = e.pointerId;
    capturePointer(capture, e.pointerId);
    const at = host.toCanvas(e.clientX, e.clientY);
    drag = { from: at, to: at };
    e.preventDefault();
  });
  capture.addEventListener("pointermove", (e) => {
    if (captured !== e.pointerId || drag === null) return;
    drag = { ...drag, to: host.toCanvas(e.clientX, e.clientY) };
    host.redraw();
  });
  const endCapture = (e: PointerEvent, cancelled: boolean): void => {
    if (captured !== e.pointerId) return;
    captured = null;
    const d = drag;
    drag = null;
    if (cancelled || d === null) return host.redraw();
    void host.startPitch().then((start) => {
      const made = boxFromDrag(d.from, d.to, start);
      if (made === null) {
        host.redraw();
        host.say("That box is too small. Drag out a larger one, or Cancel.");
        return;
      }
      stopAsking();
      open(made);
      host.say("Guides placed: " + pitchWords(made) + ". Write inside the box; Done takes the guides away.");
    });
  };
  capture.addEventListener("pointerup", (e) => endCapture(e, false));
  capture.addEventListener("pointercancel", (e) => endCapture(e, true));
  hint.querySelector("button")!.addEventListener("click", () => {
    stopAsking();
    host.say("No guides.");
    host.focusCanvas();
  });

  function stopAsking(): void {
    asking = false;
    capture.hidden = true;
    hint.hidden = true;
    capture.remove();
    hint.remove();
    drag = null;
    host.redraw();
  }

  // ---- the box: its bar and three handles -------------------------------------------------------
  const frame = el("div", { class: "guide-box", attrs: { role: "group", "aria-label": "Guides" } });
  const kindButtons = GUIDE_KINDS.map((k) => {
    const b = el("button", { text: GUIDE_WORDS[k], attrs: { type: "button", "aria-pressed": "false", "data-guide-kind": k } });
    b.addEventListener("click", () => set({ kind: k }, GUIDE_WORDS[k] + "."));
    return b;
  });
  const spacing = el("span", { class: "guide-pitch small", attrs: { "aria-live": "polite" } });
  const closer = el("button", { class: "btn quiet", text: "Closer", attrs: { type: "button", "data-guide": "closer" } });
  const wider = el("button", { class: "btn quiet", text: "Wider", attrs: { type: "button", "data-guide": "wider" } });
  closer.addEventListener("click", () => box && set({ pitch: Math.max(PITCH.min, box.pitch - PITCH.step) }, ""));
  wider.addEventListener("click", () => box && set({ pitch: Math.min(PITCH.max, box.pitch + PITCH.step) }, ""));
  const straight = el("button", { class: "switch", attrs: { type: "button", role: "switch", id: "guides-straight", "aria-checked": "false", "aria-labelledby": "guides-straight-t" } });
  straight.addEventListener("click", () => box && set({ straighten: !box.straighten }, box.straighten ? "Your lines stay as you write them." : "Each line you write in the box settles onto its guide. Undo takes a settle back."));
  const done = el("button", { class: "btn primary", text: "Done", attrs: { type: "button", id: "guides-done" } });
  done.addEventListener("click", () => close(true));
  const bar = el("div", { class: "guide-bar", attrs: { role: "toolbar", "aria-label": "Guides" } }, [
    el("div", { class: "seg", attrs: { role: "group", "aria-label": "Guide kind" } }, kindButtons),
    el("div", { class: "guide-space" }, [closer, spacing, wider]),
    el("div", { class: "guide-straight hand-switch" }, [el("span", { class: "t" }, [el("b", { text: "Keep my lines straight", attrs: { id: "guides-straight-t" } })]), straight]),
    done,
  ]);
  const handle = (cls: string, label: string, role?: string): HTMLButtonElement => el("button", { class: "guide-handle " + cls, attrs: { type: "button", "aria-label": label, ...(role ? { role } : {}) } });
  const mover = handle("guide-move", "Move the guides: drag, or arrow keys");
  const sizer = handle("guide-size", "Resize the guides: drag, or arrow keys");
  const turner = handle("guide-turn", "Turn the guides", "slider");
  turner.setAttribute("aria-valuemin", "-180");
  turner.setAttribute("aria-valuemax", "180");
  frame.append(mover, sizer, turner);
  frame.hidden = true;
  // The bar stands upright beside the box, not turned with it, and always on the page: above the
  // box, or below it when there is no room above (the ≡ button sits at the top).
  bar.hidden = true;

  function paint(): void {
    if (!box) return;
    for (const b of kindButtons) b.setAttribute("aria-pressed", String(b.dataset.guideKind === box.kind));
    spacing.textContent = pitchWords(box);
    straight.setAttribute("aria-checked", String(box.straighten));
    const deg = Math.round((box.angle * 180) / Math.PI);
    turner.setAttribute("aria-valuenow", String(deg));
    turner.setAttribute("aria-valuetext", deg === 0 ? "level with the page" : "turned " + Math.abs(deg) + "° to the " + (deg > 0 ? "right" : "left"));
    place();
  }

  function place(): void {
    if (!box || frame.hidden) return;
    const s = host.scale();
    const tl = host.toScreen(corners(box)[0]);
    frame.style.width = (box.w * s).toFixed(1) + "px";
    frame.style.height = (box.h * s).toFixed(1) + "px";
    frame.style.transform = "translate(" + tl.x.toFixed(1) + "px," + tl.y.toFixed(1) + "px) rotate(" + ((box.angle * 180) / Math.PI).toFixed(2) + "deg)";
    const pts = corners(box).map((p) => host.toScreen(p));
    const minX = Math.min(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const w = host.overlay.clientWidth;
    const h = host.overlay.clientHeight;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    // Clear of the handles (22 px past each corner) and of the top of the screen.
    const TOP_ROOM = 72;
    const x = Math.max(8, Math.min(minX, w - bw - 8));
    const above = minY - bh - 26;
    const below = maxY + 26;
    const y = above >= TOP_ROOM ? above : below + bh <= h - 8 ? below : Math.max(8, h - bh - 8);
    bar.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
  }

  function set(change: Partial<GuideBox>, words: string): void {
    if (!box) return;
    box = { ...box, ...change };
    paint();
    host.redraw();
    if (words) host.say(words);
    else if (change.pitch !== undefined) host.say(pitchWords(box) + ".");
  }

  function open(b: GuideBox): void {
    box = b;
    host.overlay.append(bar, frame);
    frame.hidden = false;
    bar.hidden = false;
    paint();
    host.redraw();
    kindButtons.find((k) => k.dataset.guideKind === b.kind)?.focus({ preventScroll: true });
  }

  function close(focus: boolean): void {
    if (box === null && !asking) return;
    flush();
    box = null;
    frame.hidden = true;
    bar.hidden = true;
    bar.remove();
    frame.remove();
    stopAsking();
    host.redraw();
    host.say("Guides away. Your writing stays.");
    if (focus) host.focusCanvas();
  }

  // ---- dragging the handles, and their keys -----------------------------------------------------
  const dragHandle = (h: HTMLButtonElement, step: (from: Point, to: Point, start: GuideBox) => GuideBox): void => {
    let held: { id: number; from: Point; start: GuideBox } | null = null;
    h.addEventListener("pointerdown", (e) => {
      if (!box) return;
      held = { id: e.pointerId, from: host.toCanvas(e.clientX, e.clientY), start: box };
      capturePointer(h, e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    });
    h.addEventListener("pointermove", (e) => {
      if (!held || held.id !== e.pointerId) return;
      box = step(held.from, host.toCanvas(e.clientX, e.clientY), held.start);
      paint();
      host.redraw();
    });
    const end = (e: PointerEvent): void => {
      if (!held || held.id !== e.pointerId) return;
      held = null;
      if (box) host.say(pitchWords(box) + ", " + (turner.getAttribute("aria-valuetext") ?? "") + ".");
    };
    h.addEventListener("pointerup", end);
    h.addEventListener("pointercancel", end);
  };
  dragHandle(mover, (a, b, s) => moveBox(s, b.x - a.x, b.y - a.y));
  dragHandle(sizer, (a, b, s) => {
    const d0 = toBox(a, s);
    const d1 = toBox(b, s);
    return resizeBox(s, d1.x - d0.x, d1.y - d0.y);
  });
  dragHandle(turner, (a, b, s) => {
    const c = { x: s.cx, y: s.cy };
    return turnBox(s, s.angle + Math.atan2(b.y - c.y, b.x - c.x) - Math.atan2(a.y - c.y, a.x - c.x));
  });
  const arrows = (e: KeyboardEvent): [number, number] | null => {
    const n = (e.shiftKey ? STEP * 4 : STEP) / host.scale();
    if (e.key === "ArrowLeft") return [-n, 0];
    if (e.key === "ArrowRight") return [n, 0];
    if (e.key === "ArrowUp") return [0, -n];
    if (e.key === "ArrowDown") return [0, n];
    return null;
  };
  mover.addEventListener("keydown", (e) => {
    const d = arrows(e);
    if (!d || !box) return;
    e.preventDefault();
    set(moveBox(box, d[0], d[1]), "");
  });
  sizer.addEventListener("keydown", (e) => {
    const d = arrows(e);
    if (!d || !box) return;
    e.preventDefault();
    set(resizeBox(box, d[0], d[1]), "");
  });
  turner.addEventListener("keydown", (e) => {
    if (!box) return;
    const step = ((e.shiftKey ? 5 : 1) * Math.PI) / 180;
    const next = e.key === "ArrowRight" || e.key === "ArrowUp" ? box.angle + step : e.key === "ArrowLeft" || e.key === "ArrowDown" ? box.angle - step : e.key === "Home" ? 0 : null;
    if (next === null) return;
    e.preventDefault();
    set(turnBox(box, next), "");
    host.say(turner.getAttribute("aria-valuetext") ?? "");
  });
  frame.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  });

  // ---- keep my lines straight ---------------------------------------------------------------------
  /** The line being written: where its last stroke's middle sat (across the box), and its strokes. */
  let line: { v: number; ids: string[] } | null = null;
  let pause: ReturnType<typeof setTimeout> | null = null;

  function flush(): void {
    if (pause !== null) clearTimeout(pause);
    pause = null;
    const l = line;
    line = null;
    if (!l || !box || !box.straighten) return;
    const strokes = host.strokes(l.ids);
    const fit = fitBaseline(strokes.map((s) => s.samples.map((q) => toBox(q, box!))), box.pitch * 0.3);
    const move = fit ? nudgeFor(fit, box) : null;
    if (!move) return;
    host.nudge(strokes, move);
    host.say("Line settled onto its guide. Undo takes it back.");
  }

  function waitForPause(): void {
    if (pause !== null) clearTimeout(pause);
    pause = setTimeout(function again() {
      // Never under a writing pen: wait for it to lift.
      if (host.penDown()) pause = setTimeout(again, 300);
      else flush();
    }, LINE_PAUSE_MS);
  }

  return {
    ask() {
      if (box) close(false);
      asking = true;
      host.overlay.append(capture, hint);
      capture.hidden = false;
      hint.hidden = false;
      host.say("Drag out a box where you will write.");
    },
    async placeAtCentre() {
      if (box) close(false);
      const start = await host.startPitch();
      const c = host.centre();
      const w = 360 / host.scale();
      const h = Math.max(start.pitch * 3, 160 / host.scale());
      const made = boxFromDrag({ x: c.x - w / 2, y: c.y - h / 2 }, { x: c.x + w / 2, y: c.y + h / 2 }, start);
      if (made) {
        open(made);
        host.say("Guides placed at the middle of the view: " + pitchWords(made) + ". The handles move, resize and turn them with the arrow keys; Done takes them away.");
      }
    },
    get asking() {
      return asking;
    },
    get box() {
      return box;
    },
    draw(c, px, colours) {
      if (drag) {
        c.save();
        c.strokeStyle = colours.accent;
        c.lineWidth = 1.5 * px;
        c.setLineDash([6 * px, 5 * px]);
        c.strokeRect(Math.min(drag.from.x, drag.to.x), Math.min(drag.from.y, drag.to.y), Math.abs(drag.to.x - drag.from.x), Math.abs(drag.to.y - drag.from.y));
        c.restore();
      }
      if (!box) return;
      const m = guideMarks(box);
      c.save();
      // The box's edge, very faint, so the guides read as a part of the page.
      const k = corners(box);
      c.strokeStyle = colours.muted;
      c.globalAlpha = 0.35;
      c.lineWidth = px;
      c.setLineDash([4 * px, 4 * px]);
      c.beginPath();
      k.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
      c.closePath();
      c.stroke();
      c.setLineDash([]);
      c.fillStyle = colours.accent;
      c.globalAlpha = 0.06;
      for (const b of m.bands) {
        c.beginPath();
        b.forEach((p, i) => (i === 0 ? c.moveTo(p.x, p.y) : c.lineTo(p.x, p.y)));
        c.closePath();
        c.fill();
      }
      c.strokeStyle = colours.muted;
      c.globalAlpha = 0.55;
      c.lineWidth = 1.25 * px;
      c.beginPath();
      for (const [p, q] of m.lines) {
        c.moveTo(p.x, p.y);
        c.lineTo(q.x, q.y);
      }
      c.stroke();
      c.globalAlpha = 0.3;
      c.lineWidth = px;
      if (box.kind === "lines") c.setLineDash([6 * px, 5 * px]);
      c.beginPath();
      for (const [p, q] of m.faint) {
        c.moveTo(p.x, p.y);
        c.lineTo(q.x, q.y);
      }
      c.stroke();
      c.setLineDash([]);
      c.globalAlpha = 0.6;
      c.fillStyle = colours.muted;
      c.beginPath();
      for (const d of m.dots) {
        c.moveTo(d.x + 1.6 * px, d.y);
        c.arc(d.x, d.y, 1.6 * px, 0, Math.PI * 2);
      }
      c.fill();
      c.restore();
    },
    place,
    async openOver(a, b) {
      const made = boxFromDrag(a, b, await host.startPitch());
      if (made === null) {
        host.say("That box is too small for guides.");
        return false;
      }
      stopAsking();
      open(made);
      host.say("Guides placed: " + pitchWords(made) + ". Write inside the box; Done takes the guides away.");
      return true;
    },
    inkWritten(stroke) {
      if (!box || !box.straighten || stroke.shape !== undefined || stroke.samples.length === 0) return;
      const xs = stroke.samples.map((q) => q.x);
      const ys = stroke.samples.map((q) => q.y);
      const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
      if (rowAt(mid, box) === null) return;
      // A line of writing drifts as it goes: a stroke belongs to it while it sits near the stroke
      // before. A stroke well above or below starts another line, and the line before settles now.
      const v = toBox(mid, box).y;
      if (line && Math.abs(v - line.v) > box.pitch * 0.6) flush();
      line ??= { v, ids: [] };
      line.v = v;
      line.ids.push(stroke.meta.id);
      waitForPause();
    },
    close,
  };
}

export type { GuideKind };
