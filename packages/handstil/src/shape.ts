/** Glyph paths to dense, smooth point runs, and the plain transforms writing needs. */
import { DEFAULT_PRESSURE, type GlyphPath } from "./form.ts";
import { type Sample, smooth } from "./linje.ts";

/** A point while writing: em or output units, pressure, and the glyph it belongs to (-1 for a join). */
export interface PenPoint {
  readonly x: number;
  readonly y: number;
  readonly p: number;
  readonly g: number;
}

function toSample(x: number, y: number, p: number): Sample {
  return { x, y, t: 0, pressure: p };
}

/**
 * Catmull-Rom through the glyph's points, run by run between corners, so a corner stays sharp.
 * Sparse hand-made paths get more in-between points than dense fitted ones.
 */
export function densify(path: GlyphPath, glyph: number): PenPoint[] {
  const segments = path.length >= 16 ? 2 : 6;
  const runs: Sample[][] = [[]];
  path.forEach((q, i) => {
    const s = toSample(q.x, q.y, q.p ?? DEFAULT_PRESSURE);
    runs[runs.length - 1]!.push(s);
    if (q.c && i > 0 && i < path.length - 1) runs.push([s]);
  });
  const out: PenPoint[] = [];
  for (const run of runs) {
    const dense = smooth(run, { segments });
    for (const s of dense) {
      const prev = out[out.length - 1];
      if (prev && prev.x === s.x && prev.y === s.y) continue;
      out.push({ x: s.x, y: s.y, p: s.pressure, g: glyph });
    }
  }
  if (out.length === 0 && path[0]) out.push({ x: path[0].x, y: path[0].y, p: path[0].p ?? DEFAULT_PRESSURE, g: glyph });
  return out;
}

/** Cubic Hermite from the end of one run to the start of the next, along their own directions. */
export function joinCurve(a: readonly PenPoint[], b: readonly PenPoint[]): PenPoint[] {
  const p0 = a[a.length - 1]!;
  const p1 = b[0]!;
  const before = a[Math.max(0, a.length - 2)]!;
  const after = b[Math.min(b.length - 1, 1)]!;
  const span = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const dir = (from: PenPoint, to: PenPoint): [number, number] => {
    const len = Math.hypot(to.x - from.x, to.y - from.y);
    return len === 0 ? [0, 0] : [(to.x - from.x) / len, (to.y - from.y) / len];
  };
  const [ax, ay] = dir(before, p0);
  const [bx, by] = dir(p1, after);
  const out: PenPoint[] = [];
  const steps = 8;
  for (let k = 1; k < steps; k++) {
    const u = k / steps;
    const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
    const h10 = u ** 3 - 2 * u ** 2 + u;
    const h01 = -2 * u ** 3 + 3 * u ** 2;
    const h11 = u ** 3 - u ** 2;
    out.push({
      x: h00 * p0.x + h10 * ax * span + h01 * p1.x + h11 * bx * span,
      y: h00 * p0.y + h10 * ay * span + h01 * p1.y + h11 * by * span,
      p: p0.p + (p1.p - p0.p) * u,
      g: -1,
    });
  }
  return out;
}

/** Cumulative distance along the run, starting at 0. */
export function arcLengths(run: readonly PenPoint[]): number[] {
  const out = [0];
  for (let i = 1; i < run.length; i++) {
    out.push(out[i - 1]! + Math.hypot(run[i]!.x - run[i - 1]!.x, run[i]!.y - run[i - 1]!.y));
  }
  return out;
}
