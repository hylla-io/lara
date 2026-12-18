/**
 * Handwriting as test data: letters, digits and marks written by formula, as a smooth pen path
 * through the points a hand passes, in a box one unit high. Hold-to-clean-up must never redraw
 * any of the writing here.
 */
import type { Point } from "../geometry.ts";

/** Centripetal-free Catmull-Rom through the points, so the path is smooth like a pen's. */
export function penPath(points: readonly Point[]): (u: number) => Point {
  const n = points.length - 1;
  const at = (i: number): Point => points[Math.max(0, Math.min(n, i))]!;
  return (u) => {
    const f = Math.max(0, Math.min(1, u)) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const t = f - i;
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const t2 = t * t;
    const t3 = t2 * t;
    const c = (a: number, b: number, d: number, e: number): number =>
      0.5 * (2 * b + (-a + d) * t + (2 * a - 5 * b + 4 * d - e) * t2 + (-a + 3 * b - 3 * d + e) * t3);
    return { x: c(p0.x, p1.x, p2.x, p3.x), y: c(p0.y, p1.y, p2.y, p3.y) };
  };
}

const P = (pairs: readonly (readonly [number, number])[]): Point[] => pairs.map(([x, y]) => ({ x, y }));

/** One-stroke writing, y down, about one unit high. */
export const WRITING: Readonly<Record<string, readonly Point[]>> = {
  a: P([[0.8, 0.35], [0.5, 0.2], [0.22, 0.4], [0.22, 0.72], [0.45, 0.88], [0.72, 0.7], [0.8, 0.35], [0.79, 0.7], [0.82, 0.88], [0.95, 0.9]]),
  e: P([[0.15, 0.55], [0.5, 0.55], [0.85, 0.52], [0.78, 0.28], [0.48, 0.16], [0.18, 0.35], [0.17, 0.72], [0.48, 0.92], [0.85, 0.8]]),
  g: P([[0.75, 0.3], [0.45, 0.15], [0.2, 0.33], [0.28, 0.58], [0.58, 0.6], [0.75, 0.3], [0.75, 0.8], [0.72, 1.15], [0.45, 1.35], [0.15, 1.2]]),
  s: P([[0.8, 0.22], [0.5, 0.1], [0.2, 0.25], [0.32, 0.45], [0.66, 0.56], [0.8, 0.76], [0.5, 0.93], [0.15, 0.8]]),
  o: P([[0.5, 0.1], [0.2, 0.3], [0.2, 0.7], [0.5, 0.9], [0.8, 0.7], [0.8, 0.3], [0.52, 0.12]]),
  c: P([[0.82, 0.25], [0.5, 0.1], [0.2, 0.35], [0.2, 0.68], [0.5, 0.9], [0.84, 0.76]]),
  u: P([[0.15, 0.2], [0.18, 0.65], [0.4, 0.9], [0.7, 0.75], [0.8, 0.2], [0.8, 0.75], [0.9, 0.92]]),
  n: P([[0.15, 0.9], [0.15, 0.2], [0.18, 0.5], [0.45, 0.2], [0.75, 0.35], [0.78, 0.9]]),
  m: P([[0.05, 0.9], [0.05, 0.2], [0.1, 0.5], [0.3, 0.2], [0.45, 0.45], [0.48, 0.9], [0.5, 0.45], [0.7, 0.2], [0.88, 0.4], [0.9, 0.9]]),
  w: P([[0.05, 0.2], [0.25, 0.9], [0.5, 0.35], [0.75, 0.9], [0.95, 0.2]]),
  z: P([[0.15, 0.2], [0.85, 0.2], [0.15, 0.9], [0.88, 0.9]]),
  "2": P([[0.15, 0.3], [0.45, 0.06], [0.8, 0.25], [0.7, 0.55], [0.15, 0.95], [0.5, 0.94], [0.9, 0.95]]),
  "3": P([[0.15, 0.15], [0.55, 0.05], [0.8, 0.25], [0.6, 0.45], [0.45, 0.48], [0.62, 0.5], [0.85, 0.7], [0.55, 0.95], [0.15, 0.85]]),
  "5": P([[0.8, 0.08], [0.25, 0.08], [0.2, 0.45], [0.55, 0.4], [0.82, 0.62], [0.6, 0.92], [0.18, 0.85]]),
  "6": P([[0.75, 0.08], [0.4, 0.2], [0.2, 0.6], [0.35, 0.92], [0.7, 0.85], [0.75, 0.6], [0.45, 0.5], [0.22, 0.65]]),
  "8": P([[0.75, 0.2], [0.5, 0.05], [0.22, 0.2], [0.35, 0.42], [0.68, 0.62], [0.76, 0.84], [0.5, 0.97], [0.22, 0.84], [0.32, 0.6], [0.65, 0.4], [0.75, 0.2]]),
  "9": P([[0.75, 0.3], [0.5, 0.08], [0.22, 0.28], [0.4, 0.5], [0.72, 0.38], [0.75, 0.3], [0.72, 0.7], [0.6, 1.0]]),
  integral: P([[0.85, 0.12], [0.72, 0.02], [0.58, 0.12], [0.52, 0.5], [0.46, 0.88], [0.32, 0.99], [0.18, 0.9]]),
  tick: P([[0.1, 0.55], [0.22, 0.7], [0.35, 0.86], [0.6, 0.5], [0.9, 0.1]]),
};

/** The writing at `size` units high, placed at (x, y). */
export function written(name: string, size: number, at: Point = { x: 0, y: 0 }): (u: number) => Point {
  const pts = WRITING[name];
  if (!pts) throw new Error(`no writing called ${name}`);
  const f = penPath(pts);
  return (u) => {
    const p = f(u);
    return { x: at.x + p.x * size, y: at.y + p.y * size };
  };
}
