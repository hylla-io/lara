/**
 * A small writing pad that turns as the walk's page does (notebook-turn.ts): two fingers twist it
 * (with the notebook's dead zone and its snap to upright), its turn handle drags it round or takes
 * the arrow keys, [ and ] turn it and \ stands it upright from the keys of the pad's part of the
 * page, and Upright shows while it is turned. The pad on the screen (the stage) never turns: its
 * sheet does, so every pointer is read on the stage and taken through toSheet, and what is drawn is
 * kept upright in the sheet's own units, whatever the turn.
 *
 * Used by "My hand": the letter's "Rub out and redraw" and the pen's pad (hand-review-view.ts,
 * hand-try-view.ts). The walk wires the same pieces into its own full-screen surface.
 */
import type { Stroke } from "linje";
import { announce, el } from "./dom.ts";
import { svgEl } from "./hand-ink.ts";
import { azimuthOnSheet, type Pinch, pinchStep, type Point, settleAngle, type Sheet, sheetCss, sheetFor, type Size, stageToSheet, startPinch, tiltOnSheet, turnKey } from "./notebook-turn.ts";
import { angleWords, handleAngle, keyTurn, normalAngle, snapUpright } from "./surface-rotate.ts";

/** A sheet the size of its stage, turned in place: for a figure that keeps its size as it turns. */
export const sameSizeSheet = (stage: Size, angle: number): Sheet => ({ angle: normalAngle(angle), width: stage.width, height: stage.height });

/** The stage's box on the screen, as getBoundingClientRect gives it. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** A pointer's place (clientX, clientY) on the sheet of a stage whose box on the screen is the one given. */
export function clientToSheet(client: Point, box: Box, sheet: Sheet): Point {
  return stageToSheet({ x: client.x - box.left, y: client.y - box.top }, sheet, { width: box.width, height: box.height });
}

/** A stroke read on the stage (from its top left, as linje's attachPen reads it), as kept: upright on the sheet. */
export function strokeOnSheet(s: Stroke, sheet: Sheet, stage: Size): Stroke {
  if (sheet.angle === 0 && sheet.width === stage.width && sheet.height === stage.height) return s;
  return {
    ...s,
    samples: s.samples.map((q) => {
      const p = stageToSheet(q, sheet, stage);
      const tilt = q.tiltX !== undefined && q.tiltY !== undefined ? tiltOnSheet(q.tiltX, q.tiltY, sheet.angle) : {};
      return { ...q, x: p.x, y: p.y, ...tilt, ...(q.azimuth !== undefined ? { azimuth: azimuthOnSheet(q.azimuth, sheet.angle) } : {}) };
    }),
  };
}

/** A point of an SVG's CSS box on its viewBox (preserveAspectRatio xMidYMid meet, the default). */
export function viewBoxPoint(p: Point, box: Size, vb: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }): Point {
  if (vb.width <= 0 || vb.height <= 0 || box.width <= 0 || box.height <= 0) return { x: vb.x, y: vb.y };
  const k = Math.min(box.width / vb.width, box.height / vb.height);
  const dx = (box.width - vb.width * k) / 2;
  const dy = (box.height - vb.height * k) / 2;
  return { x: vb.x + (p.x - dx) / k, y: vb.y + (p.y - dy) / k };
}

/** Where the stage's top left sits on its sheet: the sheet is centred on the stage. */
export const sheetOffset = (sheet: Sheet, stage: Size): Point => ({ x: (sheet.width - stage.width) / 2, y: (sheet.height - stage.height) / 2 });

/** Two fingers began a twist: the gesture as notebook-turn.ts reads it (the zoom is left out). */
export const startTwist = (a: Point, b: Point, angle: number, stage: Size): Pinch => startPinch(a, b, { x: 0, y: 0, scale: 1 }, sheetFor(stage, angle), stage);

/** The fingers now at a and b: the pad's angle (within the dead zone, still the angle it began at). */
export function twistTo(p: Pinch, a: Point, b: Point, stage: Size): { readonly angle: number; readonly pinch: Pinch } {
  const s = pinchStep(p, a, b, stage, () => 1);
  return { angle: s.angle, pinch: s.pinch };
}

export interface PadTurnOptions {
  /** The pad on the screen: it never turns; pointers are read on it. */
  readonly stage: HTMLElement;
  /** What turns inside it: the paper and the ink. */
  readonly sheet: HTMLElement | SVGElement;
  /** Where [, ] and \ are heard: the pad's part of the page. */
  readonly keys: HTMLElement;
  /** The handle's name: "Turn the pad". */
  readonly name: string;
  /** The sheet for a stage and an angle: the square over the stage's diagonal (the notebook's) unless given. */
  readonly sheetOf?: (stage: Size, angle: number) => Sheet;
  /** Whether the pad turns now (a figure only while it is drawn on). */
  readonly active?: () => boolean;
  /** A turn the person settled on: keep it. */
  readonly keep?: (angle: number) => void;
  /** The sheet moved: redraw what depends on its size. */
  readonly placed?: () => void;
  /** Two fingers came down: drop what the first finger began to draw. */
  readonly twisting?: () => void;
}

export interface PadTurn {
  /** The turn handle and Upright, to sit by the pad. */
  readonly element: HTMLElement;
  angle(): number;
  sheet(): Sheet;
  /** The stage's size as last measured. */
  size(): Size;
  /** Turns the sheet; with keep, the angle is kept too. */
  set(angle: number, keep?: boolean): void;
  /** Reads the stage's size again and places the sheet. */
  measure(): void;
  /** A pointer's place on the sheet, upright. */
  toSheet(clientX: number, clientY: number): Point;
  /** Two fingers are twisting it now: a pointer that comes down meanwhile draws nothing. */
  busy(): boolean;
  detach(): void;
}

const TAKES_KEYS = "input, textarea, select, [role=slider], [contenteditable=true]";

export function mountPadTurn(o: PadTurnOptions): PadTurn {
  const sheetOf = o.sheetOf ?? sheetFor;
  const active = o.active ?? ((): boolean => true);
  let angle = 0;
  let size: Size = { width: 1, height: 1 };
  let sheet: Sheet = sheetOf(size, 0);

  const icon = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "i" });
  icon.append(svgEl("path", { d: "M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4" }));
  // One look wherever a page turns (the walk's too): the handle says "Turn" beside its icon, and Upright is a button.
  const handle = el("button", { class: "pad-handle", attrs: { type: "button", role: "slider", "aria-label": o.name, "aria-valuemin": "-180", "aria-valuemax": "180", "aria-valuenow": "0", "aria-valuetext": "upright" } });
  handle.append(icon, el("span", { class: "turn-word", text: "Turn", attrs: { "aria-hidden": "true" } }));
  const upright = el("button", { class: "btn pad-upright", text: "Upright", attrs: { type: "button" } });
  upright.hidden = true;
  const element = el("div", { class: "pad-turn" }, [handle, upright]);

  const box = (): Box => {
    const r = o.stage.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width || 1, height: r.height || 1 };
  };
  function place(): void {
    sheet = sheetOf(size, angle);
    Object.assign((o.sheet as HTMLElement).style, sheetCss(size, sheet));
    const deg = Math.round((angle * 180) / Math.PI);
    handle.setAttribute("aria-valuenow", String(deg));
    handle.setAttribute("aria-valuetext", angleWords(angle));
    upright.hidden = deg === 0;
    o.placed?.();
  }
  function measure(): void {
    const b = box();
    size = { width: b.width, height: b.height };
    place();
  }
  function set(a: number, keep = false): void {
    angle = normalAngle(a);
    place();
    if (keep) o.keep?.(angle);
  }

  upright.addEventListener("click", () => {
    set(0, true);
    announce("The pad is upright.");
    handle.focus();
  });

  // The handle: drag it round the pad's middle, or arrow keys on it.
  let dragging: number | null = null;
  handle.addEventListener("pointerdown", (e) => {
    dragging = e.pointerId;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // A pointer the browser no longer tracks: its moves still come here.
    }
    e.preventDefault();
  });
  handle.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    const b = box();
    set(handleAngle({ x: e.clientX, y: e.clientY }, { x: b.left + b.width / 2, y: b.top + b.height / 2 }));
  });
  const endDrag = (e: PointerEvent): void => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    set(snapUpright(angle), true);
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
  handle.addEventListener("keydown", (e) => {
    const a = keyTurn(e.key, angle, e.shiftKey);
    if (a === null) return;
    e.preventDefault();
    e.stopPropagation();
    set(a, true);
  });

  // [ and ] turn it, \ stands it upright, from any key on the pad's part of the page that is not typing.
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target as HTMLElement | null;
    if (!active() || e.metaKey || e.ctrlKey || e.altKey || (t && (t.matches(TAKES_KEYS) || t.isContentEditable))) return;
    const a = turnKey(e.key, angle, e.shiftKey);
    if (a === null) return;
    e.preventDefault();
    set(a, true);
    announce("The pad is " + angleWords(angle) + ".");
  };
  o.keys.addEventListener("keydown", onKey);

  // Two fingers twist it; a pen ends a twist.
  const fingers = new Map<number, Point>();
  let pinch: Pinch | null = null;
  const local = (e: PointerEvent): Point => {
    const b = box();
    return { x: e.clientX - b.left, y: e.clientY - b.top };
  };
  const pair = (): [Point, Point] | null => {
    const v = [...fingers.values()];
    return v.length === 2 ? [v[0]!, v[1]!] : null;
  };
  const down = (e: PointerEvent): void => {
    if (e.pointerType !== "touch") {
      if (e.pointerType === "pen") {
        fingers.clear();
        pinch = null;
      }
      return;
    }
    if (!active() || fingers.size >= 2) return;
    fingers.set(e.pointerId, local(e));
    const p = pair();
    if (p) {
      measure();
      pinch = startTwist(p[0], p[1], angle, size);
      o.twisting?.();
    }
  };
  const move = (e: PointerEvent): void => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, local(e));
    const p = pair();
    if (!p || pinch === null) return;
    const s = twistTo(pinch, p[0], p[1], size);
    pinch = s.pinch;
    if (s.angle !== angle) set(s.angle);
  };
  const up = (e: PointerEvent): void => {
    if (!fingers.delete(e.pointerId)) return;
    if (pinch !== null) {
      pinch = null;
      fingers.clear();
      set(settleAngle(angle), true);
    }
  };
  o.stage.addEventListener("pointerdown", down, true);
  o.stage.addEventListener("pointermove", move, true);
  o.stage.addEventListener("pointerup", up, true);
  o.stage.addEventListener("pointercancel", up, true);

  return {
    element,
    angle: () => angle,
    sheet: () => sheet,
    size: () => size,
    set,
    measure,
    busy: () => pinch !== null,
    toSheet(clientX, clientY) {
      const b = box();
      size = { width: b.width, height: b.height };
      sheet = sheetOf(size, angle);
      return clientToSheet({ x: clientX, y: clientY }, b, sheet);
    },
    detach() {
      o.keys.removeEventListener("keydown", onKey);
      o.stage.removeEventListener("pointerdown", down, true);
      o.stage.removeEventListener("pointermove", move, true);
      o.stage.removeEventListener("pointerup", up, true);
      o.stage.removeEventListener("pointercancel", up, true);
      element.remove();
    },
  };
}
