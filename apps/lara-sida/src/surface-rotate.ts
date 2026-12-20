/**
 * Turning a writing surface. A person writes on an iPad at an angle that suits the hand, and the
 * surface (its guide lines and ink) turns with them, to any angle: by a two-finger twist, by a small
 * handle (drag it round, or arrow keys on it), and back upright by a reset. Strokes are always kept
 * upright, in the surface's own coordinates, so a letter written on a turned surface is stored as
 * if written straight. Pure maths first; the pointer adapter at the end is the only DOM.
 *
 * How a page adopts it (the notebook next): keep one Turn, set the sheet's CSS transform from
 * `sheetTransform`, pass every pen sample through `toSurface` (or a whole stroke through
 * `strokeToSurface`) before storing it, and call `attachTwist` on the element that receives
 * touches, giving it the page's PalmGuard so a palm never turns the page.
 */
import type { Sample, Stroke } from "linje";
import type { PalmGuard } from "./canvas-palm.ts";

/** A turned sheet: a square of side `size` whose centre sits at (cx, cy) on the stage, turned by `angle` radians clockwise. */
export interface Turn {
  readonly angle: number;
  readonly cx: number;
  readonly cy: number;
  readonly size: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

const TAU = Math.PI * 2;

/** An angle in (-PI, PI]. */
export function normalAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  let r = a % TAU;
  if (r <= -Math.PI) r += TAU;
  if (r > Math.PI) r -= TAU;
  return r + 0;
}

/** The side of a square sheet that covers a w by h stage at any angle. */
export const sheetSize = (w: number, h: number): number => Math.ceil(Math.hypot(w, h));

/** The turn of a sheet centred on a w by h stage. */
export const turnFor = (w: number, h: number, angle: number): Turn => ({ angle: normalAngle(angle), cx: w / 2, cy: h / 2, size: sheetSize(w, h) });

/** A stage point (as a pointer reads it, from the stage's top left) on the sheet, upright. */
export function toSurface(p: Point, t: Turn): Point {
  const dx = p.x - t.cx;
  const dy = p.y - t.cy;
  const c = Math.cos(-t.angle);
  const s = Math.sin(-t.angle);
  return { x: dx * c - dy * s + t.size / 2, y: dx * s + dy * c + t.size / 2 };
}

/** A sheet point where it shows on the stage. */
export function toStage(p: Point, t: Turn): Point {
  const dx = p.x - t.size / 2;
  const dy = p.y - t.size / 2;
  const c = Math.cos(t.angle);
  const s = Math.sin(t.angle);
  return { x: dx * c - dy * s + t.cx, y: dx * s + dy * c + t.cy };
}

/** The sheet's CSS: placed with its centre on the stage's centre, then turned. */
export function sheetTransform(t: Turn): { readonly left: string; readonly top: string; readonly width: string; readonly height: string; readonly transform: string } {
  const px = (v: number): string => Math.round(v * 100) / 100 + "px";
  return {
    left: px(t.cx - t.size / 2),
    top: px(t.cy - t.size / 2),
    width: px(t.size),
    height: px(t.size),
    transform: "rotate(" + Math.round((t.angle * 180) / Math.PI * 100) / 100 + "deg)",
  };
}

/** The turn between two finger pairs: how far the line from one finger to the other turned. */
export function twistBetween(before: readonly [Point, Point], after: readonly [Point, Point]): number {
  const a = Math.atan2(before[1].y - before[0].y, before[1].x - before[0].x);
  const b = Math.atan2(after[1].y - after[0].y, after[1].x - after[0].x);
  return normalAngle(b - a);
}

/** The angle of a point around the centre, for the handle: 0 straight up, clockwise positive. */
export function handleAngle(p: Point, centre: Point): number {
  return normalAngle(Math.atan2(p.x - centre.x, -(p.y - centre.y)));
}

/** An angle within `within` radians of upright snaps to upright, so a near-straight sheet is straight. */
export function snapUpright(a: number, within = (3 * Math.PI) / 180): number {
  const n = normalAngle(a);
  return Math.abs(n) <= within ? 0 : n;
}

export const KEY_STEP = (5 * Math.PI) / 180;

/** The new angle for a key on the handle, or null for a key that does not turn it. */
export function keyTurn(key: string, angle: number, shift = false): number | null {
  const step = shift ? KEY_STEP * 3 : KEY_STEP;
  if (key === "ArrowRight" || key === "ArrowUp") return normalAngle(angle + step);
  if (key === "ArrowLeft" || key === "ArrowDown") return normalAngle(angle - step);
  if (key === "Home" || key === "Escape") return 0;
  return null;
}

/** An angle in whole degrees, in words: "upright", "turned 15° to the right". */
export function angleWords(a: number): string {
  const d = Math.round((normalAngle(a) * 180) / Math.PI);
  if (d === 0) return "upright";
  return "turned " + Math.abs(d) + "° to the " + (d > 0 ? "right" : "left");
}

/** One pen sample on the sheet: its place, and the direction the pen leans, turned back with it. */
export function sampleToSurface(s: Sample, t: Turn): Sample {
  const p = toSurface(s, t);
  const out: { -readonly [K in keyof Sample]: Sample[K] } = { ...s, x: p.x, y: p.y };
  if (s.azimuth !== undefined) out.azimuth = ((s.azimuth - t.angle) % TAU + TAU) % TAU;
  if (s.tiltX !== undefined && s.tiltY !== undefined && t.angle !== 0) {
    // Tilt is two angles in the stage's x and y planes; their tangents turn as a vector does.
    const tx = Math.tan((s.tiltX * Math.PI) / 180);
    const ty = Math.tan((s.tiltY * Math.PI) / 180);
    const c = Math.cos(-t.angle);
    const n = Math.sin(-t.angle);
    out.tiltX = (Math.atan(tx * c - ty * n) * 180) / Math.PI;
    out.tiltY = (Math.atan(tx * n + ty * c) * 180) / Math.PI;
  }
  return out;
}

/** A stroke written on the stage, as kept: upright on the sheet. */
export function strokeToSurface(stroke: Stroke, t: Turn): Stroke {
  return { ...stroke, samples: stroke.samples.map((s) => sampleToSurface(s, t)) };
}

// ---- the pointer adapter -----------------------------------------------------------------------

export interface TwistOptions {
  /** The angle now. */
  angle(): number;
  /** Turns the sheet to this angle. */
  turn(angle: number): void;
  /** The page's palm guard: a finger that lands while the pen is down, or just after, never turns. */
  readonly guard: PalmGuard;
  /** Called when a twist ends, with the angle it left. */
  done?(angle: number): void;
}

/**
 * Two fingers twisting on `element` turn the sheet. Pen readings are told to the guard, so a hand
 * resting while writing is a palm and is ignored until it lifts. Returns a detach function.
 */
export function attachTwist(element: HTMLElement, options: TwistOptions): () => void {
  const fingers = new Map<number, Point>();
  let last: [Point, Point] | null = null;
  const pair = (): [Point, Point] | null => {
    const v = [...fingers.values()];
    return v.length === 2 ? [v[0]!, v[1]!] : null;
  };
  const at = (e: PointerEvent): Point => ({ x: e.clientX, y: e.clientY });
  const down = (e: PointerEvent): void => {
    if (e.pointerType === "pen") {
      options.guard.penSeen(e.timeStamp);
      options.guard.penDown(e.pointerId);
      fingers.clear();
      last = null;
      return;
    }
    if (e.pointerType !== "touch") return;
    if (options.guard.touchDown(e.pointerId, e.timeStamp)) return;
    if (fingers.size >= 2) return;
    fingers.set(e.pointerId, at(e));
    last = pair();
  };
  const move = (e: PointerEvent): void => {
    if (e.pointerType === "pen") {
      options.guard.penSeen(e.timeStamp);
      return;
    }
    if (!fingers.has(e.pointerId) || options.guard.isPalm(e.pointerId)) return;
    fingers.set(e.pointerId, at(e));
    const now = pair();
    if (last && now) {
      const d = twistBetween(last, now);
      if (d !== 0) options.turn(normalAngle(options.angle() + d));
    }
    last = now;
  };
  const up = (e: PointerEvent): void => {
    if (e.pointerType === "pen") {
      options.guard.penUp(e.pointerId, e.timeStamp);
      return;
    }
    options.guard.touchUp(e.pointerId);
    const was = fingers.size === 2;
    fingers.delete(e.pointerId);
    last = pair();
    if (was) {
      const a = snapUpright(options.angle());
      if (a !== options.angle()) options.turn(a);
      options.done?.(a);
    }
  };
  element.addEventListener("pointerdown", down, true);
  element.addEventListener("pointermove", move, true);
  element.addEventListener("pointerup", up, true);
  element.addEventListener("pointercancel", up, true);
  return () => {
    element.removeEventListener("pointerdown", down, true);
    element.removeEventListener("pointermove", move, true);
    element.removeEventListener("pointerup", up, true);
    element.removeEventListener("pointercancel", up, true);
  };
}
