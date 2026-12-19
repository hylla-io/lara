/**
 * Plain pictures for a written explainer: a graph built from parts (curves, points, a tangent, a secant, an area), a
 * small figure of named points, segments, polygons and circles, a small graph of nodes and edges, and a card that
 * writes a step's mathematics. Each takes the step's sentences as its narration: one beat a sentence, the parts
 * coming in over the beats in the order they are listed. They draw only what the data names; nothing is guessed.
 */
import { writeOn } from "../math/animate.ts";
import { math } from "../math/object.ts";
import type { Vec2 } from "../vec.ts";
import { clamp } from "../time.ts";
import { checked, fail, ordered, S, type Schema } from "./check.ts";
import { splitInlineMath } from "kvot";
import { formula, texReads, texWords } from "./expr.ts";
import {
  arrow, autoRange, clipLine, drawAxes, drawRuns, explainScene, fitView, fmt, laidOut, layoutOf, placeFormula, plane, sampleRuns, slopeAt, type ExplainOptions, type ExplainRole, type ExplainScene,
  type Frame, type Slot,
} from "./kit.ts";

type Range = readonly [number, number];

/** Plain words set as kvot text: braces and backslashes would end the text early, so they become brackets and slashes. */
export const asText = (s: string): string => "\\text{" + s.replace(/\\/g, "/").replace(/\{/g, "(").replace(/\}/g, ")") + "}";

/** The slots of a plain picture: one per sentence given, at least one. */
function slotsOf(options: ExplainOptions, fallback: string): Slot[] {
  const n = options.narration;
  const count = Array.isArray(n) ? Math.max(1, n.length) : 1;
  return Array.from({ length: count }, (_, i) => ({ name: "s" + (i + 1), say: i === 0 ? fallback : "And so on." }));
}

/**
 * Which beat each of count parts comes in on, after the first beat's base: spread over the beats there are, in
 * order; with one beat, every part comes in on it, one after another.
 */
export function beatsFor(count: number, slots: number): { readonly beat: number; readonly a: number; readonly b: number }[] {
  if (slots <= 1) return Array.from({ length: count }, (_, k) => ({ beat: 0, a: 0.35 + (0.55 * k) / Math.max(1, count), b: 0.35 + (0.55 * (k + 1)) / Math.max(1, count) }));
  const later = slots - 1;
  return Array.from({ length: count }, (_, k) => {
    const beat = 1 + Math.min(later - 1, Math.floor((k * later) / Math.max(1, count)));
    const same = Array.from({ length: count }, (_, j) => 1 + Math.min(later - 1, Math.floor((j * later) / Math.max(1, count)))).filter((b) => b === beat).length;
    const first = Array.from({ length: k }, (_, j) => 1 + Math.min(later - 1, Math.floor((j * later) / Math.max(1, count)))).filter((b) => b === beat).length;
    return { beat, a: (0.7 * first) / same, b: (0.7 * (first + 1)) / same + 0.1 };
  });
}

const texOk = (tex: string, path: string): void => {
  const bad = texReads(tex);
  if (bad !== null) fail(path, bad);
};

// ---- a graph of parts ----

export interface PlotCurve {
  /** A function of x in LaTeX, as "x^2 - 1". */
  readonly fn: string;
  /** LaTeX beside the curve, as "f"; none by default. */
  readonly label?: string;
}

export interface PlotData {
  readonly x: Range;
  readonly y?: Range;
  readonly curves: readonly PlotCurve[];
  /** Points: on a curve at x (curve 0 by default), or at (x, y) when y is given. */
  readonly points?: readonly { readonly x: number; readonly y?: number; readonly curve?: number; readonly label?: string }[];
  readonly tangent?: { readonly at: number; readonly curve?: number };
  readonly secant?: { readonly from: number; readonly to: number; readonly curve?: number };
  readonly area?: { readonly from: number; readonly to: number; readonly curve?: number };
}

const FN = S.str(160);
const RANGE = S.pair(S.num());
const CURVE_INDEX = S.int(0, 2);
export const PLOT_SCHEMA: Schema = S.obj({
  x: RANGE,
  y: RANGE,
  curves: S.list(S.obj({ fn: FN, label: S.str(30) }, ["label"]), 3, 1),
  points: S.list(S.obj({ x: S.num(), y: S.num(), curve: CURVE_INDEX, label: S.str(30) }, ["y", "curve", "label"]), 6),
  tangent: S.obj({ at: S.num(), curve: CURVE_INDEX }, ["curve"]),
  secant: S.obj({ from: S.num(), to: S.num(), curve: CURVE_INDEX }, ["curve"]),
  area: S.obj({ from: S.num(), to: S.num(), curve: CURVE_INDEX }, ["curve"]),
}, ["y", "points", "tangent", "secant", "area"]);
export const PLOT_PARTS = { curve: "a", second: "b", third: "d", point: "highlight", tangent: "highlight", secant: "c", area: "a" } as const satisfies Record<string, ExplainRole>;
const CURVE_PARTS = ["curve", "second", "third"] as const;

/** A graph made of the parts the data names: axes and curves first, then each point, the area, the secant and the tangent. */
export function makePlot(data: PlotData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<PlotData>(PLOT_SCHEMA, data);
  ordered(d.x, "data.x");
  if (d.y !== undefined) ordered(d.y, "data.y");
  const fns = d.curves.map((c, i) => {
    const f = formula(c.fn, ["x"], "data.curves[" + i + "].fn");
    if (c.label !== undefined) texOk(c.label, "data.curves[" + i + "].label");
    return (x: number): number => f.at({ x });
  });
  const curveOf = (i: number | undefined, path: string): ((x: number) => number) => {
    const f = fns[i ?? 0];
    if (f === undefined) fail(path, "names curve " + (i ?? 0) + "; there are " + fns.length + " curves, counted from 0");
    return f;
  };
  const inX = (v: number, path: string): void => {
    if (v < d.x[0] || v > d.x[1]) fail(path, "must be inside x, from " + fmt(d.x[0]) + " to " + fmt(d.x[1]));
  };
  const points = (d.points ?? []).map((p, i) => {
    const path = "data.points[" + i + "]";
    inX(p.x, path + ".x");
    if (p.label !== undefined) texOk(p.label, path + ".label");
    const y = p.y ?? curveOf(p.curve, path + ".curve")(p.x);
    if (!Number.isFinite(y)) fail(path + ".x", "the curve has no value there");
    return { x: p.x, y, label: p.label };
  });
  if (d.tangent !== undefined) {
    inX(d.tangent.at, "data.tangent.at");
    if (!Number.isFinite(curveOf(d.tangent.curve, "data.tangent.curve")(d.tangent.at))) fail("data.tangent.at", "the curve has no value there");
  }
  if (d.secant !== undefined) {
    inX(d.secant.from, "data.secant.from");
    inX(d.secant.to, "data.secant.to");
    if (d.secant.from === d.secant.to) fail("data.secant", "from and to must differ");
    curveOf(d.secant.curve, "data.secant.curve");
  }
  if (d.area !== undefined) {
    inX(d.area.from, "data.area.from");
    inX(d.area.to, "data.area.to");
    if (!(d.area.to > d.area.from)) fail("data.area", "to must be larger than from");
    curveOf(d.area.curve, "data.area.curve");
  }
  const extra = points.map((p) => p.y);
  let yr: Range = d.y ?? [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
  if (d.y === undefined) {
    for (const f of fns) {
      const r = autoRange(f, d.x, extra);
      yr = [Math.min(yr[0], r[0]), Math.max(yr[1], r[1])];
    }
  }
  const L = layoutOf(options);
  const g = plane(d.x, yr, L.graph);
  const runs = fns.map((f) => sampleRuns(f, d.x, yr).map((r) => r.map((q): Vec2 => g.to(q[0], q[1]))));
  const parts: string[] = [...points.map((_, i) => "point" + i), ...(d.area ? ["area"] : []), ...(d.secant ? ["secant"] : []), ...(d.tangent ? ["tangent"] : [])];
  const slots = slotsOf(options, "Here is the graph of $y = " + (d.curves[0]?.fn ?? "x") + "$.");
  const when = beatsFor(parts.length, slots.length);
  const beatOf = (name: string): ((c: Frame<keyof typeof PLOT_PARTS>) => number) => {
    const k = parts.indexOf(name);
    const w = when[k] ?? { beat: 0, a: 0, b: 1 };
    return (c) => c.beat(w.beat, w.a, w.b);
  };
  const inside = (v: number): boolean => v >= yr[0] && v <= yr[1];
  return explainScene({
    maker: "plot",
    title: "A graph",
    description: "The graph of " + d.curves.map((c) => "y = " + texWords(c.fn)).join(" and ") + (points.length > 0 ? ", with " + points.length + (points.length === 1 ? " point" : " points") + " marked" : "") + (d.area ? ", the area under it from " + fmt(d.area.from) + " to " + fmt(d.area.to) + " shaded" : "") + (d.secant ? ", a secant from x = " + fmt(d.secant.from) + " to " + fmt(d.secant.to) : "") + (d.tangent ? ", and its tangent at x = " + fmt(d.tangent.at) : "") + ".",
    slots,
    parts: PLOT_PARTS,
    view: g.view,
    draw(c) {
      const lw = c.pen.theme.lines;
      drawAxes(c, { x: g.x, y: g.y, fraction: c.beat(0, 0, 0.4), sy: g.sy });
      runs.forEach((r, i) => {
        const part = CURVE_PARTS[i] ?? "curve";
        drawRuns(c, r, "curve" + i, c.beat(0, 0.15 + i * 0.1, 0.9), g.bx, { color: c.hue(part) });
        const label = d.curves[i]?.label;
        if (label !== undefined) {
          // The label sits at the curve's right end, where the last run ends.
          const last = r[r.length - 1];
          const end = last?.[last.length - 1];
          if (end !== undefined) c.label(label, end, "curvel" + i, { size: 20, offset: [14, -12], color: c.hue(part), opacity: c.beat(0, 0.7, 1) });
        }
      });
      if (d.area !== undefined) {
        const f = curveOf(d.area.curve, "data.area.curve");
        const o = beatOf("area")(c);
        const n = 80;
        const top: Vec2[] = [];
        for (let i = 0; i <= n; i += 1) {
          const x = d.area.from + ((d.area.to - d.area.from) * i) / n;
          const v = f(x);
          top.push(g.to(x, Number.isFinite(v) ? clamp(v, yr[0], yr[1]) : 0));
        }
        const base0 = clamp(0, yr[0], yr[1]);
        c.pen.polygon([g.to(d.area.from, base0), ...top, g.to(d.area.to, base0)], { fill: c.hue("area"), fillOpacity: c.pen.theme.fills.area, opacity: o, key: c.key("area") });
      }
      if (d.secant !== undefined) {
        const f = curveOf(d.secant.curve, "data.secant.curve");
        const o = beatOf("secant")(c);
        const a: Vec2 = [d.secant.from, f(d.secant.from)];
        const b: Vec2 = [d.secant.to, f(d.secant.to)];
        const seg = Number.isFinite(a[1]) && Number.isFinite(b[1]) ? clipLine(a, [b[0] - a[0], b[1] - a[1]], d.x, yr) : null;
        if (seg !== null) c.pen.line(g.to(seg[0][0], seg[0][1]), g.to(seg[1][0], seg[1][1]), { color: c.hue("secant"), width: lw.active, fraction: o, key: c.key("secant") });
        for (const [k, q] of [["sa", a], ["sb", b]] as const) {
          if (Number.isFinite(q[1]) && inside(q[1])) c.pen.dot(g.to(q[0], q[1]), { color: c.hue("secant"), radius: 6, opacity: o, key: c.key(k) });
        }
      }
      if (d.tangent !== undefined) {
        const f = curveOf(d.tangent.curve, "data.tangent.curve");
        const o = beatOf("tangent")(c);
        const x0 = d.tangent.at;
        const y0 = f(x0);
        const m = slopeAt(f, x0, d.x[1] - d.x[0]);
        const seg = Number.isFinite(m) ? clipLine([x0, y0], [1, m], d.x, yr) : null;
        if (seg !== null) c.pen.line(g.to(seg[0][0], seg[0][1]), g.to(seg[1][0], seg[1][1]), { color: c.hue("tangent"), width: lw.highlight, fraction: o, key: c.key("tangent") });
        if (inside(y0)) c.pen.dot(g.to(x0, y0), { color: c.hue("tangent"), radius: 7, opacity: o, key: c.key("tp") });
      }
      points.forEach((p, i) => {
        const o = beatOf("point" + i)(c);
        if (!inside(p.y)) return;
        const at = g.to(p.x, p.y);
        c.pen.dot(at, { color: c.hue("point"), radius: 7, opacity: o, key: c.key("pt" + i) });
        if (p.label !== undefined) c.label(p.label, at, "ptl" + i, { size: 20, offset: [14, -16], color: c.hue("point"), opacity: o });
      });
    },
  }, options);
}

// ---- a figure ----

export interface FigureData {
  /** Named points, as { name: "A", at: [0, 0] }; the name is drawn beside the point. */
  readonly points: readonly { readonly name: string; readonly at: readonly [number, number] }[];
  readonly segments?: readonly (readonly [string, string])[];
  readonly polygons?: readonly (readonly string[])[];
  readonly circles?: readonly { readonly center: string; readonly radius: number }[];
}

const NAME = S.str(12);
export const FIGURE_SCHEMA: Schema = S.obj({
  points: S.list(S.obj({ name: NAME, at: S.pair(S.num(-100, 100)) }), 10, 1),
  segments: S.list(S.pair(NAME as never), 12),
  polygons: S.list(S.list(NAME, 8, 3), 3),
  circles: S.list(S.obj({ center: NAME, radius: S.num(0.001, 100) }), 3),
}, ["segments", "polygons", "circles"]);
export const FIGURE_PARTS = { point: "ink", segment: "a", polygon: "b", circle: "d" } as const satisfies Record<string, ExplainRole>;

/** A small figure: the named points first, then each polygon, segment and circle, one after another. */
export function makeFigure(data: FigureData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<FigureData>(FIGURE_SCHEMA, data);
  const at = new Map<string, Vec2>();
  d.points.forEach((p, i) => {
    texOk(p.name, "data.points[" + i + "].name");
    if (at.has(p.name)) fail("data.points[" + i + "].name", "the name " + p.name + " is used twice");
    at.set(p.name, [p.at[0], p.at[1]]);
  });
  const known = (name: string, path: string): Vec2 => {
    const v = at.get(name);
    if (v === undefined) fail(path, "no point is named " + JSON.stringify(name) + "; points: " + [...at.keys()].join(", "));
    return v;
  };
  const segments = (d.segments ?? []).map((s, i) => [known(s[0], "data.segments[" + i + "][0]"), known(s[1], "data.segments[" + i + "][1]")] as const);
  const polygons = (d.polygons ?? []).map((p, i) => p.map((n, j) => known(n, "data.polygons[" + i + "][" + j + "]")));
  const circles = (d.circles ?? []).map((c, i) => ({ c: known(c.center, "data.circles[" + i + "].center"), r: c.radius }));
  let x0 = Number.POSITIVE_INFINITY, x1 = Number.NEGATIVE_INFINITY, y0 = Number.POSITIVE_INFINITY, y1 = Number.NEGATIVE_INFINITY;
  const grow = (x: number, y: number): void => {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  };
  for (const v of at.values()) grow(v[0], v[1]);
  for (const c of circles) { grow(c.c[0] - c.r, c.c[1] - c.r); grow(c.c[0] + c.r, c.c[1] + c.r); }
  const span = Math.max(x1 - x0, y1 - y0, 1e-6);
  const pad = span * 0.15;
  const L = layoutOf(options);
  const view = fitView([x0 - pad, x1 + pad], [y0 - pad, y1 + pad], { left: 40, top: 40, width: L.width - 80, height: L.height - 80 });
  const parts = [...polygons.map((_, i) => "poly" + i), ...segments.map((_, i) => "seg" + i), ...circles.map((_, i) => "circle" + i)];
  const slots = slotsOf(options, "Here is the figure.");
  const when = beatsFor(parts.length, slots.length);
  const centre: Vec2 = [(x0 + x1) / 2, (y0 + y1) / 2];
  return explainScene({
    maker: "figure",
    title: "A figure",
    description: "A figure with the points " + [...at.keys()].map(texWords).join(", ") + (polygons.length > 0 ? "; " + polygons.length + (polygons.length === 1 ? " polygon" : " polygons") : "") + (segments.length > 0 ? "; " + segments.length + (segments.length === 1 ? " segment" : " segments") : "") + (circles.length > 0 ? "; " + circles.length + (circles.length === 1 ? " circle" : " circles") : "") + ".",
    slots,
    parts: FIGURE_PARTS,
    view,
    draw(c) {
      const lw = c.pen.theme.lines;
      const beat = (name: string): number => {
        const w = when[parts.indexOf(name)] ?? { beat: 0, a: 0, b: 1 };
        return c.beat(w.beat, w.a, w.b);
      };
      polygons.forEach((p, i) => c.pen.polygon(p, { fill: c.hue("polygon"), fillOpacity: c.pen.theme.fills.area, stroke: c.hue("polygon"), width: lw.active, opacity: beat("poly" + i), key: c.key("poly" + i) }));
      segments.forEach(([a, b], i) => c.pen.line(a, b, { color: c.hue("segment"), width: lw.active, fraction: beat("seg" + i), key: c.key("seg" + i) }));
      circles.forEach((k, i) => {
        const pts: Vec2[] = [];
        const f = beat("circle" + i);
        const n = Math.max(2, Math.round(72 * f));
        for (let j = 0; j <= n; j += 1) pts.push([k.c[0] + k.r * Math.cos((j / 72) * 2 * Math.PI), k.c[1] + k.r * Math.sin((j / 72) * 2 * Math.PI)]);
        c.pen.path(pts, { color: c.hue("circle"), width: lw.active, opacity: f > 0.001 ? 1 : 0, key: c.key("circle" + i) });
      });
      const show = c.beat(0, 0, 0.5);
      for (const [name, v] of at) {
        c.pen.dot(v, { color: c.hue("point"), radius: 5, opacity: show, key: c.key("p." + name) });
        // The name sits outside the figure, away from its middle.
        const dx = v[0] - centre[0];
        const dy = v[1] - centre[1];
        const len = Math.hypot(dx, dy) || 1;
        c.label(name, v, "n." + name, { size: 22, offset: [(dx / len) * 18, -(dy / len) * 18], color: c.hue("point"), opacity: show });
      }
    },
  }, options);
}

// ---- a small graph of nodes ----

export interface NodesData {
  readonly nodes: readonly { readonly id: string; readonly label: string }[];
  readonly edges?: readonly { readonly from: string; readonly to: string; readonly label?: string }[];
  /** Edges are arrows; plain lines by default. */
  readonly directed?: boolean;
}

export const NODES_SCHEMA: Schema = S.obj({
  nodes: S.list(S.obj({ id: S.str(24), label: S.str(40) }), 10, 2),
  edges: S.list(S.obj({ from: S.str(24), to: S.str(24), label: S.str(30) }, ["label"]), 16),
  directed: S.bool,
}, ["edges", "directed"]);
export const NODES_PARTS = { node: "a", edge: "muted", word: "ink" } as const satisfies Record<string, ExplainRole>;

/** Nodes round a circle, named in plain words, then the edges between them one after another. */
export function makeNodes(data: NodesData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<NodesData>(NODES_SCHEMA, data);
  const index = new Map<string, number>();
  d.nodes.forEach((n, i) => {
    if (index.has(n.id)) fail("data.nodes[" + i + "].id", "the id " + n.id + " is used twice");
    index.set(n.id, i);
  });
  const edges = (d.edges ?? []).map((e, i) => {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined) fail("data.edges[" + i + "].from", "no node has the id " + JSON.stringify(e.from));
    if (b === undefined) fail("data.edges[" + i + "].to", "no node has the id " + JSON.stringify(e.to));
    if (a === b) fail("data.edges[" + i + "]", "an edge must join two different nodes");
    return { a, b, label: e.label };
  });
  const L = layoutOf(options);
  const n = d.nodes.length;
  const cx = L.width / 2;
  const cy = L.height / 2 + 10;
  const rx = Math.min(L.width / 2 - 120, 300);
  const ry = Math.min(L.height / 2 - 70, 190);
  // Stage pixels, y down; the view below maps math y up, so points are given with y negated.
  const place = (i: number): Vec2 => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return [cx + rx * Math.cos(t), -(cy + ry * Math.sin(t))];
  };
  const centres = d.nodes.map((_, i) => place(i));
  const slots = slotsOf(options, "Here are the parts and how they connect.");
  const when = beatsFor(edges.length, slots.length);
  return explainScene({
    maker: "nodes",
    title: "A small graph",
    description: "A graph of " + n + " nodes: " + d.nodes.map((x) => x.label).join(", ") + (edges.length > 0 ? ". Edges: " + edges.map((e) => (d.nodes[e.a]?.label ?? "") + (d.directed ? " to " : " and ") + (d.nodes[e.b]?.label ?? "")).join("; ") : "") + ".",
    slots,
    parts: NODES_PARTS,
    view: { origin: [0, 0], scale: 1 },
    draw(c) {
      const lw = c.pen.theme.lines;
      const show = c.beat(0, 0, 0.6);
      const r = 30;
      edges.forEach((e, i) => {
        const w = when[i] ?? { beat: 0, a: 0, b: 1 };
        const f = c.beat(w.beat, w.a, w.b);
        const p = centres[e.a] as Vec2;
        const q = centres[e.b] as Vec2;
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const ux = (q[0] - p[0]) / len;
        const uy = (q[1] - p[1]) / len;
        const from: Vec2 = [p[0] + ux * r, p[1] + uy * r];
        const to: Vec2 = [q[0] - ux * r, q[1] - uy * r];
        if (d.directed === true) arrow(c, from, to, "e" + i, { color: c.hue("edge"), width: lw.active, fraction: f });
        else c.pen.line(from, to, { color: c.hue("edge"), width: lw.active, fraction: f, key: c.key("e" + i) });
        if (e.label !== undefined) c.label(asText(e.label), [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], "el" + i, { size: 16, color: c.role("muted"), opacity: f });
      });
      d.nodes.forEach((node, i) => {
        const at = centres[i] as Vec2;
        c.pen.dot(at, { color: c.hue("node"), radius: 12, opacity: show, key: c.key("n" + i) });
        c.label(asText(node.label), at, "nl" + i, { size: 19, offset: [0, at[1] > -cy ? -30 : 30], color: c.hue("word"), opacity: show });
      });
    },
  }, options);
}

// ---- a card of mathematics ----

export interface CardData {
  /** Up to three lines of LaTeX, written on one after another. */
  readonly math?: readonly string[];
  /**
   * The step's idea in plain words, mathematics between dollar signs, set large and calm above the formulas, so a
   * step with no picture still shows what it says instead of an empty stage.
   */
  readonly words?: string;
}

export const CARD_SCHEMA: Schema = S.obj({ math: S.list(S.str(200), 3), words: S.str(400) }, ["math", "words"]);
export const CARD_PARTS = { line: "ink", words: "ink" } as const satisfies Record<string, ExplainRole>;

/** One word or formula of a card's words: its LaTeX, and whether a space came before it. */
interface WordToken {
  readonly tex: string;
  readonly math: boolean;
  readonly space: boolean;
}

/** Words as kvot text, safe inside \text{…}: braces, backslashes and the signs LaTeX gives a meaning become plain ones. */
const textSafe = (s: string): string => s.replace(/\\/g, "/").replace(/\{/g, "(").replace(/\}/g, ")").replace(/[#%&_^~$]/g, " ");

function wordTokens(words: string): WordToken[] {
  const out: WordToken[] = [];
  let space = false;
  for (const part of splitInlineMath(words)) {
    if (part.math) {
      if (texReads(part.text) === null) out.push({ tex: part.text, math: true, space });
      else out.push({ tex: textSafe(part.text), math: false, space });
      space = false;
      continue;
    }
    const pieces = part.text.split(/(\s+)/);
    for (const p of pieces) {
      if (p === "") continue;
      if (/^\s+$/.test(p)) {
        space = true;
        continue;
      }
      out.push({ tex: textSafe(p), math: false, space });
      space = false;
    }
  }
  return out;
}

/** A line of tokens as one LaTeX string: runs of words in one \text{…}, a formula between them as it is. */
function lineTex(tokens: readonly WordToken[]): string {
  let out = "";
  let run = "";
  const flush = (): void => {
    if (run !== "") out += "\\text{" + run + "}";
    run = "";
  };
  tokens.forEach((t, i) => {
    const gap = i > 0 && t.space ? " " : "";
    if (t.math) {
      run += gap;
      flush();
      out += "{" + t.tex + "}";
    } else run += gap + t.tex;
  });
  flush();
  return out;
}

/**
 * The words broken into lines no wider than width at size, a word never split; at most maxLines, the size made
 * smaller (to minSize) until they fit, and the last line ending in "…" if they still do not.
 */
export function wordLines(words: string, width: number, size: number, maxLines = 5, minSize = 20): { readonly lines: readonly string[]; readonly size: number } {
  const tokens = wordTokens(words);
  if (tokens.length === 0) return { lines: [], size };
  const measure = (tex: string, s: number): number => laidOut(tex, s, "middle").width;
  for (let s = size; ; s = Math.max(minSize, s - 2)) {
    const lines: WordToken[][] = [];
    let cur: WordToken[] = [];
    for (const t of tokens) {
      const next = [...cur, t];
      if (cur.length > 0 && measure(lineTex(next), s) > width) {
        lines.push(cur);
        cur = [{ ...t, space: false }];
      } else cur = next;
    }
    if (cur.length > 0) lines.push(cur);
    if (lines.length <= maxLines || s === minSize) {
      const kept = lines.slice(0, maxLines).map(lineTex);
      if (lines.length > maxLines) kept[maxLines - 1] = kept[maxLines - 1] + "\\text{ …}";
      return { lines: kept, size: s };
    }
  }
}

/** The step's mathematics, large and centred, written on line by line over the beats. */
export function makeCard(data: CardData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<CardData>(CARD_SCHEMA, data);
  const lines = d.math ?? [];
  lines.forEach((t, i) => texOk(t, "data.math[" + i + "]"));
  const L = layoutOf(options);
  const key = options.id ?? "card";
  // The words first, calm and large, then the formulas under them; the whole block centred on the stage.
  const said = d.words === undefined ? { lines: [] as readonly string[], size: 0 } : wordLines(d.words, L.width - 120, 30 * L.text, L.kind === "compact" ? 7 : 5);
  const wordGap = said.size * 1.45;
  const sizes = lines.map((t) => {
    const probe = math(t, { at: [0, 0], size: 40 });
    return Math.max(18, Math.min((said.lines.length > 0 ? 34 : 40) * L.text, (40 * (L.width - 80)) / Math.max(1, probe.width)));
  });
  const mathGap = (s: number): number => s * 2;
  const wordsHeight = said.lines.length * wordGap;
  const mathHeight = sizes.reduce((h, s, i) => h + (i === 0 ? s : mathGap(s)), 0);
  const between = said.lines.length > 0 && lines.length > 0 ? Math.max(28, (sizes[0] ?? 30) * 1.2) : 0;
  const top = L.height / 2 - (wordsHeight + between + mathHeight) / 2;
  // Words are set as labels are, in the page's own font, so their letters are spaced as text, not as formula symbols.
  const wordRows = said.lines.map((t, i) => ({ obj: laidOut(t, said.size, "middle"), at: [L.width / 2, top + i * wordGap + said.size * 0.5] as Vec2, key: key + ".w" + i }));
  let y = top + wordsHeight + between;
  const rows = lines.map((t, i) => {
    const size = sizes[i] ?? 30;
    y += i === 0 ? size * 0.8 : mathGap(size);
    return math(t, { at: [L.width / 2, y], size, align: "middle", key: key + ".m" + i });
  });
  const slots = slotsOf(options, lines.length > 0 ? "$" + lines[0] + "$" : "Think about it this way.");
  const when = beatsFor(rows.length, Math.max(1, slots.length));
  return explainScene({
    maker: "card",
    title: "A step",
    description: lines.length === 0 ? (d.words === undefined ? "Words only." : "The step's words.") : lines.map(texWords).join("; ") + ".",
    slots,
    parts: CARD_PARTS,
    view: { origin: [0, 0], scale: 1 },
    draw(c) {
      const look = { ink: c.hue("line"), reducedMotion: c.reduced, ease: c.pen.ease };
      // The words are there from the start, as on a page: a step opened while paused already shows what it says.
      for (const w of wordRows) c.pen.add(placeFormula(w.obj, w.at, w.key, c.hue("words"), 1));
      rows.forEach((r, i) => {
        // The first line is written at once; with one beat the rest follow within it.
        const w = i === 0 ? { beat: 0, a: 0, b: 0.5 } : slots.length > 1 ? when[i - 1] ?? { beat: 0, a: 0.3, b: 0.8 } : { beat: 0, a: 0.3 + 0.2 * i, b: 0.6 + 0.2 * i };
        const q = c.along(w.beat, w.a, w.b);
        if (q > 0) c.pen.add(writeOn(r, q, look));
      });
    },
  }, options);
}
