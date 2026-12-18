/** A differential equation: its slope field, and solution curves that flow along it from starting points. */
import type { Vec2 } from "../vec.ts";
import { checked, fail, ordered, S, type Schema } from "./check.ts";
import { formula } from "./expr.ts";
import { drawAxes, explainScene, fmt, layoutOf, plane, says, type ExplainOptions, type ExplainRole, type ExplainScene } from "./kit.ts";

type Range = readonly [number, number];

export interface SlopeFieldData {
  /** dy/dx as a formula in x and y, in LaTeX, as "x - y". */
  readonly f: string;
  readonly x: Range;
  readonly y: Range;
  /** Where solutions start, as [x, y]; at most four. */
  readonly starts: readonly Vec2[];
  /** Arrows across the width; 17 by default. */
  readonly density?: number;
}

export const SLOPE_FIELD_SCHEMA: Schema = S.obj({ f: S.str(160), x: S.pair(S.num()), y: S.pair(S.num()), starts: S.list(S.pair(S.num()), 4, 1), density: S.int(5, 30) }, ["density"]);
export const SLOPE_FIELD_PARTS = { field: "b", solution: "highlight", start: "highlight" } as const satisfies Record<string, ExplainRole>;

/** A solution of y' = f(x, y) through a start, by fourth-order Runge-Kutta both ways, cut where it leaves the box. */
export function solve(f: (x: number, y: number) => number, start: Vec2, x: Range, y: Range, steps = 300): Vec2[] {
  const h = (x[1] - x[0]) / steps;
  // A solution stops at the edge of the picture, so it never runs over the equation above it.
  const pad = (y[1] - y[0]) * 0.02;
  const walk = (dir: 1 | -1): Vec2[] => {
    const out: Vec2[] = [];
    let [px, py] = start;
    for (let i = 0; i < steps * 2; i += 1) {
      const s = dir * h;
      const k1 = f(px, py);
      const k2 = f(px + s / 2, py + (s / 2) * k1);
      const k3 = f(px + s / 2, py + (s / 2) * k2);
      const k4 = f(px + s, py + s * k3);
      const ny = py + (s / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      const nx = px + s;
      if (!Number.isFinite(ny) || nx < x[0] - 1e-9 || nx > x[1] + 1e-9 || ny < y[0] - pad || ny > y[1] + pad) break;
      out.push([nx, ny]);
      px = nx;
      py = ny;
    }
    return out;
  };
  return [...walk(-1).reverse(), start, ...walk(1)];
}

/** Short arrows showing the slope everywhere, then solution curves flowing from their starts along them. */
export function makeSlopeField(data: SlopeFieldData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<SlopeFieldData>(SLOPE_FIELD_SCHEMA, data);
  ordered(d.x, "data.x");
  ordered(d.y, "data.y");
  const fm = formula(d.f, ["x", "y"], "data.f");
  const f = (x: number, y: number): number => fm.at({ x, y });
  d.starts.forEach((s, i) => {
    if (s[0] < d.x[0] || s[0] > d.x[1] || s[1] < d.y[0] || s[1] > d.y[1]) fail("data.starts[" + i + "]", "must be inside the x and y ranges");
    if (!Number.isFinite(f(s[0], s[1]))) fail("data.starts[" + i + "]", "the slope has no value there");
  });
  const g = plane(d.x, d.y, layoutOf(options).graph);
  const n = d.density ?? 17;
  const cell = (d.x[1] - d.x[0]) / n;
  const rows = Math.max(3, Math.round((d.y[1] - d.y[0]) * g.sy / cell));
  // Each arrow is a short segment centred on its point, a fixed share of a cell long on screen.
  const field: { readonly at: Vec2; readonly a: Vec2; readonly b: Vec2; readonly order: number }[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const x = d.x[0] + cell * (i + 0.5);
      const y = d.y[0] + ((d.y[1] - d.y[0]) * (j + 0.5)) / rows;
      const s = f(x, y);
      if (!Number.isFinite(s)) continue;
      const P = g.to(x, y);
      const dir: Vec2 = [1, s * g.sy];
      const len = Math.hypot(dir[0], dir[1]);
      const half = (cell * 0.36) / len;
      field.push({ at: P, a: [P[0] - dir[0] * half, P[1] - dir[1] * half], b: [P[0] + dir[0] * half, P[1] + dir[1] * half], order: i / n });
    }
  }
  const curves = d.starts.map((s) => solve(f, s, d.x, d.y).map((q): Vec2 => g.to(q[0], q[1])));
  const startIndex = d.starts.map((s, i) => (curves[i] ?? []).findIndex((q) => Math.abs(q[0] - s[0]) < 1e-12));
  const eq = "\\frac{dy}{dx} = " + d.f;
  return explainScene({
    maker: "slopeField",
    title: "A slope field and its solutions",
    description: "The slope field of dy/dx = " + says(fm.words) + ": a short segment at each point shows the slope there. " + d.starts.length + " solution curve" + (d.starts.length === 1 ? "" : "s") + ", from " + d.starts.map((s) => "(" + fmt(s[0]) + ", " + fmt(s[1]) + ")").join(" and ") + ", follow the segments.",
    slots: [
      { name: "equation", say: "The equation says how steep a solution is at every point: $\\frac{dy}{dx} = " + fm.tex + "$." },
      { name: "field", say: "Draw that slope as a short segment at many points. This is the slope field." },
      { name: "start", say: "Pick a starting point." },
      { name: "flow", say: "A solution leaves it and follows the segments, always heading the way they point." },
      { name: "meaning", say: "Each start gives its own solution curve; together they flow through the field without crossing." },
    ],
    parts: SLOPE_FIELD_PARTS,
    view: g.view,
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      drawAxes(c, { x: d.x, y: d.y, fraction: c.beat(0, 0, 0.6), sy: g.sy });
      c.screenLabel(eq, [c.layout.graph.left + 10, 40], "eq", { align: "start", size: 26, color: c.role("ink"), opacity: c.beat(0, 0.2, 0.8) });
      // The field sweeps in from left to right.
      const sweep = c.beat(1, 0, 0.8);
      field.forEach((s, i) => {
        const o = Math.max(0, Math.min(1, (sweep * 1.3 - s.order) * 4));
        pen.line(s.a, s.b, { color: c.hue("field"), width: lw.stroke, opacity: o * (1 - 0.35 * c.beat(3, 0, 0.3)), key: c.key("f" + i) });
      });
      const st = c.beat(2, 0, 0.5);
      curves.forEach((pts, k) => {
        const flow = k === 0 ? c.beat(3, 0, 0.9) : c.beat(4, 0, 0.8);
        const s0 = startIndex[k] ?? 0;
        const reach = Math.round(flow * Math.max(s0, pts.length - 1 - s0));
        const part = pts.slice(Math.max(0, s0 - reach), Math.min(pts.length, s0 + reach + 1));
        pen.path(part, { color: c.hue("solution"), width: lw.highlight, opacity: k === 0 ? 1 : c.beat(4, 0, 0.5), key: c.key("sol" + k) });
        const start = pts[s0];
        if (start !== undefined) pen.dot(start, { color: c.hue("start"), radius: 7, opacity: k === 0 ? st : c.beat(4, 0, 0.3), key: c.key("start" + k) });
      });
    },
  }, options);
}
