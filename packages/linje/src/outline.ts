/** Path output: the filled outline of a stroke, and a cheap centre line. */
import type { Point } from "./geometry.ts";

export interface OutlineInput {
  readonly points: readonly Point[];
  /** One half-width per point. */
  readonly halfWidths: readonly number[];
}

function arc(options: { center: Point; radius: number; from: number; sweep: number; out: Point[] }): void {
  const { center, radius, from, sweep, out } = options;
  // About one point per unit of arc keeps big caps round and small ones cheap.
  // An even count puts a vertex at the middle of the arc, the tip of a cap.
  const steps = 2 * Math.min(16, Math.max(2, Math.ceil((Math.abs(sweep) * radius) / 2)));
  for (let k = 0; k <= steps; k++) {
    const a = from + (sweep * k) / steps;
    out.push({ x: center.x + Math.cos(a) * radius, y: center.y + Math.sin(a) * radius });
  }
}

function turn(from: number, to: number): number {
  let d = to - from;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/** Joins sharper than this get a round arc on their outer side. */
const ROUND_JOIN = Math.PI / 8;

/**
 * The closed outline polygon of a variable-width line, with round caps and round joins.
 * Tight curves can make the inner side fold over itself; fill with the nonzero rule (the
 * default for SVG and canvas) and the fold is covered.
 */
export function outlinePolygon(input: OutlineInput): Point[] {
  const pts: Point[] = [];
  const widths: number[] = [];
  input.points.forEach((p, i) => {
    const prev = pts[pts.length - 1];
    const w = input.halfWidths[i] ?? input.halfWidths[input.halfWidths.length - 1] ?? 1;
    if (prev !== undefined && prev.x === p.x && prev.y === p.y) {
      widths[widths.length - 1] = Math.max(widths[widths.length - 1]!, w);
      return;
    }
    pts.push(p);
    widths.push(w);
  });
  const n = pts.length;
  if (n === 0) return [];
  if (n === 1) {
    const out: Point[] = [];
    arc({ center: pts[0]!, radius: widths[0]!, from: 0, sweep: 2 * Math.PI, out });
    out.pop();
    return out;
  }
  const dir: number[] = [];
  for (let i = 0; i < n - 1; i++) dir.push(Math.atan2(pts[i + 1]!.y - pts[i]!.y, pts[i + 1]!.x - pts[i]!.x));
  const left: Point[] = [];
  const right: Point[] = [];
  const offset = (p: Point, angle: number, r: number): Point => ({
    x: p.x + Math.cos(angle) * r,
    y: p.y + Math.sin(angle) * r,
  });
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    const w = widths[i]!;
    const din = dir[Math.max(0, i - 1)]!;
    const dout = dir[Math.min(n - 2, i)]!;
    const d = turn(din, dout);
    if (i > 0 && i < n - 1 && Math.abs(d) > ROUND_JOIN) {
      // Turning toward the left side (d > 0) puts the outer corner on the right side.
      const outer = d > 0 ? right : left;
      const inner = d > 0 ? left : right;
      const side = d > 0 ? -Math.PI / 2 : Math.PI / 2;
      arc({ center: p, radius: w, from: din + side, sweep: d, out: outer });
      inner.push(offset(p, din + d / 2 - side, w / Math.max(Math.cos(d / 2), 0.5)));
    } else {
      const mid = din + d / 2;
      left.push(offset(p, mid + Math.PI / 2, w));
      right.push(offset(p, mid - Math.PI / 2, w));
    }
  }
  const out: Point[] = [...left];
  const end = dir[n - 2]!;
  arc({ center: pts[n - 1]!, radius: widths[n - 1]!, from: end + Math.PI / 2, sweep: -Math.PI, out });
  for (let i = right.length - 1; i >= 0; i--) out.push(right[i]!);
  const start = dir[0]!;
  arc({ center: pts[0]!, radius: widths[0]!, from: start - Math.PI / 2, sweep: -Math.PI, out });
  return out;
}

function fmt(v: number, precision: number): string {
  const f = 10 ** precision;
  return String(Math.round(v * f) / f + 0);
}

/**
 * A closed polygon as one smooth SVG path: quadratic curves through the edge midpoints, with
 * each vertex as the control point. Works in <path d> and in `new Path2D(d)`.
 */
export function polygonToPath(points: readonly Point[], options: { precision?: number } = {}): string {
  const precision = options.precision ?? 2;
  const n = points.length;
  if (n === 0) return "";
  const c = (p: Point): string => `${fmt(p.x, precision)} ${fmt(p.y, precision)}`;
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (n < 3) return `M${points.map(c).join("L")}Z`;
  const parts = [`M${c(mid(points[n - 1]!, points[0]!))}`];
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % n]!;
    parts.push(`Q${c(p)} ${c(mid(p, q))}`);
  }
  parts.push("Z");
  return parts.join("");
}

/**
 * Where an outline changed from one frame to the next, as a box in its own units; null when it did
 * not change at all. An outline grows and changes at its end: its front (the left side) and its back
 * (the right side coming home, and the start cap) stay as they were. The box holds every vertex
 * from two before the first changed one at the front to two after the last changed one at the back,
 * in both outlines; a curve of polygonToPath lies within its vertex and the two beside it, so every
 * curve that changed lies inside. `undefined` when the change reaches the closing point: draw it all.
 */
export function polygonChange(before: readonly Point[], after: readonly Point[]): { minX: number; minY: number; maxX: number; maxY: number } | null | undefined {
  const nb = before.length;
  const na = after.length;
  const same = (p: Point, q: Point): boolean => p.x === q.x && p.y === q.y;
  let front = 0;
  while (front < nb && front < na && same(before[front]!, after[front]!)) front++;
  if (front === nb && front === na) return null;
  let back = 0;
  while (back < nb - front && back < na - front && same(before[nb - 1 - back]!, after[na - 1 - back]!)) back++;
  // The path starts between the last vertex and the first: a change within two of either end moves it.
  if (front < 2 || back < 2 || nb < 3 || na < 3) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [pts, n] of [[before, nb], [after, na]] as const) {
    for (let i = front - 2; i <= n - 1 - back + 2; i++) {
      const p = pts[i]!;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  return { minX, minY, maxX, maxY };
}

/**
 * polygonToPath's path as numbers, for a page that builds a Path2D every frame without writing and
 * parsing text: the start point, then each quadratic curve's control and end point, all rounded as
 * polygonToPath rounds them, so the two paths are the same. `kind` "line" (fewer than three points)
 * means straight lines through the points.
 */
export function outlineCommands(points: readonly Point[], options: { precision?: number } = {}): { readonly kind: "curve" | "line"; readonly xy: number[] } {
  const f = 10 ** (options.precision ?? 2);
  const r = (v: number): number => Math.round(v * f) / f + 0;
  const n = points.length;
  const xy: number[] = [];
  if (n === 0) return { kind: "line", xy };
  if (n < 3) {
    for (const p of points) xy.push(r(p.x), r(p.y));
    return { kind: "line", xy };
  }
  const last = points[n - 1]!;
  const first = points[0]!;
  xy.push(r((last.x + first.x) / 2), r((last.y + first.y) / 2));
  for (let i = 0; i < n; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % n]!;
    xy.push(r(p.x), r(p.y), r((p.x + q.x) / 2), r((p.y + q.y) / 2));
  }
  return { kind: "curve", xy };
}

/** The filled outline of a variable-width line as one closed SVG path string. */
export function outlinePath(input: OutlineInput & { precision?: number }): string {
  const precision = input.precision ?? 2;
  return polygonToPath(outlinePolygon(input), { precision });
}

/** An open, smoothed centre line for quick previews; draw it with a stroke, not a fill. */
export function centerlinePath(points: readonly Point[], options: { precision?: number } = {}): string {
  const precision = options.precision ?? 2;
  const n = points.length;
  if (n === 0) return "";
  const c = (p: Point): string => `${fmt(p.x, precision)} ${fmt(p.y, precision)}`;
  const first = points[0]!;
  if (n === 1) return `M${c(first)}L${c(first)}`;
  if (n === 2) return `M${c(first)}L${c(points[1]!)}`;
  const parts = [`M${c(first)}`];
  for (let i = 1; i < n - 1; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    parts.push(`Q${c(p)} ${c({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })}`);
  }
  parts.push(`L${c(points[n - 1]!)}`);
  return parts.join("");
}
