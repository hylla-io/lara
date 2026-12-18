/** One call from a stroke to drawable paths. */
import { bounds, type Bounds, dedupe, resample, simplify, smooth } from "./geometry.ts";
import { centerlinePath, outlinePath } from "./outline.ts";
import type { Stroke } from "./stroke.ts";
import { type DevicePressure, strokeWidths, type WidthProfile } from "./width.ts";

export interface StrokePathOptions {
  /** Defaults to the stroke tool's profile in `defaultProfiles`. */
  readonly profile?: WidthProfile;
  /** The input device's pressure curve; defaults to `defaultDevicePressure`. */
  readonly pressure?: DevicePressure;
  /**
   * Ramer-Douglas-Peucker tolerance applied first, to drop pen jitter. Default 0, keeping all:
   * simplifying looks only at position, so it also drops pressure changes along straight parts.
   */
  readonly simplifyTolerance?: number;
  /** Catmull-Rom points per captured gap. Default 4. */
  readonly smoothSegments?: number;
  /** Distance between outline samples. Default: a quarter of baseWidth, at least 0.5. */
  readonly spacing?: number;
  /** Decimal places in the path text. Default 2. */
  readonly precision?: number;
}

export interface StrokePath {
  /** Closed outline, for a fill with the nonzero rule. */
  readonly d: string;
  /** Open centre line, for a cheap preview drawn with a stroke of baseWidth. */
  readonly centerline: string;
  /** Mean opacity of the ink; the outline is one fill, so it has one opacity. */
  readonly opacity: number;
  readonly bounds: Bounds | undefined;
}

/** Simplify, smooth, resample, size and outline a stroke. Deterministic for the stroke's seed. */
export function strokePath(stroke: Stroke, options: StrokePathOptions = {}): StrokePath {
  const tolerance = options.simplifyTolerance ?? 0;
  const spacing = options.spacing ?? Math.max(0.5, stroke.meta.baseWidth / 4);
  const precision = options.precision ?? 2;
  const cleaned = dedupe(stroke.samples);
  const simple = tolerance > 0 ? simplify(cleaned, { tolerance }) : cleaned;
  const smoothed = smooth(simple, { segments: options.smoothSegments ?? 4 });
  const samples = resample(smoothed, { spacing });
  const { halfWidths, alphas } = strokeWidths(
    { meta: stroke.meta, samples },
    { ...(options.profile ? { profile: options.profile } : {}), ...(options.pressure ? { pressure: options.pressure } : {}) },
  );
  const opacity = alphas.length === 0 ? 1 : alphas.reduce((a, b) => a + b, 0) / alphas.length;
  const outline = outlinePath({ points: samples, halfWidths, precision });
  let box = bounds(samples);
  if (box) {
    const pad = Math.max(...halfWidths);
    box = { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad };
  }
  return { d: outline, centerline: centerlinePath(simple, { precision }), opacity, bounds: box };
}
