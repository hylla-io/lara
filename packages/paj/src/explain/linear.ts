/** Linear algebra explainers: a 2x2 matrix moving the plane, and vectors added and scaled. */
import type { Vec2 } from "../vec.ts";
import { checked, fail, S, type Schema } from "./check.ts";
import { arrow, clipSegment, drawGrid, explainScene, fitView, fmt, layoutOf, stageBox, type ExplainOptions, type ExplainRole, type ExplainScene, type Slot } from "./kit.ts";

type Row = readonly [number, number];
export type Matrix2 = readonly [Row, Row];

export interface MatrixData {
  /** Rows of the matrix, as [[a, b], [c, d]]. */
  readonly matrix: Matrix2;
  /** Show the eigenvectors when they are real; true by default. */
  readonly eigen?: boolean;
  /** Half the width of the grid, in units; 4 by default. */
  readonly extent?: number;
}

export const MATRIX_SCHEMA: Schema = S.obj({ matrix: S.pair(S.pair(S.num(-20, 20))), eigen: S.bool, extent: S.int(2, 10) }, ["eigen", "extent"]);
export const MATRIX_PARTS = { plane: "a", i: "f", j: "e", eigen: "highlight", area: "c" } as const satisfies Record<string, ExplainRole>;

const apply = (m: Matrix2, v: Vec2): Vec2 => [m[0][0] * v[0] + m[0][1] * v[1], m[1][0] * v[0] + m[1][1] * v[1]];
/** The matrix part way from the identity, as a 3Blue1Brown transformation moves. */
const towards = (m: Matrix2, t: number): Matrix2 => [
  [1 + (m[0][0] - 1) * t, m[0][1] * t],
  [m[1][0] * t, 1 + (m[1][1] - 1) * t],
];

export interface Eigen {
  readonly value: number;
  /** A unit vector. */
  readonly vector: Vec2;
}

/** The real eigenvalues and eigenvectors of a 2x2 matrix: none when they are complex or every vector is one. */
export function eigen2(m: Matrix2): Eigen[] {
  const [[a, b], [c, d]] = m;
  const tr = a + d;
  const det = a * d - b * c;
  const disc = tr * tr - 4 * det;
  if (disc < -1e-12) return [];
  if (Math.abs(b) < 1e-12 && Math.abs(c) < 1e-12 && Math.abs(a - d) < 1e-12) return [];
  const r = Math.sqrt(Math.max(0, disc));
  const values = r < 1e-9 ? [tr / 2] : [(tr + r) / 2, (tr - r) / 2];
  return values.map((l) => {
    const v: Vec2 = Math.abs(b) > 1e-12 ? [b, l - a] : Math.abs(c) > 1e-12 ? [l - d, c] : Math.abs(a - l) < 1e-12 ? [1, 0] : [0, 1];
    const n = Math.hypot(v[0], v[1]) || 1;
    return { value: l, vector: [v[0] / n, v[1] / n] as Vec2 };
  });
}

const bmatrix = (m: Matrix2): string => "\\begin{bmatrix}" + fmt(m[0][0]) + " & " + fmt(m[0][1]) + " \\\\ " + fmt(m[1][0]) + " & " + fmt(m[1][1]) + "\\end{bmatrix}";
const column = (x: number, y: number): string => "\\begin{bmatrix}" + fmt(x) + " \\\\ " + fmt(y) + "\\end{bmatrix}";

/** The plane moved by a matrix: the grid deforms, the basis vectors land on the columns, eigenvectors stay on their lines. */
export function makeMatrix(data: MatrixData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<MatrixData>(MATRIX_SCHEMA, data);
  const m = d.matrix;
  const R = d.extent ?? 4;
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0];
  const eig = (d.eigen ?? true) ? eigen2(m) : [];
  const L = layoutOf(options);
  // The plane fills the frame: wide across a wide frame, tall in a compact one.
  const box = L.height > L.width ? { x: [-R, R] as const, y: [-R * 1.25, R * 1.25] as const } : { x: [-R * 1.75, R * 1.75] as const, y: [-R, R] as const };
  const view = fitView(box.x, box.y, { left: 0, top: 0, width: L.width, height: L.height });
  const slots: Slot[] = [
    { name: "grid", say: "Here is the plane, with its grid lines." },
    { name: "basis", say: "Two arrows, i hat and j hat, one unit along each axis, are the basis." },
    { name: "transform", say: "Apply the matrix. Every point moves, grid lines stay straight and evenly spaced, and the origin stays put." },
    { name: "columns", say: "i hat lands on the first column of the matrix, and j hat on the second. That is all the matrix records." },
  ];
  if (eig.length > 0) slots.push({ name: "eigen", say: eig.length === 1 ? "One line through the origin is only stretched, by " + fmt(eig[0]?.value ?? 0) + ": its arrows are eigenvectors." : "Two lines are only stretched, by " + fmt(eig[0]?.value ?? 0) + " and by " + fmt(eig[1]?.value ?? 0) + ": arrows on them are eigenvectors, and the stretches are the eigenvalues." });
  else if (d.eigen ?? true) slots.push({ name: "eigen", say: "No line through the origin stays where it was: this matrix has no real eigenvectors." });
  slots.push({ name: "area", say: "The unit square becomes a parallelogram of area " + fmt(Math.abs(det)) + (det < 0 ? ", flipped over: the determinant is " + fmt(det) + "." : ": the determinant is " + fmt(det) + ".") });
  const eigenSlot = slots.findIndex((s) => s.name === "eigen");
  const areaSlot = slots.length - 1;
  const span = R * 3;
  return explainScene({
    maker: "matrix",
    title: "A matrix moves the plane",
    description: "The grid of the plane is moved by the matrix with rows " + fmt(m[0][0]) + ", " + fmt(m[0][1]) + " and " + fmt(m[1][0]) + ", " + fmt(m[1][1]) + ". The basis vectors land on its columns" + (eig.length > 0 ? "; eigenvectors with eigenvalues " + eig.map((e) => fmt(e.value)).join(" and ") + " stay on their lines" : "") + "; the unit square's area becomes " + fmt(Math.abs(det)) + ".",
    slots,
    parts: MATRIX_PARTS,
    view,
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      const g = c.beat(0, 0, 0.8);
      drawGrid(c, box.x, box.y, 1, g);
      // In the eigen beat the move plays again, so the eigenvectors can be seen staying on their lines.
      const replay = eigenSlot < 0 ? 0 : c.beat(eigenSlot, 0, 0.45) - c.beat(eigenSlot, 0.45, 0.9);
      const t = c.beat(2, 0, 0.85) * (1 - replay);
      const mt = towards(m, t);
      for (let k = -span; k <= span; k += 1) {
        for (const [a, b, key] of [[[k, -span], [k, span], "v" + k], [[-span, k], [span, k], "h" + k]] as const) {
          const seg = clipSegment(apply(mt, a), apply(mt, b), box.x, box.y);
          pen.line(seg?.[0] ?? [0, 0], seg?.[1] ?? [0, 0], { color: c.hue("plane"), width: k === 0 ? 2.5 : 1.5, opacity: seg === null ? 0 : g * (k === 0 ? 1 : 0.7), key: c.key("grid." + key) });
        }
      }
      const sq = c.beat(areaSlot, 0, 0.5);
      const corners = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map((v) => apply(mt, v));
      pen.polygon(corners, { fill: c.hue("area"), fillOpacity: pen.theme.fills.strong, stroke: c.hue("area"), width: lw.stroke, opacity: sq, key: c.key("square") });
      const mid = apply(mt, [0.5, 0.5]);
      // On screen: the way from the origin to a point, and a label just past a point, away from the square's middle.
      const o = pen.map([0, 0]);
      const unitTo = (p: Vec2, from: Vec2): Vec2 => {
        const d: Vec2 = [p[0] - from[0], p[1] - from[1]];
        const n = Math.hypot(d[0], d[1]);
        return n > 1e-9 ? [d[0] / n, d[1] / n] : [1, 0];
      };
      const basis = c.beat(1, 0, 0.6);
      const I = apply(mt, [1, 0]);
      const J = apply(mt, [0, 1]);
      arrow(c, [0, 0], I, "i", { color: c.hue("i"), width: lw.highlight, fraction: basis });
      arrow(c, [0, 0], J, "j", { color: c.hue("j"), width: lw.highlight, fraction: basis });
      const cols = c.beat(3, 0, 0.6);
      c.label("\\mathbf{i}", I, "iname", { size: 22, offset: [14, 16], color: c.hue("i"), opacity: basis * (1 - cols) });
      c.label("\\mathbf{j}", J, "jname", { size: 22, offset: [-16, -10], color: c.hue("j"), opacity: basis * (1 - cols) });
      // Each column sits past its arrow's tip, on the arrow's own line, clear of the square and the other arrow.
      const past = (tip: Vec2, px: number): Vec2 => {
        const u = unitTo(pen.map(tip), o);
        return [u[0] * px, u[1] * px];
      };
      c.label(column(m[0][0], m[1][0]), I, "icol", { size: 18, offset: past(I, 30), color: c.hue("i"), opacity: cols });
      c.label(column(m[0][1], m[1][1]), J, "jcol", { size: 18, offset: past(J, 30), color: c.hue("j"), opacity: cols });
      c.screenLabel("A = " + bmatrix(m), [30, 50], "matrix", { align: "start", size: 24, color: c.role("ink"), opacity: c.beat(2, 0, 0.3) });
      // The determinant reads under the matrix, where no arrow crosses it; the shaded square shows what it measures.
      c.screenLabel("\\det A = " + fmt(det), [30, 50], "det", { align: "start", size: 22, color: c.role("ink"), opacity: c.beat(areaSlot, 0.3, 0.8) });
      if (eigenSlot >= 0) {
        const e = c.beat(eigenSlot, 0, 0.3);
        eig.forEach((ev, n) => {
          const line = clipSegment([-ev.vector[0] * span, -ev.vector[1] * span], [ev.vector[0] * span, ev.vector[1] * span], box.x, box.y);
          pen.line(line?.[0] ?? [0, 0], line?.[1] ?? [0, 0], { color: c.hue("eigen"), width: lw.stroke, dashed: true, opacity: line === null ? 0 : e, key: c.key("span" + n) });
          const v = apply(mt, ev.vector);
          arrow(c, [0, 0], v, "eig" + n, { color: c.hue("eigen"), width: lw.highlight, opacity: e });
          // Beside the arrow's tip, across its line and away from the square, so the dashed line stays clear.
          const along = unitTo(pen.map(v), o);
          let across: Vec2 = [-along[1], along[0]];
          const toMid = unitTo(pen.map(mid), pen.map(v));
          if (across[0] * toMid[0] + across[1] * toMid[1] > 0) across = [-across[0], -across[1]];
          c.label("\\lambda = " + fmt(ev.value), v, "lambda" + n, { size: 20, offset: [across[0] * 30 - along[0] * 10, across[1] * 30 - along[1] * 10], color: c.hue("eigen"), opacity: c.beat(eigenSlot, 0.5, 0.9) });
        });
      }
    },
  }, options);
}

// ---- vectors ----

export interface VectorsData {
  readonly a: Vec2;
  readonly b: Vec2;
  /** A number to scale a by at the end; none by default. */
  readonly scale?: number;
}

export const VECTORS_SCHEMA: Schema = S.obj({ a: S.pair(S.num(-8, 8)), b: S.pair(S.num(-8, 8)), scale: S.num(-4, 4) }, ["scale"]);
export const VECTORS_PARTS = { a: "a", b: "b", sum: "highlight", scaled: "d" } as const satisfies Record<string, ExplainRole>;

/** Two arrows added tip to tail, their sum, and one scaled by a number. */
export function makeVectors(data: VectorsData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<VectorsData>(VECTORS_SCHEMA, data);
  const { a, b } = d;
  if (Math.hypot(a[0], a[1]) < 1e-9) fail("data.a", "must not be the zero vector");
  if (Math.hypot(b[0], b[1]) < 1e-9) fail("data.b", "must not be the zero vector");
  const sum: Vec2 = [a[0] + b[0], a[1] + b[1]];
  const k = d.scale;
  const ka: Vec2 | null = k === undefined ? null : [a[0] * k, a[1] * k];
  const pts = [[0, 0], a, b, sum, ...(ka === null ? [] : [ka])] as const;
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  const pad = 1;
  const x: readonly [number, number] = [Math.min(...xs) - pad, Math.max(...xs) + pad];
  const y: readonly [number, number] = [Math.min(...ys) - pad, Math.max(...ys) + pad];
  const L = layoutOf(options);
  const view = fitView(x, y, { left: 60, top: 70, width: L.width - 120, height: L.height - 100 });
  // The grid and axes fill the stage, whatever the vectors.
  const grid = stageBox(view, { width: L.width, height: L.height });
  const slots: Slot[] = [
    { name: "a", say: "Here is a vector a: " + fmt(a[0]) + " across and " + fmt(a[1]) + " up." },
    { name: "b", say: "And a vector b: " + fmt(b[0]) + " across and " + fmt(b[1]) + " up." },
    { name: "tipToTail", say: "To add them, slide b so it starts where a ends." },
    { name: "sum", say: "The sum a plus b goes from the start of a to the end of b: " + fmt(sum[0]) + " across and " + fmt(sum[1]) + " up." },
  ];
  if (k !== undefined) slots.push({ name: "scale", say: "Scaling a by " + fmt(k) + " stretches it along its own line" + (k < 0 ? ", turning it round." : ".") });
  return explainScene({
    maker: "vectors",
    title: "Adding and scaling vectors",
    description: "Vector a is (" + fmt(a[0]) + ", " + fmt(a[1]) + ") and b is (" + fmt(b[0]) + ", " + fmt(b[1]) + "). Placed tip to tail they give a + b = (" + fmt(sum[0]) + ", " + fmt(sum[1]) + ")" + (ka === null ? "." : "; a scaled by " + fmt(k ?? 0) + " is (" + fmt(ka[0]) + ", " + fmt(ka[1]) + ")."),
    slots,
    parts: VECTORS_PARTS,
    view,
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      drawGrid(c, grid.x, grid.y, 1, c.beat(0, 0, 0.3));
      pen.line([grid.x[0], 0], [grid.x[1], 0], { color: c.role("axis"), width: lw.axis, opacity: c.beat(0, 0, 0.3), key: c.key("ax") });
      pen.line([0, grid.y[0]], [0, grid.y[1]], { color: c.role("axis"), width: lw.axis, opacity: c.beat(0, 0, 0.3), key: c.key("ay") });
      const fa = c.beat(0, 0.1, 0.7);
      arrow(c, [0, 0], a, "a", { color: c.hue("a"), fraction: fa });
      c.label("\\mathbf{a}", [a[0] / 2, a[1] / 2], "aname", { size: 24, offset: [-14, -14], color: c.hue("a"), opacity: c.beat(0, 0.5, 1) });
      const fb = c.beat(1, 0, 0.6);
      arrow(c, [0, 0], b, "b", { color: c.hue("b"), fraction: fb, opacity: 1 - 0.5 * c.beat(2, 0, 0.5) });
      c.label("\\mathbf{b}", [b[0] / 2, b[1] / 2], "bname", { size: 24, offset: [14, 14], color: c.hue("b"), opacity: c.beat(1, 0.4, 1) });
      const slide = c.beat(2, 0, 0.8);
      const from: Vec2 = [a[0] * slide, a[1] * slide];
      arrow(c, from, [from[0] + b[0], from[1] + b[1]], "bmoved", { color: c.hue("b"), opacity: c.beat(2, 0, 0.1), dashed: true });
      const fs = c.beat(3, 0, 0.6);
      arrow(c, [0, 0], sum, "sum", { color: c.hue("sum"), width: lw.highlight, fraction: fs });
      c.label("\\mathbf{a} + \\mathbf{b}", sum, "sumname", { size: 24, align: "start", offset: [12, -12], color: c.hue("sum"), opacity: c.beat(3, 0.4, 1) });
      c.label("(" + fmt(sum[0]) + ", " + fmt(sum[1]) + ")", sum, "sumvalue", { size: 18, align: "start", offset: [12, 14], color: c.hue("sum"), opacity: c.beat(3, 0.6, 1) });
      if (ka !== null && k !== undefined) {
        const s = c.beat(4, 0, 0.7);
        const tip: Vec2 = [a[0] * (1 + (k - 1) * s), a[1] * (1 + (k - 1) * s)];
        arrow(c, [0, 0], tip, "scaled", { color: c.hue("scaled"), width: lw.highlight, opacity: c.beat(4, 0, 0.1) });
        c.label(fmt(k) + "\\mathbf{a}", tip, "scaledname", { size: 22, align: "start", offset: [12, 12], color: c.hue("scaled"), opacity: c.beat(4, 0.5, 1) });
      }
    },
  }, options);
}
