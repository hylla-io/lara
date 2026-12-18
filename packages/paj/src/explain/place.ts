/**
 * Where a label goes so it covers no other label and no point a scene marks: the nearest free spot to where it was
 * asked for, found by stepping just past whatever it hits, and kept on the stage.
 */
import type { Vec2 } from "../vec.ts";

/** A box in stage pixels: left, top, right, bottom. */
export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export const shiftRect = (r: Rect, dx: number, dy: number): Rect => ({ x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy });

/** True when the boxes come closer than gap; gap 0 asks whether they overlap at all. */
export function rectsMeet(a: Rect, b: Rect, gap = 0): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
}

/** The move along one axis that brings [lo, hi] inside [min, max]; none when it is wider than the room. */
function into(lo: number, hi: number, min: number, max: number): number {
  if (hi - lo > max - min) return 0;
  if (lo < min) return min - lo;
  if (hi > max) return max - hi;
  return 0;
}

const MAX_ROUNDS = 3;
const MAX_FRONTIER = 48;

/**
 * The move (dx, dy) that puts want nearest its place, inside bounds, at least gap from every taken box. Each round
 * tries the spots just below, above, right and left of every box the last spots hit. A move down wins a tie, so a
 * label stacked under another keeps reading top to bottom. When nothing is free, the label stays where it was asked
 * for, brought inside the stage.
 */
export function placeRect(want: Rect, taken: readonly Rect[], bounds: Rect, gap = 4): Vec2 {
  const clampMove = (dx: number, dy: number): Vec2 => {
    const r = shiftRect(want, dx, dy);
    return [dx + into(r.x0, r.x1, bounds.x0, bounds.x1), dy + into(r.y0, r.y1, bounds.y0, bounds.y1)];
  };
  const start = clampMove(0, 0);
  const inside = (r: Rect): boolean =>
    (r.x1 - r.x0 > bounds.x1 - bounds.x0 || (r.x0 >= bounds.x0 - 1e-6 && r.x1 <= bounds.x1 + 1e-6)) &&
    (r.y1 - r.y0 > bounds.y1 - bounds.y0 || (r.y0 >= bounds.y0 - 1e-6 && r.y1 <= bounds.y1 + 1e-6));
  const blockers = (m: Vec2): Rect[] => {
    const r = shiftRect(want, m[0], m[1]);
    return taken.filter((t) => rectsMeet(r, t, gap - 1e-6));
  };
  const cost = (m: Vec2): number => Math.abs(m[0]) * 1.15 + Math.abs(m[1]) + (m[1] < 0 ? 0.5 : 0);
  if (blockers(start).length === 0) return start;
  const seen = new Set<string>([start.join(",")]);
  let frontier: Vec2[] = [start];
  let best: Vec2 | null = null;
  for (let round = 0; round < MAX_ROUNDS && frontier.length > 0; round += 1) {
    const next: Vec2[] = [];
    for (const m of frontier) {
      for (const t of blockers(m)) {
        const moves: Vec2[] = [
          [m[0], t.y1 + gap - want.y0],
          [m[0], t.y0 - gap - want.y1],
          [t.x1 + gap - want.x0, m[1]],
          [t.x0 - gap - want.x1, m[1]],
        ];
        for (const raw of moves) {
          const c = clampMove(raw[0], raw[1]);
          const k = c[0].toFixed(3) + "," + c[1].toFixed(3);
          if (seen.has(k)) continue;
          seen.add(k);
          if (blockers(c).length === 0 && inside(shiftRect(want, c[0], c[1]))) {
            if (best === null || cost(c) < cost(best)) best = c;
          } else next.push(c);
        }
      }
    }
    // A free spot found in this round is nearer than any found by stepping further.
    if (best !== null) return best;
    frontier = next.sort((a, b) => cost(a) - cost(b)).slice(0, MAX_FRONTIER);
  }
  return best ?? start;
}
