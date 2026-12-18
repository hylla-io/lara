/**
 * Learning a glyph from real writing: normalise samples, resample them to matching points,
 * average them into an ideal path, and keep the spread, which becomes the letter's own variation
 * (multipliers over the hand's jitter) and its shape modes.
 */
import {
  DEFAULT_METRICS,
  DEFAULT_PRESSURE,
  DEFAULT_SETTINGS,
  type Glyph,
  type GlyphPath,
  type GlyphPoint,
  type GlyphVariation,
  HandError,
  type HandMetrics,
  type JitterAmounts,
} from "./form.ts";
import type { Stroke } from "./linje.ts";
import { multiplierOf } from "./migrate.ts";
import { shapeModes } from "./shape-space.ts";

/** One writing of one character: its strokes in pen order, in any units. */
export interface FitSample {
  readonly strokes: readonly Stroke[];
  /** The baseline the person wrote on, in the sample's units; with `xHeight` it fixes size and place. */
  readonly baseline?: number;
  /** Height of the guide's x-height above the baseline, in the sample's units. */
  readonly xHeight?: number;
}

export interface NormaliseOptions {
  /** Points per path after resampling. Default 32. */
  readonly points?: number;
  /** When a sample has no guide lines, its ink is fitted between these, in em. Default cap height to baseline. */
  readonly box?: { readonly top: number; readonly bottom: number };
  /** Space left and right of the ink, in em. Default 0.06. */
  readonly sideBearing?: number;
  readonly metrics?: HandMetrics;
  /** The hand's jitter, which a letter's measured variation is a multiple of. Default: the default settings'. */
  readonly base?: JitterAmounts;
}

export interface Normalised {
  readonly paths: { x: number; y: number; p: number }[][];
  /** The lean measured before it was removed, in degrees, forward positive. */
  readonly slant: number;
  readonly width: number;
  /** Highest and lowest ink, in em, y down. */
  readonly top: number;
  readonly bottom: number;
  /** Whether guide lines fixed size and place, so top and bottom say something about the writing. */
  readonly guided: boolean;
}

type Pt = { x: number; y: number; p: number };

/** n points spaced evenly along the path by distance; a dot gives n copies. */
export function resampleCount(points: readonly Pt[], n: number): Pt[] {
  if (points.length === 0) return [];
  if (points.length === 1) return Array.from({ length: n }, () => ({ ...points[0]! }));
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    lengths.push(lengths[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  }
  const total = lengths[lengths.length - 1]!;
  const out: Pt[] = [];
  let j = 1;
  for (let k = 0; k < n; k++) {
    const target = n === 1 ? 0 : (total * k) / (n - 1);
    while (j < points.length - 1 && lengths[j]! < target) j++;
    const a = points[Math.max(0, j - 1)]!;
    const b = points[Math.min(points.length - 1, j)]!;
    const span = lengths[j]! - lengths[Math.max(0, j - 1)]!;
    const u = span > 0 ? Math.min(1, Math.max(0, (target - lengths[j - 1]!) / span)) : 0;
    out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, p: a.p + (b.p - a.p) * u });
  }
  return out;
}

/** Lean as dx/dy over the near-upright segments, weighted by their height. */
function slope(paths: readonly (readonly Pt[])[]): number {
  let num = 0;
  let den = 0;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const dx = path[i]!.x - path[i - 1]!.x;
      const dy = path[i]!.y - path[i - 1]!.y;
      if (Math.abs(dy) > 2 * Math.abs(dx) && dy !== 0) {
        num += dx * Math.sign(dy);
        den += Math.abs(dy);
      }
    }
  }
  return den === 0 ? 0 : num / den;
}

/** Puts one sample in em: on the baseline, at hand size, upright, its ink starting at the side bearing. */
export function normaliseSample(sample: FitSample, options: NormaliseOptions = {}): Normalised {
  const metrics = options.metrics ?? DEFAULT_METRICS;
  const n = options.points ?? 32;
  const bearing = options.sideBearing ?? 0.06;
  if (sample.strokes.length === 0) throw new HandError({ path: "sample.strokes", problem: "needs at least one stroke" });
  const raw = sample.strokes.map((s) => s.samples.map((q) => ({ x: q.x, y: q.y, p: q.pressure })));
  const all = raw.flat();
  if (all.length === 0) throw new HandError({ path: "sample.strokes", problem: "holds no points" });
  let scale: number;
  let shiftY: number;
  const guided = sample.baseline !== undefined && sample.xHeight !== undefined && sample.xHeight > 0;
  if (guided) {
    scale = metrics.xHeight / sample.xHeight!;
    shiftY = -sample.baseline! * scale;
  } else {
    const box = options.box ?? { top: -metrics.capHeight, bottom: 0 };
    const minY = Math.min(...all.map((q) => q.y));
    const maxY = Math.max(...all.map((q) => q.y));
    const minX = Math.min(...all.map((q) => q.x));
    const maxX = Math.max(...all.map((q) => q.x));
    const span = maxY - minY || maxX - minX || 1;
    scale = (box.bottom - box.top) / span;
    shiftY = box.top - minY * scale;
  }
  const scaled = raw.map((path) => path.map((q) => ({ x: q.x * scale, y: q.y * scale + shiftY, p: q.p })));
  const m = slope(scaled);
  const upright = scaled.map((path) => path.map((q) => ({ ...q, x: q.x - m * q.y })));
  const minX = Math.min(...upright.flat().map((q) => q.x));
  const maxX = Math.max(...upright.flat().map((q) => q.x));
  const placed = upright.map((path) => resampleCount(path.map((q) => ({ ...q, x: q.x - minX + bearing })), n));
  const ys = upright.flat().map((q) => q.y);
  return {
    paths: placed,
    slant: (Math.atan(-m) * 180) / Math.PI,
    width: maxX - minX + 2 * bearing,
    top: Math.min(...ys),
    bottom: Math.max(...ys),
    guided,
  };
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length;
}

function sd(values: readonly number[]): number {
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
}

/** Start, end and middle variation from the spread along each path, as multipliers over `base`. */
function variationFromSpread(paths: readonly GlyphPath[], base: JitterAmounts): GlyphVariation {
  const starts: number[] = [];
  const ends: number[] = [];
  const middle: number[] = [];
  for (const path of paths) {
    const edge = Math.max(1, Math.round(path.length * 0.15));
    path.forEach((q, i) => {
      const s = q.s ?? 0;
      if (i < edge) starts.push(s);
      else if (i >= path.length - edge) ends.push(s);
      else middle.push(s);
    });
  }
  return {
    starts: multiplierOf(mean(starts), base.starts),
    ends: multiplierOf(mean(ends), base.ends),
    curvature: multiplierOf(mean(middle), base.curvature),
  };
}

/**
 * Width, slant, size and baseline variation from how the samples differ as wholes. Size and
 * baseline say something only when every sample was written on guide lines.
 */
function variationFromSamples(kept: readonly Normalised[], base: JitterAmounts): GlyphVariation {
  const widths = kept.map((k) => k.width);
  const out: Partial<Record<keyof GlyphVariation, number>> = {
    width: multiplierOf(sd(widths) / Math.max(1e-9, mean(widths)), base.width),
    slant: multiplierOf(sd(kept.map((k) => k.slant)), base.slant),
  };
  if (kept.every((k) => k.guided)) {
    const heights = kept.map((k) => k.bottom - k.top);
    out.size = multiplierOf(sd(heights) / Math.max(1e-9, mean(heights)), base.size);
    out.baseline = multiplierOf(sd(kept.map((k) => k.bottom)), base.baseline);
  }
  return out;
}

function withJoins(paths: readonly GlyphPath[], advance: number, joinable: boolean): Glyph {
  const first = paths[0]?.[0];
  const lastPath = paths[paths.length - 1];
  const last = lastPath?.[lastPath.length - 1];
  return {
    paths,
    advance,
    ...(joinable && first && last ? { entry: { x: first.x, y: first.y }, exit: { x: last.x, y: last.y } } : {}),
  };
}

export interface FitResult {
  readonly glyph: Glyph;
  /** Samples averaged: those with the most common number of strokes. */
  readonly used: number;
  readonly dropped: number;
  /** Mean lean of the samples, in degrees; a good start for the hand's slant. */
  readonly slant: number;
}

/** An ideal glyph from several writings of one character, with the spread at every point. */
export function fitGlyph(options: NormaliseOptions & { samples: readonly FitSample[]; joinable?: boolean }): FitResult {
  if (options.samples.length === 0) throw new HandError({ path: "samples", problem: "needs at least one sample" });
  const counts = new Map<number, number>();
  for (const s of options.samples) counts.set(s.strokes.length, (counts.get(s.strokes.length) ?? 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];
  const kept = options.samples.filter((s) => s.strokes.length === best).map((s) => normaliseSample(s, options));
  const paths: GlyphPath[] = kept[0]!.paths.map((path, i) =>
    path.map((_, j): GlyphPoint => {
      const pts = kept.map((k) => k.paths[i]![j]!);
      const x = mean(pts.map((q) => q.x));
      const y = mean(pts.map((q) => q.y));
      const s = Math.sqrt(mean(pts.map((q) => (q.x - x) ** 2 + (q.y - y) ** 2)));
      return { x: round(x), y: round(y), p: round(mean(pts.map((q) => q.p))), s: round(s) };
    }),
  );
  const advance = mean(kept.map((k) => k.width));
  const base = options.base ?? DEFAULT_SETTINGS.jitter;
  const glyph = withJoins(paths, round(advance), options.joinable ?? true);
  const modes = shapeModes(kept.map((k) => k.paths));
  const variation = kept.length >= 2 ? { ...variationFromSpread(paths, base), ...variationFromSamples(kept, base) } : undefined;
  return {
    glyph: { ...glyph, ...(variation ? { variation } : {}), ...(modes.length > 0 ? { modes } : {}) },
    used: kept.length,
    dropped: options.samples.length - kept.length,
    slant: mean(kept.map((k) => k.slant)),
  };
}

function round(v: number): number {
  return Math.round(v * 1e4) / 1e4;
}

/**
 * Moves a glyph a share `weight` (0..1) of the way toward a new sample or glyph. The spread
 * at each point is updated with the distance between them, so a sample far from the ideal
 * widens the jitter there. Paths are resampled to matching points; corner marks are dropped.
 */
export function blendGlyph(
  options: NormaliseOptions & { glyph: Glyph; toward: FitSample | Glyph; weight: number; joinable?: boolean },
): Glyph {
  const { glyph, toward } = options;
  const w = options.weight;
  if (!(w >= 0 && w <= 1)) throw new HandError({ path: "weight", problem: "must be between 0 and 1" });
  const n = options.points ?? 32;
  const other: { paths: Pt[][]; advance: number } =
    "paths" in toward
      ? { paths: toward.paths.map((p) => p.map((q) => ({ x: q.x, y: q.y, p: q.p ?? DEFAULT_PRESSURE }))), advance: toward.advance }
      : (() => {
          const norm = normaliseSample(toward, options);
          return { paths: norm.paths, advance: norm.width };
        })();
  if (other.paths.length !== glyph.paths.length) {
    throw new HandError({
      path: "toward",
      problem: `has ${other.paths.length} strokes, the glyph has ${glyph.paths.length}`,
    });
  }
  const paths: GlyphPath[] = glyph.paths.map((path, i) => {
    const count = Math.max(n, path.length);
    const spreadSrc = resampleCount(path.map((q) => ({ x: q.s ?? 0, y: 0, p: 0 })), count);
    const a = resampleCount(path.map((q) => ({ x: q.x, y: q.y, p: q.p ?? DEFAULT_PRESSURE })), count);
    const b = resampleCount(other.paths[i]!, count);
    return a.map((q, j): GlyphPoint => {
      const r = b[j]!;
      const d2 = (r.x - q.x) ** 2 + (r.y - q.y) ** 2;
      const s0 = path.length > 1 ? spreadSrc[j]!.x : (path[0]?.s ?? 0);
      return {
        x: round(q.x + (r.x - q.x) * w),
        y: round(q.y + (r.y - q.y) * w),
        p: round(q.p + (r.p - q.p) * w),
        s: round(Math.sqrt((1 - w) * s0 ** 2 + w * d2)),
      };
    });
  });
  const advance = round(glyph.advance + (other.advance - glyph.advance) * w);
  const joinable = options.joinable ?? (glyph.entry !== undefined && glyph.exit !== undefined);
  const variation = { ...glyph.variation, ...variationFromSpread(paths, options.base ?? DEFAULT_SETTINGS.jitter) };
  // Modes still fit when every path kept its point count.
  const modes = glyph.modes?.every((m) => m.paths.every((p, i) => p.length === paths[i]?.length)) ? glyph.modes : undefined;
  return {
    ...withJoins(paths, advance, joinable),
    variation,
    ...(modes && modes.length > 0 ? { modes } : {}),
    ...(glyph.stretchy ? { stretchy: true as const } : {}),
  };
}
