/**
 * Corner finding by ShortStraw (A. Wolin, B. Eoff, T. Hammond, "ShortStraw: a simple and effective
 * corner finder for polylines", SBIM 2008): on points spaced evenly, the "straw" from i-w to i+w is
 * short where the path turns, so corners are the local minima of the straw below a share of the
 * median. Each corner also carries how sharply the path turns there, so a gentle bend of a round
 * shape is not taken for the corner of a polygon.
 */
import { distance, type Point } from "../geometry.ts";

export interface Corner {
  /** Index into the evenly spaced points. */
  readonly index: number;
  /** Radians, 0..PI: how far the direction turns across the corner. */
  readonly turn: number;
}

const WINDOW = 3;
/** A corner turns at least this many times as hard as the path just before and after it. */
const FLANK_RATIO = 3;

function turnAt(points: readonly Point[], at: number, w: number): number {
  const i = Math.max(0, Math.min(points.length - 1, at));
  const a = points[Math.max(0, i - w)]!;
  const b = points[i]!;
  const c = points[Math.min(points.length - 1, i + w)]!;
  const d1 = Math.atan2(b.y - a.y, b.x - a.x);
  const d2 = Math.atan2(c.y - b.y, c.x - b.x);
  let d = Math.abs(d2 - d1);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

/**
 * Corners of a path whose points are evenly spaced, ends excluded. `minTurn` drops corners that
 * turn less than it, in radians.
 */
export function findCorners(points: readonly Point[], options: { minTurn: number }): Corner[] {
  const n = points.length;
  if (n < 2 * WINDOW + 1) return [];
  const straws: number[] = [];
  for (let i = WINDOW; i < n - WINDOW; i++) straws.push(distance(points[i - WINDOW]!, points[i + WINDOW]!));
  const sorted = [...straws].sort((a, b) => a - b);
  const threshold = sorted[Math.floor(sorted.length / 2)]! * 0.95;
  const found: Corner[] = [];
  let i = 0;
  while (i < straws.length) {
    if (straws[i]! < threshold) {
      // The run below the threshold is one corner, at its shortest straw.
      let best = i;
      while (i < straws.length && straws[i]! < threshold) {
        if (straws[i]! < straws[best]!) best = i;
        i++;
      }
      const index = best + WINDOW;
      // The shortest straw can sit a point off the true corner; take the sharpest of its neighbours.
      const turn = Math.max(turnAt(points, index - 1, WINDOW), turnAt(points, index, WINDOW), turnAt(points, index + 1, WINDOW));
      // A corner has straight flanks; the end of a flat ellipse turns as hard but bends on either side too.
      const flank = Math.max(turnAt(points, index - WINDOW - 1, WINDOW), turnAt(points, index + WINDOW + 1, WINDOW));
      if (turn >= options.minTurn && turn >= FLANK_RATIO * flank) found.push({ index, turn });
    } else {
      i++;
    }
  }
  return found;
}
