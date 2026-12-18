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

/** True when the segment a-b passes through the box (Liang-Barsky clipping). */
export function segmentMeetsRect(a: Vec2, b: Vec2, r: Rect): boolean {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let lo = 0;
  let hi = 1;
  for (const [p, q] of [[-dx, a[0] - r.x0], [dx, r.x1 - a[0]], [-dy, a[1] - r.y0], [dy, r.y1 - a[1]]] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) lo = Math.max(lo, t);
    else hi = Math.min(hi, t);
    if (lo > hi) return false;
  }
  return true;
}

/** A drawn stroke as segments in stage pixels. */
export type Segment = readonly [Vec2, Vec2];

const crosses = (r: Rect, lines: readonly Segment[]): boolean => lines.some(([a, b]) => segmentMeetsRect(a, b, r));

/**
 * A label set on a drawn line is hard to read, so a label that crosses one moves to the nearest spot nearby that
 * crosses none, covers no taken box and stays on the stage: rings of spots around it, nearest first, at most
 * reach pixels away. Null when it crosses nothing, or when no such spot is near; then it stays where it is.
 */
export function offLines(want: Rect, taken: readonly Rect[], lines: readonly Segment[], bounds: Rect, gap = 4, reach = 72): Vec2 | null {
  if (!crosses(want, lines)) return null;
  const inside = (r: Rect): boolean => r.x0 >= bounds.x0 && r.x1 <= bounds.x1 && r.y0 >= bounds.y0 && r.y1 <= bounds.y1;
  for (let d = 6; d <= reach; d += 6) {
    const n = Math.max(8, Math.round(d / 3));
    // Below first, then round the ring both ways, so a tie keeps the label near where it was asked for and under it.
    for (let k = 0; k < n; k += 1) {
      const turn = (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2);
      const a = Math.PI / 2 + (turn * 2 * Math.PI) / n;
      const m: Vec2 = [Math.round(Math.cos(a) * d * 100) / 100, Math.round(Math.sin(a) * d * 100) / 100];
      const r = shiftRect(want, m[0], m[1]);
      if (inside(r) && !crosses(r, lines) && !taken.some((t) => rectsMeet(r, t, gap))) return m;
    }
  }
  return null;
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
