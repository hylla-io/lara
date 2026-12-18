/** The clean stroke: a normal linje stroke drawn along a shape, with the pen's own feel kept. */
import { distance, lerpSample, type Point } from "../geometry.ts";
import { MAX_WRITTEN_SAMPLES, type Sample, type Stroke, validateStroke } from "../stroke.ts";
import { shapePoints } from "./sample.ts";
import type { Shape } from "./types.ts";

export interface CleanOptions {
  /** The clean stroke's own id; it must differ from the original's, which the clean stroke names. */
  readonly id: string;
  /** Distance between the clean samples. Default: a third of baseWidth, at least 0.5. */
  readonly spacing?: number;
  /**
   * How many of the original's samples were the drawing; the rest were the hold. The clean
   * stroke takes its pressure, tilt and timing from these. Default: all of them.
   */
  readonly drawn?: number;
}

/** Pressure is read in this many even steps along the stroke, then blurred, so the clean ink swells gently. */
const PRESSURE_STEPS = 24;
const BLUR = 3;

function cumulative(points: readonly Point[]): number[] {
  const out = [0];
  for (let i = 1; i < points.length; i++) out.push(out[i - 1]! + distance(points[i - 1]!, points[i]!));
  return out;
}

/** The sample a fraction f of the way along the samples' path. */
function sampleAt(samples: readonly Sample[], along: readonly number[], f: number): Sample {
  const total = along[along.length - 1]!;
  if (samples.length === 1 || total === 0) return samples[Math.min(samples.length - 1, Math.round(f * (samples.length - 1)))]!;
  const target = f * total;
  let lo = 0;
  let hi = along.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (along[mid]! <= target) lo = mid;
    else hi = mid;
  }
  const span = along[hi]! - along[lo]!;
  return lerpSample(samples[lo]!, samples[hi]!, span === 0 ? 0 : (target - along[lo]!) / span);
}

function smoothPressure(samples: readonly Sample[], along: readonly number[]): number[] {
  const raw = Array.from({ length: PRESSURE_STEPS }, (_, i) => sampleAt(samples, along, i / (PRESSURE_STEPS - 1)).pressure);
  return raw.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - BLUR); k <= Math.min(raw.length - 1, i + BLUR); k++) {
      sum += raw[k]!;
      n++;
    }
    return sum / n;
  });
}

/**
 * The stroke redrawn along `shape`: the same tool, colour and seed under a new id, samples spaced
 * evenly along the shape, time spread over the time the pen took, a smoothed pressure, and the
 * pen's tilt from the matching place on the original. It carries the shape as data and the ink as
 * written (the original's id and samples), so `restoreOriginal` gives the writing back. Cleaning
 * a clean stroke again keeps the first writing. Throws StrokeFormatError when the id is the
 * original's or the writing is longer than MAX_WRITTEN_SAMPLES: then it could not be restored.
 */
export function cleanStroke(original: Stroke, shape: Shape, options: CleanOptions): Stroke {
  const drawn = original.samples.slice(0, Math.max(1, options.drawn ?? original.samples.length));
  const spacing = options.spacing ?? Math.max(0.5, original.meta.baseWidth / 3);
  const points = shapePoints(shape, { spacing });
  const along = cumulative(drawn);
  const pressures = smoothPressure(drawn, along);
  const outAlong = cumulative(points);
  const total = outAlong[outAlong.length - 1]! || 1;
  const t0 = drawn[0]!.t;
  const duration = drawn[drawn.length - 1]!.t - t0;
  const samples: Sample[] = points.map((p, i) => {
    const f = outAlong[i]! / total;
    const from = sampleAt(drawn, along, f);
    const at = f * (PRESSURE_STEPS - 1);
    const k = Math.min(PRESSURE_STEPS - 2, Math.floor(at));
    const pressure = pressures[k]! + (pressures[k + 1]! - pressures[k]!) * (at - k);
    return { ...from, x: p.x, y: p.y, t: t0 + duration * f, pressure: Math.max(0, Math.min(1, pressure)) };
  });
  const written = original.written ?? { id: original.meta.id, samples: original.samples };
  const clean: Stroke = Object.freeze({ meta: { ...original.meta, id: options.id }, samples: Object.freeze(samples), shape, written });
  validateStroke(clean);
  return clean;
}

/** True when `stroke` is short enough for its writing to be kept beside a clean stroke. */
export function canKeepWriting(stroke: Stroke): boolean {
  return (stroke.written?.samples.length ?? stroke.samples.length) <= MAX_WRITTEN_SAMPLES;
}
