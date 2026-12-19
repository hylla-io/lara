/**
 * How much of a stroke is kept. The pen reports about 230 samples a second with pressure, two
 * tilts and twist; most of that cannot be seen in the drawn ink. Thinning keeps what changes the
 * drawing by more than a tolerance tied to the stroke's width, and rounds the rest to a grid.
 * Data in, data out: the result is an ordinary linje Stroke.
 */
import { distance, type Sample, smooth, type Stroke, type Tool } from "linje";
import { clamp, toSegment } from "./geom.ts";

/** A small width model, close to linje's pen and pencil, used only to judge what is visible. */
export interface WidthModel {
  /** Width scale at no pressure and at full pressure, times half the base width. */
  readonly min: number;
  readonly max: number;
  /** Extra width when the pencil lies flat; 0 means the tool does not read tilt. */
  readonly tiltWidening: number;
}

export const WIDTH_MODELS: Readonly<Record<Tool, WidthModel>> = {
  pen: { min: 0.3, max: 1.7, tiltWidening: 0 },
  pencil: { min: 0.45, max: 1.3, tiltWidening: 3.5 },
  marker: { min: 0.9, max: 1.1, tiltWidening: 0 },
  eraser: { min: 1, max: 1, tiltWidening: 0 },
};

export interface ThinSettings {
  readonly name: string;
  /** Ramer-Douglas-Peucker tolerance on position, times the stroke's base width; 0 keeps every sample. */
  readonly position: number;
  /** The floor of that tolerance in canvas units, so a hairline is not kept sample by sample. */
  readonly positionFloor: number;
  /** The largest change of half-width, times the base width, that may be smoothed away. */
  readonly width: number;
  /** Coordinates are rounded to this grid, in canvas units. */
  readonly grid: number;
  /** Times are rounded to this many milliseconds. */
  readonly timeStep: number;
  /** Pressure is rounded to 1/levels. */
  readonly pressureLevels: number;
  /** "auto" keeps tilt only for a tool that draws with it (the pencil). */
  readonly tilt: "auto" | "keep" | "drop";
  /** No linje tool reads twist yet. */
  readonly twist: "keep" | "drop";
  /** Steps for the kept angle channels. */
  readonly tiltStep: number;
  readonly angleStep: number;
  readonly twistStep: number;
}

/** Three named levels. "full" is what the pen gave, at the JSON form's own precision. */
export const THIN_LEVELS = {
  full: {
    name: "full",
    position: 0,
    positionFloor: 0,
    width: 0,
    grid: 0.01,
    timeStep: 0.1,
    pressureLevels: 1000,
    tilt: "keep",
    twist: "keep",
    tiltStep: 0.1,
    angleStep: 0.0001,
    twistStep: 0.1,
  },
  default: {
    name: "default",
    position: 0.06,
    positionFloor: 0.05,
    width: 0.04,
    grid: 0.1,
    timeStep: 1,
    pressureLevels: 100,
    tilt: "auto",
    twist: "drop",
    tiltStep: 1,
    angleStep: 0.01,
    twistStep: 1,
  },
  least: {
    name: "least",
    position: 0.15,
    positionFloor: 0.1,
    width: 0.1,
    grid: 0.25,
    timeStep: 4,
    pressureLevels: 20,
    tilt: "auto",
    twist: "drop",
    tiltStep: 2,
    angleStep: 0.03,
    twistStep: 5,
  },
} as const satisfies Record<string, ThinSettings>;

export type ThinLevel = keyof typeof THIN_LEVELS;

/** Rounds to the step, staying inside [min, max] even when a range end is off the grid. */
export function quantize(value: number, step: number, min = -Infinity, max = Infinity): number {
  let q = Math.round(value / step);
  if (q * step > max) q = Math.floor(max / step);
  if (q * step < min) q = Math.ceil(min / step);
  // Multiplying by a step such as 0.1 leaves float dust; dividing by its inverse rounds cleanly.
  const inv = 1 / step;
  const v = Number.isInteger(inv) ? q / inv : q * step;
  return v + 0;
}

/** The pen's altitude in radians, from its angle or its tilt; upright when it gives neither. */
export function altitudeOf(s: Sample): number {
  if (s.altitude !== undefined) return s.altitude;
  if (s.tiltX !== undefined && s.tiltY !== undefined) {
    const spread = Math.hypot(Math.tan((Math.abs(s.tiltX) * Math.PI) / 180), Math.tan((Math.abs(s.tiltY) * Math.PI) / 180));
    return spread === 0 ? Math.PI / 2 : Math.atan(1 / spread);
  }
  return Math.PI / 2;
}

/** The half-width the model gives a sample; pressure counts only for a stylus, as in linje. */
export function halfWidthOf(stroke: Stroke, s: Sample, model: WidthModel, useTilt: boolean): number {
  const p = stroke.meta.device === "pencil" ? clamp(s.pressure, 0, 1) : 0.5;
  let scale = model.min + (model.max - model.min) * p;
  if (useTilt && model.tiltWidening > 0) scale *= 1 + model.tiltWidening * clamp((1.05 - altitudeOf(s)) / 0.75, 0, 1);
  return (stroke.meta.baseWidth / 2) * scale;
}

export interface Thinned {
  readonly stroke: Stroke;
  /** For each kept sample, its index in the original. */
  readonly kept: readonly number[];
}

/**
 * Ramer-Douglas-Peucker with a joined error: a sample is kept when dropping it would move the
 * line by more than the position tolerance, or change the width by more than the width
 * tolerance. So pressure is kept only where it shows. Iterative, so a long stroke cannot
 * overflow the stack.
 */
export function keepIndices(points: readonly { x: number; y: number; w: number }[], posTol: number, widthTol: number): number[] {
  const n = points.length;
  if (n <= 2 || (posTol <= 0 && widthTol <= 0)) return points.map((_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const pa = points[a]!;
    const pb = points[b]!;
    let worst = -1;
    let worstErr = 1;
    for (let k = a + 1; k < b; k++) {
      const pk = points[k]!;
      const { distance, t } = toSegment(pk, pa, pb);
      const wErr = Math.abs(pk.w - (pa.w + (pb.w - pa.w) * t));
      const err = Math.max(posTol > 0 ? distance / posTol : distance > 0 ? Infinity : 0, widthTol > 0 ? wErr / widthTol : wErr > 0 ? Infinity : 0);
      if (err > worstErr) {
        worstErr = err;
        worst = k;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** Whether the level keeps the tilt channels for this tool. */
export function keepsTilt(settings: ThinSettings, tool: Tool): boolean {
  if (settings.tilt === "auto") return WIDTH_MODELS[tool].tiltWidening > 0;
  return settings.tilt === "keep";
}

/** The stroke as the level keeps it: fewer samples, rounded channels, unseen channels dropped. */
export function thinStroke(stroke: Stroke, settings: ThinSettings, models: Readonly<Record<Tool, WidthModel>> = WIDTH_MODELS): Thinned {
  const model = models[stroke.meta.tool];
  const tilt = keepsTilt(settings, stroke.meta.tool);
  const base = stroke.meta.baseWidth;
  const posTol = settings.position > 0 ? Math.max(settings.positionFloor, settings.position * base) : 0;
  const widthTol = settings.width * base;
  const pts = stroke.samples.map((s) => ({ x: s.x, y: s.y, w: halfWidthOf(stroke, s, model, tilt) }));
  const keepAll = settings.position === 0 && settings.width === 0;
  const usesPressure = keepAll || (stroke.meta.device === "pencil" && model.max !== model.min);
  const g = settings.grid;
  const at = (i: number): Sample => {
    const s = stroke.samples[i]!;
    const out: { -readonly [K in keyof Sample]: Sample[K] } = {
      x: quantize(s.x, g),
      y: quantize(s.y, g),
      t: quantize(s.t, settings.timeStep, 0),
      // Pressure that draws nothing is stored as one constant, which costs nothing in the compact form.
      pressure: usesPressure ? quantize(s.pressure, 1 / settings.pressureLevels, 0, 1) : 0.5,
    };
    if (tilt && s.tiltX !== undefined && s.tiltY !== undefined) {
      out.tiltX = quantize(s.tiltX, settings.tiltStep, -90, 90);
      out.tiltY = quantize(s.tiltY, settings.tiltStep, -90, 90);
    }
    if (tilt && s.altitude !== undefined && s.azimuth !== undefined) {
      out.altitude = quantize(s.altitude, settings.angleStep, 0, Math.PI / 2);
      out.azimuth = quantize(s.azimuth, settings.angleStep, 0, 2 * Math.PI);
    }
    if (settings.twist === "keep" && s.twist !== undefined) out.twist = quantize(s.twist, settings.twistStep, 0, 360);
    return out;
  };
  let kept = keepIndices(pts, posTol, widthTol);
  // The renderer draws a smooth curve through the samples, so dropping the close neighbours of a
  // corner would round it after a reload. Samples are put back until the drawn line stays put.
  if (!keepAll) kept = keepDrawnLine(stroke.samples, kept, at, posTol + g);
  // Rounding time can tie neighbours but never reverses them; it stays non-decreasing.
  return { stroke: { meta: stroke.meta, samples: kept.map(at) }, kept };
}

/** Catmull-Rom segments between two samples: linje's smooth, for its strokePath and its live outline alike. */
export const DRAWN_SEGMENTS = 4;

/** The index of each sample linje's dedupe keeps: the last of a run at one position. */
function dedupedIndices(samples: readonly { x: number; y: number }[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    const prev = out[out.length - 1];
    if (prev !== undefined && samples[prev]!.x === samples[i]!.x && samples[prev]!.y === samples[i]!.y) out[out.length - 1] = i;
    else out.push(i);
  }
  return out;
}

/**
 * The drawn centre line from point i to point i + 1 of a deduplicated run: the same curve
 * linje's smooth makes there, with the same mirrored ends; a straight line when there are fewer
 * than three points, as smooth gives.
 */
function drawnSpan(run: readonly Sample[], i: number): Sample[] {
  const a = run[i]!;
  const b = run[i + 1]!;
  if (run.length < 3) return [a, b];
  const prev = run[i - 1] ?? { ...a, x: 2 * a.x - b.x, y: 2 * a.y - b.y };
  const next = run[i + 2] ?? { ...b, x: 2 * b.x - a.x, y: 2 * b.y - a.y };
  return smooth([prev, a, b, next], { segments: DRAWN_SEGMENTS }).slice(DRAWN_SEGMENTS, 2 * DRAWN_SEGMENTS + 1);
}

/** The distance from a point to a polyline. */
function toPolyline(p: { x: number; y: number }, line: readonly { x: number; y: number }[]): number {
  if (line.length === 1) return distance(p, line[0]!);
  let best = Infinity;
  for (let k = 0; k + 1 < line.length; k++) best = Math.min(best, toSegment(p, line[k]!, line[k + 1]!).distance);
  return best;
}

/**
 * Puts samples back until the curve drawn through the kept ones stays within `tolerance` of the
 * curve drawn through all of them, both ways, span by span. Each pass adds, inside every span
 * that strays, the sample nearest its worst point; so it ends, at worst keeping every sample.
 */
export function keepDrawnLine(samples: readonly Sample[], kept: readonly number[], at: (i: number) => Sample, tolerance: number): number[] {
  const all = dedupedIndices(samples);
  if (all.length < 3) return [...kept];
  const rank = new Map<number, number>();
  all.forEach((i, k) => rank.set(i, k));
  const full = all.map((i) => samples[i]!);
  // Every span of the full curve, made once.
  const fullSpans = full.slice(0, -1).map((_, k) => drawnSpan(full, k));
  const rankOf = (i: number): number => rank.get(i) ?? lowerRank(all, i);
  let keep = [...kept];
  for (;;) {
    const thin = keep.map(at);
    const runIdx = dedupedIndices(thin);
    const run = runIdx.map((k) => thin[k]!);
    const add: number[] = [];
    for (let u = 0; u + 1 < run.length; u++) {
      const a = rankOf(keep[runIdx[u]!]!);
      const b = rankOf(keep[runIdx[u + 1]!]!);
      if (b - a < 2) continue;
      const drawn = drawnSpan(run, u);
      const truth: Sample[] = [];
      for (let k = a; k < b; k++) truth.push(...(k === a ? fullSpans[k]! : fullSpans[k]!.slice(1)));
      let worst = tolerance;
      let worstAt = -1;
      truth.forEach((p, j) => {
        const d = toPolyline(p, drawn);
        if (d > worst) {
          worst = d;
          worstAt = a + Math.round(j / DRAWN_SEGMENTS);
        }
      });
      for (const p of drawn) {
        const d = toPolyline(p, truth);
        if (d > worst) {
          worst = d;
          // The thinned curve strays here; the full curve's sample nearest the stray point goes back.
          let near = a + 1;
          for (let k = a + 1; k < b; k++) if (distance(full[k]!, p) < distance(full[near]!, p)) near = k;
          worstAt = near;
        }
      }
      if (worstAt >= 0) add.push(all[Math.min(b - 1, Math.max(a + 1, worstAt))]!);
    }
    if (add.length === 0) return keep;
    keep = [...new Set([...keep, ...add])].sort((x, y) => x - y);
  }
}

/** The rank in `all` (sorted) of the first entry at or after i: the sample dedupe kept for i's run. */
function lowerRank(all: readonly number[], i: number): number {
  let lo = 0;
  let hi = all.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid]! < i) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The greatest drawn difference, in canvas units: for every original sample, how far the ink's
 * edge moved, as the distance from the thinned line between the kept samples around it plus
 * the change of half-width there.
 */
export function drawnDifference(original: Stroke, thinned: Thinned, models: Readonly<Record<Tool, WidthModel>> = WIDTH_MODELS): number {
  const model = models[original.meta.tool];
  // Measure against what the renderer will draw: tilt widens the pencil whether or not it was kept.
  const wOrig = (s: Sample): number => halfWidthOf(original, s, model, true);
  const wThin = (s: Sample): number => halfWidthOf(thinned.stroke, s, model, true);
  const ts = thinned.stroke.samples;
  let worst = 0;
  let j = 0;
  for (let k = 0; k < original.samples.length; k++) {
    while (j + 1 < thinned.kept.length && thinned.kept[j + 1]! <= k) j++;
    const o = original.samples[k]!;
    const a = ts[j]!;
    if (thinned.kept[j] === k) {
      // A kept sample is drawn where it was rounded to, at its own width.
      worst = Math.max(worst, Math.hypot(o.x - a.x, o.y - a.y) + Math.abs(wOrig(o) - wThin(a)));
      continue;
    }
    const b = ts[Math.min(j + 1, ts.length - 1)]!;
    const { distance, t } = toSegment(o, a, b);
    const w = wThin(a) + (wThin(b) - wThin(a)) * t;
    worst = Math.max(worst, distance + Math.abs(wOrig(o) - w));
  }
  return worst;
}
