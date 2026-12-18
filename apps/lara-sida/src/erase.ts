/** Which strokes a stroke eraser at one point touches. */
import type { Stroke } from "linje";

export interface Point {
  readonly x: number;
  readonly y: number;
}

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Distance from a point to a stroke's centre line. */
export function distanceToStroke(stroke: Stroke, p: Point): number {
  const s = stroke.samples;
  const first = s[0];
  if (!first) return Infinity;
  if (s.length === 1) return Math.hypot(p.x - first.x, p.y - first.y);
  let best = Infinity;
  for (let i = 1; i < s.length; i++) best = Math.min(best, segmentDistance(p, s[i - 1]!, s[i]!));
  return best;
}

/** Ids of the strokes within `radius` of the point, counting each stroke's own half width. */
export function strokesHit(options: { strokes: readonly Stroke[]; at: Point; radius: number }): string[] {
  const { strokes, at, radius } = options;
  return strokes
    .filter((s) => distanceToStroke(s, at) <= radius + s.meta.baseWidth * 0.75)
    .map((s) => s.meta.id);
}
