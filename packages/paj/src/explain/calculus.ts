/**
 * Calculus explainers: a graph that draws itself with a moving point and its tangent, a secant sliding to the
 * tangent, Riemann rectangles refining to an area, and epsilon and delta bands around a limit.
 */
import { clamp, steps } from "../time.ts";
import type { Vec2 } from "../vec.ts";
import { checked, fail, ordered, S, type Schema } from "./check.ts";
import { formula, type Formula } from "./expr.ts";
import {
  autoRange, clipLine, drawAxes, niceStep, drawRuns, explainScene, fmt, layoutOf, plane, ring, sampleRuns, says, slopeAt,
  type ExplainOptions, type ExplainRole, type ExplainScene, type Frame, type Plane,
} from "./kit.ts";

type Range = readonly [number, number];

const FN = S.str(160);
const RANGE = S.pair(S.num());

/** A function of x from its tex, checked over a domain. */
function fnOf(tex: string, path: string): { readonly f: Formula; readonly y: (x: number) => number } {
  const f = formula(tex, ["x"], path);
  return { f, y: (x) => f.at({ x }) };
}

/** The y range: the one given, or one that fits the values. */
function rangeOf(given: Range | undefined, y: (x: number) => number, domain: Range, extra: readonly number[] = []): Range {
  if (given !== undefined) {
    ordered(given, "data.range");
    return given;
  }
  return autoRange(y, domain, extra);
}

const inside = (v: number, r: Range): boolean => v >= r[0] && v <= r[1];

/** The formula of the function as a label: y = ... */
const yEquals = (tex: string): string => "y = " + tex;

/** Axes, the curve drawn on and its formula, the first beat of every graph explainer. */
function drawGraph(c: Frame<"curve">, g: Plane, runs: readonly (readonly Vec2[])[], tex: string): void {
  drawAxes(c, { x: g.x, y: g.y, fraction: c.beat(0, 0, 0.4), sy: g.sy });
  drawRuns(c, runs, "curve", c.beat(0, 0.15, 1), g.bx, { color: c.hue("curve") });
  c.screenLabel(yEquals(tex), [c.layout.graph.left + 10, 40], "fn", { align: "start", size: 26, color: c.hue("curve"), opacity: c.beat(0, 0.5, 1) });
}

const stretched = (runs: Vec2[][], g: Plane): Vec2[][] => runs.map((r) => r.map((q): Vec2 => g.to(q[0], q[1])));

// ---- derivative ----

export interface DerivativeData {
  /** The function of x, in LaTeX, as "\\sin(x) + x/2". */
  readonly fn: string;
  readonly domain: Range;
  readonly range?: Range;
  /** Where the point starts and ends; inside the domain. */
  readonly from?: number;
  readonly to?: number;
  /** Trace the derivative as a new curve while the point moves; true by default. */
  readonly derivative?: boolean;
}

export const DERIVATIVE_SCHEMA: Schema = S.obj({ fn: FN, domain: RANGE, range: RANGE, from: S.num(), to: S.num(), derivative: S.bool }, ["range", "from", "to", "derivative"]);
export const DERIVATIVE_PARTS = { curve: "a", point: "highlight", tangent: "highlight", run: "b", rise: "b", derivative: "d" } as const satisfies Record<string, ExplainRole>;

/** A graph that draws itself, a point on it, its tangent and slope, and the slope traced as the derivative. */
export function makeDerivative(data: DerivativeData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<DerivativeData>(DERIVATIVE_SCHEMA, data);
  ordered(d.domain, "data.domain");
  const { f, y } = fnOf(d.fn, "data.fn");
  const w = d.domain[1] - d.domain[0];
  const from = d.from ?? d.domain[0] + w * 0.2;
  const to = d.to ?? d.domain[1] - w * 0.2;
  if (!inside(from, d.domain)) fail("data.from", "must be inside the domain");
  if (!inside(to, d.domain)) fail("data.to", "must be inside the domain");
  const showD = d.derivative ?? true;
  const dy = (x: number): number => slopeAt(y, x, w);
  const extra: number[] = [];
  if (showD) for (let i = 0; i <= 60; i += 1) {
    const v = dy(from + ((to - from) * i) / 60);
    if (Number.isFinite(v)) extra.push(v);
  }
  const yr = rangeOf(d.range, y, d.domain, extra);
  const g = plane(d.domain, yr, layoutOf(options).graph);
  const runs = stretched(sampleRuns(y, d.domain, yr), g);
  const dRuns = stretched(sampleRuns(dy, [Math.min(from, to), Math.max(from, to)], yr, 160), g);
  const reach = 150;
  return explainScene({
    maker: "derivative",
    title: "The derivative is a slope",
    description: "The graph of y = " + says(f.words) + ". A point moves along it from x = " + fmt(from) + " to x = " + fmt(to) + ", carrying its tangent line; the tangent's slope is the derivative" + (showD ? ", traced out as a second curve." : "."),
    slots: [
      { name: "graph", say: "Here is the graph of $y = " + f.tex + "$." },
      { name: "point", say: "Pick one point on the curve." },
      { name: "tangent", say: "The tangent line touches the curve there and points the way the curve is heading." },
      { name: "slope", say: "Its slope, rise over run, is the derivative at that point." },
      { name: "travel", say: showD ? "Slide the point along, and the slope traces out a new function: the derivative." : "Slide the point along, and watch the slope change with it." },
    ],
    parts: DERIVATIVE_PARTS,
    view: g.view,
    draw(c) {
      drawGraph(c, g, runs, d.fn);
      const x = from + (to - from) * c.beat(4, 0.05, 0.95);
      const fx = y(x);
      const m = dy(x);
      const on = Number.isFinite(fx) && inside(fx, yr) && Number.isFinite(m);
      const P = g.to(x, on ? fx : 0);
      const show = on ? 1 : 0;
      const pt = c.beat(1, 0, 0.5) * show;
      c.pen.line(g.to(x, 0), P, { color: c.hue("point"), width: 1.5, dashed: true, opacity: pt * 0.8, key: c.key("drop") });
      // The tangent grows out of the point both ways, a fixed length on screen whatever the slope.
      const dir: Vec2 = [1, m * g.sy];
      const len = Math.hypot(dir[0], dir[1]) || 1;
      const half = reach / c.unit;
      const tan = c.beat(2, 0, 0.6) * show;
      for (const s of [1, -1]) {
        c.pen.line(P, [P[0] + (s * dir[0] * half) / len, P[1] + (s * dir[1] * half) / len], { color: c.hue("tangent"), width: c.pen.theme.lines.highlight, fraction: tan, key: c.key("tangent" + s) });
      }
      // Rise over run: a run of one eighth of the domain and the rise the tangent makes over it.
      const run = w / 8;
      const tri = c.beat(3, 0, 0.5) * show;
      const corner = g.to(x + run, on ? fx : 0);
      const top = g.to(x + run, (on ? fx : 0) + m * run);
      c.pen.line(P, corner, { color: c.hue("run"), width: c.pen.theme.lines.active, opacity: tri, key: c.key("run") });
      c.pen.line(corner, top, { color: c.hue("rise"), width: c.pen.theme.lines.active, opacity: tri, key: c.key("rise") });
      c.label("\\Delta x", [(P[0] + corner[0]) / 2, corner[1]], "runl", { size: 18, offset: [0, m >= 0 ? 16 : -16], color: c.hue("run"), opacity: tri });
      c.label("\\Delta y", [corner[0], (corner[1] + top[1]) / 2], "risel", { size: 18, offset: [26, 0], color: c.hue("rise"), opacity: tri });
      c.screenLabel("\\frac{dy}{dx} = " + fmt(m), [c.layout.graph.left + c.layout.graph.width, 40], "slope", { align: "end", size: 26, color: c.hue("tangent"), opacity: c.beat(3, 0.3, 0.8) * show });
      c.pen.dot(P, { color: c.hue("point"), radius: 7, opacity: pt, key: c.key("point") });
      if (showD) {
        const trace = c.beat(4, 0, 0.1);
        const lo = Math.min(from, x);
        const hi = Math.max(from, x);
        dRuns.forEach((r, i) => c.pen.path(r.filter((q) => q[0] >= lo - 1e-9 && q[0] <= hi + 1e-9), { color: c.hue("derivative"), width: c.pen.theme.lines.active, opacity: trace, key: c.key("dcurve." + i) }));
        const Q = g.to(x, m);
        const qOn = inside(m, yr) ? 1 : 0;
        c.pen.dot(Q, { color: c.hue("derivative"), radius: 6, opacity: trace * qOn, key: c.key("dpoint") });
        c.pen.line(P, Q, { color: c.hue("derivative"), width: 1.5, dashed: true, opacity: trace * qOn * 0.7, key: c.key("dlink") });
        c.screenLabel("y = f'(x)", [c.layout.graph.left + 10, 74], "dname", { align: "start", size: 22, color: c.hue("derivative"), opacity: trace });
      }
    },
  }, options);
}

// ---- limit: a secant becomes the tangent ----

export interface LimitData {
  readonly fn: string;
  readonly domain: Range;
  readonly range?: Range;
  /** The x where the tangent is found. */
  readonly a: number;
  /** The starting gap h; a third of the room to the right by default. */
  readonly h?: number;
}

export const LIMIT_SCHEMA: Schema = S.obj({ fn: FN, domain: RANGE, range: RANGE, a: S.num(), h: S.num() }, ["range", "h"]);
export const LIMIT_PARTS = { curve: "a", point: "highlight", moving: "b", secant: "b", tangent: "highlight", gap: "muted" } as const satisfies Record<string, ExplainRole>;

/** A secant through a and a + h; h shrinks and the secant turns into the tangent. */
export function makeLimit(data: LimitData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<LimitData>(LIMIT_SCHEMA, data);
  ordered(d.domain, "data.domain");
  const { f, y } = fnOf(d.fn, "data.fn");
  if (!inside(d.a, d.domain)) fail("data.a", "must be inside the domain");
  const h0 = d.h ?? (d.domain[1] - d.a) / 2;
  if (!(h0 !== 0 && inside(d.a + h0, d.domain))) fail("data.h", "a + h must be inside the domain, and h not zero");
  const fa = y(d.a);
  if (!Number.isFinite(fa)) fail("data.a", "the function has no value there");
  const w = d.domain[1] - d.domain[0];
  const m = slopeAt(y, d.a, w);
  if (!Number.isFinite(m)) fail("data.a", "the function has no slope there");
  const yr = rangeOf(d.range, y, d.domain);
  const g = plane(d.domain, yr, layoutOf(options).graph);
  const runs = stretched(sampleRuns(y, d.domain, yr), g);
  const A = g.to(d.a, fa);
  return explainScene({
    maker: "limit",
    title: "A secant becomes the tangent",
    description: "The graph of y = " + says(f.words) + ". A secant line through the points at x = " + fmt(d.a) + " and x = " + fmt(d.a) + " + h turns into the tangent as h shrinks to zero; its slope tends to " + fmt(m) + ".",
    slots: [
      { name: "graph", say: "Here is the graph of $y = " + f.tex + "$." },
      { name: "point", say: "Fix the point where x is " + fmt(d.a) + "." },
      { name: "secant", say: "Take a second point a little further along, h to the right, and draw the line through both: a secant." },
      { name: "shrink", say: "Now let h shrink. The second point slides in, and the secant turns." },
      { name: "tangent", say: "As h goes to zero, the secant settles on the tangent, and its slope on the derivative." },
    ],
    parts: LIMIT_PARTS,
    view: g.view,
    draw(c) {
      drawGraph(c, g, runs, d.fn);
      const pt = c.beat(1, 0, 0.5);
      const h = h0 * (1 - 0.97 * c.beat(3, 0, 0.95));
      const fb = y(d.a + h);
      const B = g.to(d.a + h, Number.isFinite(fb) ? fb : fa);
      const sec = c.beat(2, 0.2, 0.8);
      const fade = 1 - 0.75 * c.beat(4, 0, 0.6);
      const s = (fb - fa) / h;
      const line = clipLine(A, [B[0] - A[0], B[1] - A[1]], g.bx, g.by);
      c.pen.line(line?.[0] ?? A, line?.[1] ?? A, { color: c.hue("secant"), width: c.pen.theme.lines.active, opacity: sec * fade, fraction: line === null ? 0 : 1, key: c.key("secant") });
      const tl = clipLine(A, [1, m * g.sy], g.bx, g.by);
      c.pen.line(tl?.[0] ?? A, tl?.[1] ?? A, { color: c.hue("tangent"), width: c.pen.theme.lines.highlight, fraction: tl === null ? 0 : c.beat(4, 0, 0.7), key: c.key("tangent") });
      // The gap h, marked on the x axis under the two points.
      const axisY = clamp(0, g.by[0], g.by[1]);
      const gap = c.beat(2, 0.1, 0.5) * (1 - c.beat(4, 0, 0.4));
      c.pen.line([A[0], axisY], [B[0], axisY], { color: c.hue("gap"), width: c.pen.theme.lines.highlight, opacity: gap, key: c.key("gap") });
      c.label("h", [(A[0] + B[0]) / 2, axisY], "h", { size: 20, offset: [0, -16], color: c.hue("gap"), opacity: gap });
      c.pen.line(B, [B[0], axisY], { color: c.hue("moving"), width: 1.5, dashed: true, opacity: sec * 0.7 * fade, key: c.key("bdrop") });
      c.pen.dot(B, { color: c.hue("moving"), radius: 6, opacity: sec * fade, key: c.key("b") });
      c.pen.dot(A, { color: c.hue("point"), radius: 7, opacity: pt, key: c.key("a") });
      const right = c.layout.graph.left + c.layout.graph.width;
      const quotient = c.beat(2, 0.5, 1) * (1 - c.beat(4, 0, 0.5));
      c.screenLabel("\\frac{f(a+h) - f(a)}{h} = " + fmt(s), [right, 44], "quotient", { align: "end", size: 24, color: c.hue("secant"), opacity: quotient });
      c.screenLabel("\\lim_{h \\to 0} \\frac{f(a+h) - f(a)}{h} = " + fmt(m), [right, 44], "limit", { align: "end", size: 24, color: c.hue("tangent"), opacity: c.beat(4, 0.4, 1) });
    },
  }, options);
}

// ---- integral: Riemann rectangles ----

export interface RiemannData {
  readonly fn: string;
  readonly domain: Range;
  readonly range?: Range;
  /** The interval [a, b] whose area is found; inside the domain. */
  readonly interval: Range;
  /** The numbers of rectangles, in order; [4, 8, 16, 32] by default. */
  readonly counts?: readonly number[];
  /** Where each rectangle meets the curve. */
  readonly rule?: "left" | "mid" | "right";
}

export const RIEMANN_SCHEMA: Schema = S.obj({ fn: FN, domain: RANGE, range: RANGE, interval: RANGE, counts: S.list(S.int(1, 64), 6, 1), rule: S.oneOf("left", "mid", "right") }, ["range", "counts", "rule"]);
export const RIEMANN_PARTS = { curve: "a", rects: "b", area: "c", bounds: "muted", total: "highlight" } as const satisfies Record<string, ExplainRole>;

/** The integral by Simpson's rule on 1000 panels: plenty for a number shown to two places. */
function simpson(f: (x: number) => number, a: number, b: number): number {
  const n = 1000;
  const h = (b - a) / n;
  let s = f(a) + f(b);
  for (let i = 1; i < n; i += 1) s += (i % 2 === 1 ? 4 : 2) * f(a + i * h);
  return (s * h) / 3;
}

/** Rectangles under a curve, more and thinner, until their sum is the area: the integral. */
export function makeRiemann(data: RiemannData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<RiemannData>(RIEMANN_SCHEMA, data);
  ordered(d.domain, "data.domain");
  ordered(d.interval, "data.interval");
  const { f, y } = fnOf(d.fn, "data.fn");
  const [a, b] = d.interval;
  if (!inside(a, d.domain) || !inside(b, d.domain)) fail("data.interval", "must lie inside the domain");
  const counts = d.counts ?? [4, 8, 16, 32];
  const rule = d.rule ?? "mid";
  const at = rule === "left" ? 0 : rule === "mid" ? 0.5 : 1;
  const heights = counts.map((n) => Array.from({ length: n }, (_, i) => y(a + ((b - a) * (i + at)) / n)));
  heights.forEach((hs, k) => {
    if (!hs.every(Number.isFinite)) fail("data.fn", "has no value at a rectangle's sample point for " + counts[k] + " rectangles");
  });
  const sums = heights.map((hs) => hs.reduce((s, v) => s + v, 0) * ((b - a) / hs.length));
  const exact = simpson(y, a, b);
  if (!Number.isFinite(exact)) fail("data.fn", "has no finite area over the interval");
  const yr = rangeOf(d.range, y, d.domain);
  const g = plane(d.domain, yr, layoutOf(options).graph);
  const runs = stretched(sampleRuns(y, d.domain, yr), g);
  const under: Vec2[] = [g.to(a, 0)];
  for (let i = 0; i <= 120; i += 1) {
    const x = a + ((b - a) * i) / 120;
    under.push(g.to(x, clamp(y(x), yr[0], yr[1])));
  }
  under.push(g.to(b, 0));
  const last = counts.length - 1;
  const integral = "\\int_{" + fmt(a) + "}^{" + fmt(b) + "} " + d.fn + " \\, dx \\approx " + fmt(exact);
  const rect = (x0: number, x1: number, h: number): Vec2[] => [g.to(x0, 0), g.to(x1, 0), g.to(x1, h), g.to(x0, h)];
  return explainScene({
    maker: "riemann",
    title: "Rectangles become an area",
    description: "The graph of y = " + says(f.words) + " from x = " + fmt(a) + " to " + fmt(b) + ". Rectangles under it, " + counts.join(", then ") + " of them, add up to " + sums.map((s) => fmt(s)).join(", then ") + "; the area itself, the integral, is about " + fmt(exact) + ".",
    slots: [
      { name: "graph", say: "Here is the graph of $y = " + f.tex + "$." },
      { name: "region", say: "We want the area under it, from " + fmt(a) + " to " + fmt(b) + "." },
      { name: "rectangles", say: "Fill it with " + counts[0] + " rectangles, each as tall as the curve at its " + (rule === "mid" ? "middle" : rule) + ", and add their areas." },
      { name: "refine", say: counts.length > 1 ? "Use more, thinner rectangles, and the sum gets closer to the true area." : "Each rectangle misses a sliver, above or below the curve." },
      { name: "integral", say: "In the limit the sum becomes the integral: the area is about " + fmt(exact) + "." },
    ],
    parts: RIEMANN_PARTS,
    view: g.view,
    draw(c) {
      drawGraph(c, g, runs, d.fn);
      const { fills, lines } = c.pen.theme;
      const bounds = c.beat(1, 0, 0.5);
      for (const [x, k] of [[a, "a"], [b, "b"]] as const) {
        const top = clamp(y(x), yr[0], yr[1]);
        c.pen.line(g.to(x, 0), g.to(x, top), { color: c.hue("bounds"), width: lines.stroke, dashed: true, opacity: bounds, key: c.key("bound" + k) });
        // A bound that is not a tick value gets its own label, under the axis's labels.
        const step = niceStep(d.domain[1] - d.domain[0]);
        const onTick = Math.abs(x / step - Math.round(x / step)) < 1e-9;
        c.label(fmt(x), g.to(x, 0), "boundl" + k, { size: 16, offset: [0, 34], color: c.hue("bounds"), opacity: onTick ? 0 : bounds });
      }
      const area = Math.max(c.beat(1, 0.3, 1) * (1 - c.beat(2, 0, 0.3)) * 0.6, c.beat(4, 0.2, 0.8));
      c.pen.polygon(under, { fill: c.hue("area"), fillOpacity: fills.strong, stroke: c.hue("area"), width: lines.stroke, opacity: area, key: c.key("area") });
      // Which count shows now, and how far it has grown from the one before.
      const grow = c.beat(2, 0, 0.6);
      const windows = last === 0 ? [] : steps(0, 1, last, 0);
      let k = 0;
      let q = grow;
      windows.forEach((win, i) => {
        const v = c.beat(3, win[0], win[1]);
        if (v > 0) {
          k = i + 1;
          q = v;
        }
      });
      const n = counts[k] ?? 1;
      const own = heights[k] ?? [];
      const prev = k === 0 ? null : heights[k - 1] ?? null;
      const rectOpacity = 1 - 0.65 * c.beat(4, 0, 0.5);
      for (let i = 0; i < 64; i += 1) {
        if (i >= n) {
          c.pen.polygon([], { opacity: 0, key: c.key("rect" + i) });
          continue;
        }
        const x0 = a + ((b - a) * i) / n;
        const x1 = a + ((b - a) * (i + 1)) / n;
        const target = own[i] ?? 0;
        // A new rectangle starts at the height of the old one under its middle, then moves to its own.
        const startH = prev === null ? 0 : prev[Math.min(prev.length - 1, Math.floor(((i + 0.5) / n) * prev.length))] ?? 0;
        const h = startH + (target - startH) * q;
        c.pen.polygon(rect(x0, x1, clamp(h, yr[0], yr[1])), { fill: c.hue("rects"), fillOpacity: fills.area, stroke: c.hue("rects"), width: n > 24 ? 1 : lines.stroke, opacity: (k === 0 ? Math.min(1, grow * 3) : 1) * rectOpacity, key: c.key("rect" + i) });
      }
      const right = c.layout.graph.left + c.layout.graph.width;
      const sumShown = c.beat(2, 0.4, 1) * (1 - c.beat(4, 0, 0.4));
      c.screenLabel("n = " + n + ", \\quad \\text{sum} \\approx " + fmt(sums[k] ?? 0), [right, 44], "sum", { align: "end", size: 24, color: c.hue("rects"), opacity: sumShown });
      c.screenLabel(integral, [right, 44], "integral", { align: "end", size: 24, color: c.hue("total"), opacity: c.beat(4, 0.4, 1) });
    },
  }, options);
}

// ---- epsilon and delta ----

export interface EpsilonDeltaData {
  readonly fn: string;
  readonly domain: Range;
  readonly range?: Range;
  readonly a: number;
  /** The limit L; by default the value the function approaches at a. */
  readonly limit?: number;
  /** Band half-widths, largest first; a fifth, a tenth and a twentieth of the range by default. */
  readonly epsilons?: readonly number[];
}

export const EPSILON_DELTA_SCHEMA: Schema = S.obj({ fn: FN, domain: RANGE, range: RANGE, a: S.num(), limit: S.num(), epsilons: S.list(S.num(1e-6), 5, 1) }, ["range", "limit", "epsilons"]);
export const EPSILON_DELTA_PARTS = { curve: "a", target: "highlight", epsilon: "c", delta: "b", inside: "good" } as const satisfies Record<string, ExplainRole>;

/** The largest delta of the form span / 2^k for which every sampled x within delta of a maps within epsilon of L. */
export function deltaFor(y: (x: number) => number, a: number, limit: number, epsilon: number, span: number): number | null {
  for (let k = 0; k < 40; k += 1) {
    const delta = span / 2 ** k;
    let ok = true;
    for (let i = 1; i <= 64 && ok; i += 1) {
      for (const s of [-1, 1]) {
        const v = y(a + (s * delta * i) / 64);
        if (!(Math.abs(v - limit) < epsilon)) ok = false;
      }
    }
    if (ok) return delta;
  }
  return null;
}

/** A band of half-width epsilon around the limit, and the band of x within delta of a that the curve keeps inside it. */
export function makeEpsilonDelta(data: EpsilonDeltaData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<EpsilonDeltaData>(EPSILON_DELTA_SCHEMA, data);
  ordered(d.domain, "data.domain");
  const { f, y } = fnOf(d.fn, "data.fn");
  if (!inside(d.a, d.domain)) fail("data.a", "must be inside the domain");
  const w = d.domain[1] - d.domain[0];
  const near = w * 1e-6;
  const L = d.limit ?? (y(d.a - near) + y(d.a + near)) / 2;
  if (!Number.isFinite(L)) fail("data.limit", "the function has no limit at a that can be found; give one");
  const yr = rangeOf(d.range, y, d.domain, [L]);
  const span = yr[1] - yr[0];
  const eps = d.epsilons ?? [span / 5, span / 10, span / 20];
  const deltas = eps.map((e, i) => {
    const r = deltaFor(y, d.a, L, e, Math.min(d.a - d.domain[0], d.domain[1] - d.a) || w / 4);
    if (r === null) fail("data.epsilons[" + i + "]", "no delta keeps the function within this epsilon of " + fmt(L) + "; is the limit right?");
    return r;
  });
  const g = plane(d.domain, yr, layoutOf(options).graph);
  const runs = stretched(sampleRuns(y, d.domain, yr), g);
  const last = eps.length - 1;
  return explainScene({
    maker: "epsilonDelta",
    title: "Epsilon and delta",
    description: "The graph of y = " + says(f.words) + " near x = " + fmt(d.a) + ", where it tends to " + fmt(L) + ". A horizontal band of half-width epsilon around " + fmt(L) + " and a vertical band of half-width delta around " + fmt(d.a) + " shrink together: " + eps.map((e, i) => "epsilon " + fmt(e, 3) + " needs delta " + fmt(deltas[i] ?? 0, 3)).join(", ") + ".",
    slots: [
      { name: "graph", say: "Here is the graph of $y = " + f.tex + "$." },
      { name: "target", say: "As x approaches " + fmt(d.a) + ", the values approach " + fmt(L) + "." },
      { name: "epsilon", say: "Challenge: stay within epsilon of " + fmt(L) + ". That is this band." },
      { name: "delta", say: "Answer: keep x within delta of " + fmt(d.a) + ", and the curve stays inside the band." },
      { name: "shrink", say: "However thin the band, some delta answers it. That is what the limit means." },
    ],
    parts: EPSILON_DELTA_PARTS,
    view: g.view,
    draw(c) {
      drawGraph(c, g, runs, d.fn);
      const { fills, lines } = c.pen.theme;
      // Which epsilon shows now: the shrink beat walks through them in turn.
      const windows = last === 0 ? [] : steps(0, 1, last, 0);
      let e = eps[0] ?? 1;
      let dl = deltas[0] ?? 1;
      windows.forEach((win, i) => {
        const q = c.beat(4, win[0], win[1]);
        if (q > 0) {
          e = (eps[i] ?? e) + ((eps[i + 1] ?? e) - (eps[i] ?? e)) * q;
          dl = (deltas[i] ?? dl) + ((deltas[i + 1] ?? dl) - (deltas[i] ?? dl)) * q;
        }
      });
      const band = c.beat(2, 0, 0.5);
      const lo = Math.max(yr[0], L - e);
      const hi = Math.min(yr[1], L + e);
      c.pen.polygon([g.to(g.x[0], lo), g.to(g.x[1], lo), g.to(g.x[1], hi), g.to(g.x[0], hi)], { fill: c.hue("epsilon"), fillOpacity: fills.area, opacity: band, key: c.key("eband") });
      for (const [v, k] of [[lo, "lo"], [hi, "hi"]] as const) c.pen.line(g.to(g.x[0], v), g.to(g.x[1], v), { color: c.hue("epsilon"), width: lines.stroke, dashed: true, opacity: band, key: c.key("eline" + k) });
      c.label("L + \\varepsilon", g.to(g.x[1], hi), "elabel", { align: "end", size: 18, offset: [-6, -14], color: c.hue("epsilon"), opacity: band });
      const dBand = c.beat(3, 0, 0.5);
      const x0 = Math.max(g.x[0], d.a - dl);
      const x1 = Math.min(g.x[1], d.a + dl);
      c.pen.polygon([g.to(x0, yr[0]), g.to(x1, yr[0]), g.to(x1, yr[1]), g.to(x0, yr[1])], { fill: c.hue("delta"), fillOpacity: fills.area, opacity: dBand, key: c.key("dband") });
      for (const [v, k] of [[x0, "lo"], [x1, "hi"]] as const) c.pen.line(g.to(v, yr[0]), g.to(v, yr[1]), { color: c.hue("delta"), width: lines.stroke, dashed: true, opacity: dBand, key: c.key("dline" + k) });
      c.label("a + \\delta", g.to(x1, yr[0]), "dlabel", { align: "start", size: 18, offset: [6, -14], color: c.hue("delta"), opacity: dBand });
      // The piece of the curve over the delta band, drawn bold: it stays in the epsilon band.
      const piece: Vec2[] = [];
      for (let i = 0; i <= 80; i += 1) {
        const x = x0 + ((x1 - x0) * i) / 80;
        const v = y(x);
        if (Number.isFinite(v) && Math.abs(x - d.a) > 1e-12) piece.push(g.to(x, clamp(v, yr[0], yr[1])));
      }
      c.pen.path(piece, { color: c.hue("inside"), width: lines.highlight + 1, opacity: c.beat(3, 0.4, 1), key: c.key("piece") });
      const tgt = c.beat(1, 0, 0.5);
      c.pen.line(g.to(d.a, clamp(0, yr[0], yr[1])), g.to(d.a, L), { color: c.hue("target"), width: 1.5, dashed: true, opacity: tgt * 0.8, key: c.key("tdrop") });
      ring(c, g.to(d.a, L), 7, "target", { color: c.hue("target"), opacity: tgt, fill: c.role("background") });
      c.label("L = " + fmt(L), g.to(g.x[0], L), "lname", { align: "start", size: 20, offset: [8, 0], color: c.hue("target"), opacity: tgt });
      const right = c.layout.graph.left + c.layout.graph.width;
      c.screenLabel("\\varepsilon = " + fmt(e, 3) + ", \\quad \\delta = " + fmt(dl, 3), [right, 44], "values", { align: "end", size: 22, color: c.role("ink"), opacity: c.beat(3, 0.3, 0.8) });
    },
  }, options);
}
