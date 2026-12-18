/** The slip rule: a sample far from the others, after normalisation, is held back for the person to judge. */
import { type FitSample, type Normalised, normaliseSample } from "../fit.ts";
import type { HandMetrics } from "../form.ts";

export type SlipVerdict =
  | { readonly slip: false; readonly distance: number | null }
  | { readonly slip: true; readonly reason: "strokes"; readonly expected: number; readonly got: number }
  | { readonly slip: true; readonly reason: "far"; readonly distance: number; readonly threshold: number };

export interface SlipRule {
  /** Median distance in em above which a sample is held back. */
  readonly threshold: number;
  /** The rule judges only when there are at least this many samples to compare with. */
  readonly minOthers: number;
  readonly points: number;
}

/** Mean distance in em between matching points of two normalised samples; Infinity when the strokes differ. */
export function sampleDistance(a: Normalised, b: Normalised): number {
  if (a.paths.length !== b.paths.length) return Infinity;
  let sum = 0;
  let n = 0;
  a.paths.forEach((path, i) => {
    const other = b.paths[i]!;
    path.forEach((q, j) => {
      const r = other[j];
      if (!r) return;
      sum += Math.hypot(q.x - r.x, q.y - r.y);
      n += 1;
    });
  });
  return n === 0 ? 0 : sum / n;
}

function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Judges one new sample against the samples already kept. */
export function judgeSample(options: {
  sample: FitSample;
  others: readonly FitSample[];
  rule: SlipRule;
  metrics: HandMetrics;
}): SlipVerdict {
  const { sample, others, rule, metrics } = options;
  if (others.length < rule.minOthers) return { slip: false, distance: null };
  const counts = new Map<number, number>();
  for (const o of others) counts.set(o.strokes.length, (counts.get(o.strokes.length) ?? 0) + 1);
  const expected = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  if (sample.strokes.length !== expected) return { slip: true, reason: "strokes", expected, got: sample.strokes.length };
  const opts = { points: rule.points, metrics };
  const mine = normaliseSample(sample, opts);
  const distances = others.filter((o) => o.strokes.length === expected).map((o) => sampleDistance(mine, normaliseSample(o, opts)));
  const distance = median(distances);
  return distance > rule.threshold
    ? { slip: true, reason: "far", distance, threshold: rule.threshold }
    : { slip: false, distance };
}
