/**
 * Plotted curves and axes, in math coordinates. graph samples a function once into data; drawFraction,
 * pointAlong and the pen helpers read that data at any p, so a curve can be drawn on and travelled along.
 */
import type { LabelStyle, Pen, PathStyle } from "./pen.ts";
import { partialLines, polylineLength } from "./polyline.ts";
import { clamp } from "./time.ts";
import type { Vec2 } from "./vec.ts";

export interface GraphOptions {
  /** The x range to plot, as [from, to]. */
  readonly domain: readonly [number, number];
  /** How many points to sample, ends included; at least 2. Defaults to 200. */
  readonly samples?: number;
  /** Points with y outside this range are left out and break the curve, as near an asymptote. */
  readonly range?: readonly [number, number];
}

/** A sampled curve: one or more unbroken runs of points, and their lengths. */
export interface Curve {
  readonly runs: readonly (readonly Vec2[])[];
  /** Length of the whole curve in math units, gaps not counted. */
  readonly length: number;
}

/** Samples y = fn(x) evenly over the domain; a non-finite or out-of-range value breaks the curve there. */
export function graph(fn: (x: number) => number, options: GraphOptions): Curve {
  const [x0, x1] = options.domain;
  const n = Math.max(2, Math.floor(options.samples ?? 200));
  const [lo, hi] = options.range ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
  const runs: Vec2[][] = [];
  let run: Vec2[] = [];
  for (let i = 0; i < n; i += 1) {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    const y = fn(x);
    if (Number.isFinite(x) && Number.isFinite(y) && y >= lo && y <= hi) run.push([x, y]);
    else {
      if (run.length > 1) runs.push(run);
      run = [];
    }
  }
  if (run.length > 1) runs.push(run);
  return { runs, length: runs.reduce((s, r) => s + polylineLength(r), 0) };
}

/** The first fraction f of the curve by length, as runs to draw. */
export function drawFraction(curve: Curve, f: number): Vec2[][] {
  return partialLines(curve.runs, f);
}

export interface CurvePoint {
  readonly at: Vec2;
  /** Unit direction of travel there, or [1, 0] on a curve of no length. */
  readonly tangent: Vec2;
}

/** The point a fraction t of the way along the curve by length, and its direction; null for an empty curve. */
export function pointAlong(curve: Curve, t: number): CurvePoint | null {
  const first = curve.runs[0]?.[0];
  if (first === undefined) return null;
  let left = clamp(t) * curve.length;
  let lastA: Vec2 = first;
  let lastB: Vec2 = first;
  for (const run of curve.runs) {
    for (let k = 1; k < run.length; k += 1) {
      const a = run[k - 1] as Vec2;
      const b = run[k] as Vec2;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d === 0) continue;
      lastA = a;
      lastB = b;
      if (left <= d) {
        const u = left / d;
        return { at: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], tangent: [(b[0] - a[0]) / d, (b[1] - a[1]) / d] };
      }
      left -= d;
    }
  }
  const d = Math.hypot(lastB[0] - lastA[0], lastB[1] - lastA[1]);
  return { at: lastB, tangent: d === 0 ? [1, 0] : [(lastB[0] - lastA[0]) / d, (lastB[1] - lastA[1]) / d] };
}

/** Evenly spaced tick values from lo to hi on multiples of step; none for a bad step. */
export function ticks(lo: number, hi: number, step: number): number[] {
  if (!(step > 0) || !Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) return [];
  const out: number[] = [];
  const first = Math.ceil(lo / step - 1e-9);
  const last = Math.floor(hi / step + 1e-9);
  // Never more ticks than an axis can show.
  if (last - first > 1000) return [];
  for (let i = first; i <= last; i += 1) {
    const v = i * step;
    out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  }
  return out;
}

/** A tick value as text: no trailing zeros, a true minus sign. */
export function tickLabel(v: number): string {
  const s = String(Number(v.toPrecision(10)));
  return v < 0 ? "−" + s.slice(1) : s;
}

export interface AxesOptions {
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
  /** Tick spacing in math units on each axis; 0 for none. Defaults to 1. */
  readonly xStep?: number;
  readonly yStep?: number;
  /** Write tick values beside the ticks; the value 0 is left out where the axes cross. Defaults to true. */
  readonly labels?: boolean;
  /** Axis names, at the positive ends. */
  readonly xName?: string;
  readonly yName?: string;
  readonly color?: string;
  readonly opacity?: number;
  /** How much of each axis is drawn, 0..1; ticks and labels appear as the axis passes them. */
  readonly fraction?: number;
  /** Tick length in screen pixels. */
  readonly tickSize?: number;
  readonly labelSize?: number;
  readonly key?: string;
}

/** Axes through the origin (or the nearest edge of the box), with ticks and labels. */
export function axes(pen: Pen, options: AxesOptions): void {
  const key = options.key ?? "axes";
  const color = options.color ?? pen.palette.ink;
  const opacity = options.opacity ?? 1;
  const f = clamp(options.fraction ?? 1);
  const [x0, x1] = options.x;
  const [y0, y1] = options.y;
  const cx = clamp(0, x0, x1);
  const cy = clamp(0, y0, y1);
  const tick = options.tickSize ?? 8;
  const size = options.labelSize ?? 18;
  const labels = options.labels ?? true;
  const o0 = pen.map([0, 0]);
  const o1 = pen.map([1, 0]);
  // Ticks are a fixed number of pixels long, whatever the scale.
  const half = tick / 2 / (Math.hypot(o1[0] - o0[0], o1[1] - o0[1]) || 1);
  pen.line([x0, cy], [x1, cy], { color, opacity, fraction: f, width: 2, key: key + ".x" });
  pen.line([cx, y0], [cx, y1], { color, opacity, fraction: f, width: 2, key: key + ".y" });
  const shown = (v: number, a: number, b: number): number => (b > a && (v - a) / (b - a) <= f + 1e-9 ? opacity : 0);
  for (const v of ticks(x0, x1, options.xStep ?? 1)) {
    const o = shown(v, x0, x1);
    pen.line([v, cy - half], [v, cy + half], { color, opacity: o, width: 2, key: key + ".xt" + v });
    if (labels && v !== cx) pen.label([v, cy], tickLabel(v), [v, cy + 1], { color, opacity: o, size, distance: tick + size * 0.6, key: key + ".xl" + v });
  }
  for (const v of ticks(y0, y1, options.yStep ?? 1)) {
    const o = shown(v, y0, y1);
    pen.line([cx - half, v], [cx + half, v], { color, opacity: o, width: 2, key: key + ".yt" + v });
    if (labels && v !== cy) pen.label([cx, v], tickLabel(v), [cx + 1, v], { color, opacity: o, size, distance: tick + size * 0.8, key: key + ".yl" + v });
  }
  const nameStyle = (k: string): LabelStyle => ({ color, opacity: f >= 1 ? opacity : 0, size: size + 2, distance: size, key: key + k });
  if (options.xName !== undefined) pen.label([x1, cy], options.xName, [x1 - 1, cy], nameStyle(".xn"));
  if (options.yName !== undefined) pen.label([cx, y1], options.yName, [cx, y1 - 1], nameStyle(".yn"));
}

/** Draws the first fraction of a curve; each run keeps its own key, so frames update in place. */
export function plot(pen: Pen, curve: Curve, style: PathStyle & { readonly fraction?: number } = {}): void {
  const parts = drawFraction(curve, style.fraction ?? 1);
  const key = style.key ?? "curve";
  const { fraction: _fraction, ...rest } = style;
  curve.runs.forEach((_, i) => {
    const part = parts[i];
    pen.path(part ?? [], { ...rest, key: key + "." + i });
  });
}

export interface TravellerStyle {
  readonly color?: string;
  readonly radius?: number;
  readonly opacity?: number;
  /** Text beside the point, such as its coordinates; a function gets the point. */
  readonly label?: string | ((at: Vec2) => string);
  readonly labelSize?: number;
  readonly key?: string;
}

/** Marks the point a fraction t along a curve with a dot and an optional label; returns where it is. */
export function markAlong(pen: Pen, curve: Curve, t: number, style: TravellerStyle = {}): CurvePoint | null {
  const key = style.key ?? "traveller";
  const here = pointAlong(curve, t);
  const opacity = here === null ? 0 : style.opacity ?? 1;
  const at: Vec2 = here?.at ?? [0, 0];
  pen.dot(at, { color: style.color ?? pen.palette.accent, radius: style.radius ?? 7, opacity, key: key + ".dot" });
  if (style.label !== undefined) {
    const text = typeof style.label === "string" ? style.label : style.label(at);
    // The label sits off the curve's line, along its normal, so it does not cover the curve.
    const n = here === null ? ([0, -1] as const) : ([here.tangent[1], -here.tangent[0]] as const);
    pen.label(at, text, [at[0] + n[0], at[1] + n[1]], { color: style.color ?? pen.palette.ink, opacity, size: style.labelSize ?? 18, key: key + ".label" });
  }
  return here;
}
