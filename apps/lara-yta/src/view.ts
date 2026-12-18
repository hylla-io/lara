/**
 * The view onto the endless canvas as plain data: where the screen's top-left corner sits in
 * canvas units and how many screen pixels one canvas unit takes. Every change is a pure function
 * from one view to the next, so gestures, keys and jumps are tested without a screen.
 */
import { clamp, type Point, type Rect } from "./geom.ts";

export interface View {
  /** The canvas point at the screen's top-left corner. */
  readonly x: number;
  readonly y: number;
  /** Screen pixels per canvas unit. */
  readonly scale: number;
}

export interface ViewLimits {
  readonly minScale: number;
  readonly maxScale: number;
  /** How far from the origin the screen's corner may go, in canvas units; stroke data stays far inside linje's range. */
  readonly extent: number;
}

export const DEFAULT_LIMITS: ViewLimits = { minScale: 0.1, maxScale: 8, extent: 1_000_000 };

export const HOME: View = { x: 0, y: 0, scale: 1 };

export function clampView(view: View, limits: ViewLimits = DEFAULT_LIMITS): View {
  return {
    x: clamp(view.x, -limits.extent, limits.extent),
    y: clamp(view.y, -limits.extent, limits.extent),
    scale: clamp(view.scale, limits.minScale, limits.maxScale),
  };
}

export function toCanvas(view: View, screen: Point): Point {
  return { x: view.x + screen.x / view.scale, y: view.y + screen.y / view.scale };
}

export function toScreen(view: View, canvas: Point): Point {
  return { x: (canvas.x - view.x) * view.scale, y: (canvas.y - view.y) * view.scale };
}

/** The canvas rectangle a screen of this size shows. */
export function visibleRect(view: View, size: { readonly width: number; readonly height: number }): Rect {
  return { minX: view.x, minY: view.y, maxX: view.x + size.width / view.scale, maxY: view.y + size.height / view.scale };
}

/** Moves the canvas with the hand: a drag of (dx, dy) screen pixels. */
export function panBy(view: View, dx: number, dy: number, limits: ViewLimits = DEFAULT_LIMITS): View {
  return clampView({ x: view.x - dx / view.scale, y: view.y - dy / view.scale, scale: view.scale }, limits);
}

/** Zooms by factor while the canvas point under the screen point stays under it (unless a limit stops the zoom). */
export function zoomAbout(view: View, screen: Point, factor: number, limits: ViewLimits = DEFAULT_LIMITS): View {
  const anchor = toCanvas(view, screen);
  const scale = clamp(view.scale * factor, limits.minScale, limits.maxScale);
  return clampView({ x: anchor.x - screen.x / scale, y: anchor.y - screen.y / scale, scale }, limits);
}

/** The view that shows the canvas rectangle centred and whole on a screen of this size, with a margin in screen pixels. */
export function fitRect(rect: Rect, size: { readonly width: number; readonly height: number }, margin = 48, limits: ViewLimits = DEFAULT_LIMITS): View {
  const w = Math.max(1e-6, rect.maxX - rect.minX);
  const h = Math.max(1e-6, rect.maxY - rect.minY);
  const scale = clamp(Math.min((size.width - 2 * margin) / w, (size.height - 2 * margin) / h), limits.minScale, Math.min(limits.maxScale, 2));
  const cx = (rect.minX + rect.maxX) / 2;
  const cy = (rect.minY + rect.maxY) / 2;
  return clampView({ x: cx - size.width / 2 / scale, y: cy - size.height / 2 / scale, scale }, limits);
}

/** The view whose screen centre is at the canvas point, at the given scale. */
export function centreOn(point: Point, scale: number, size: { readonly width: number; readonly height: number }, limits: ViewLimits = DEFAULT_LIMITS): View {
  const s = clamp(scale, limits.minScale, limits.maxScale);
  return clampView({ x: point.x - size.width / 2 / s, y: point.y - size.height / 2 / s, scale: s }, limits);
}

// ---------------------------------------------------------------- input routing

export type PointerKind = "pen" | "touch" | "mouse";

/**
 * Who does what: the Pencil always draws and a finger always moves the canvas, so a resting
 * palm can never draw. While the pen is down every touch is ignored, so the palm does not pan
 * under the writing hand either. A mouse draws, for a desk without a Pencil.
 */
export function routeInput(kind: PointerKind, penDown: boolean): "draw" | "move" | "ignore" {
  if (kind === "pen" || kind === "mouse") return "draw";
  return penDown ? "ignore" : "move";
}

// ---------------------------------------------------------------- finger gestures

export interface Finger {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Fingers on the glass. When the count changes the gesture starts again from the current view,
 * so lifting one of two fingers turns a pinch into a pan without a jump.
 */
export interface Gesture {
  readonly start: readonly Finger[];
  readonly now: readonly Finger[];
  readonly view0: View;
}

export const NO_GESTURE: Gesture = { start: [], now: [], view0: HOME };

function rebase(fingers: readonly Finger[], view: View): Gesture {
  return { start: fingers, now: fingers, view0: view };
}

export function fingerDown(g: Gesture, view: View, finger: Finger): Gesture {
  // Two fingers are a pinch; a third adds nothing and is left out.
  if (g.now.length >= 2 || g.now.some((f) => f.id === finger.id)) return g;
  return rebase([...g.now, finger], view);
}

export function fingerUp(g: Gesture, view: View, id: number): Gesture {
  if (!g.now.some((f) => f.id === id)) return g;
  return rebase(
    g.now.filter((f) => f.id !== id),
    view,
  );
}

/** One finger pans; two pan by their midpoint and zoom by their spread, about the midpoint. */
export function fingerMove(g: Gesture, finger: Finger, limits: ViewLimits = DEFAULT_LIMITS): { gesture: Gesture; view: View } {
  const now = g.now.map((f) => (f.id === finger.id ? finger : f));
  const gesture = { ...g, now };
  const v0 = g.view0;
  if (now.length === 1) {
    const a = g.start[0]!;
    const b = now[0]!;
    return { gesture, view: panBy(v0, b.x - a.x, b.y - a.y, limits) };
  }
  if (now.length === 2) {
    const [a0, b0] = [g.start[0]!, g.start[1]!];
    const [a1, b1] = [now[0]!, now[1]!];
    const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
    const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
    const d0 = Math.max(1, Math.hypot(b0.x - a0.x, b0.y - a0.y));
    const d1 = Math.max(1, Math.hypot(b1.x - a1.x, b1.y - a1.y));
    const anchor = toCanvas(v0, m0);
    const scale = clamp(v0.scale * (d1 / d0), limits.minScale, limits.maxScale);
    return { gesture, view: clampView({ x: anchor.x - m1.x / scale, y: anchor.y - m1.y / scale, scale }, limits) };
  }
  return { gesture, view: v0 };
}

// ---------------------------------------------------------------- inertia

/** One recent pan position, in screen pixels, for the fling's speed. */
export interface PanSample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

export interface Inertia {
  /** Screen pixels per millisecond. */
  readonly vx: number;
  readonly vy: number;
}

/** Below this speed (px/ms) a lift is a stop, not a fling. */
const FLING_MIN = 0.15;
/** The speed falls by e every this many ms. */
const FLING_DECAY_MS = 325;
/** Only the last this many ms of the drag set the speed. */
const FLING_WINDOW_MS = 100;

/** The fling a finger leaves behind, or null; none at all when the person asks for reduced motion. */
export function startInertia(samples: readonly PanSample[], reducedMotion: boolean): Inertia | null {
  if (reducedMotion || samples.length < 2) return null;
  const last = samples[samples.length - 1]!;
  const recent = samples.filter((s) => last.t - s.t <= FLING_WINDOW_MS);
  const first = recent[0]!;
  const dt = last.t - first.t;
  if (dt <= 0) return null;
  const vx = (last.x - first.x) / dt;
  const vy = (last.y - first.y) / dt;
  return Math.hypot(vx, vy) < FLING_MIN ? null : { vx, vy };
}

/** Advances a fling by dt milliseconds; the inertia comes back null when it has stopped. */
export function stepInertia(inertia: Inertia, view: View, dtMs: number, limits: ViewLimits = DEFAULT_LIMITS): { view: View; inertia: Inertia | null } {
  const k = Math.exp(-dtMs / FLING_DECAY_MS);
  // The distance is the integral of the decaying speed over dt.
  const travel = FLING_DECAY_MS * (1 - k);
  const next = panBy(view, inertia.vx * travel, inertia.vy * travel, limits);
  const vx = inertia.vx * k;
  const vy = inertia.vy * k;
  return { view: next, inertia: Math.hypot(vx, vy) < 0.01 ? null : { vx, vy } };
}
