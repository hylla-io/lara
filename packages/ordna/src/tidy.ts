/**
 * Tidy by rule: "make this neater" with no model. Simple geometric tests, one stroke at a time:
 * a near-straight stroke is a line (snapped level or upright when it is nearly so), a near-closed
 * stroke that hugs its box is a rectangle, one that keeps an even distance from its middle is an
 * ellipse, other closed ones are polygons, a stroke on one circle is an arc, a few straight runs
 * a polyline. Then a line with a small V (one stroke, or two short barbs) at an end is an arrow.
 * The result is the same tidy action a model sends, so it goes through apply like any turn.
 * Strokes it cannot read are left as ink, uncovered.
 *
 * linje has a fuller recogniser (shape/recognise.ts, hold-to-clean-up); this one is deliberately
 * small and has no dependency, so ordna stays its own library.
 */
import { inkGroups } from "./cluster.ts";
import { boxOfXy, type Pt, type Rect, round2, union } from "./geometry.ts";
import type { ActionOf } from "./vocabulary.ts";
import { parseRef } from "./vocabulary.ts";
import type { NeatShape, PageView, StrokeIn } from "./view.ts";

const dist = (a: Pt, b: Pt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function pointsOf(xy: readonly number[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < xy.length; i += 2) out.push([xy[i]!, xy[i + 1]!]);
  return out;
}

export function pathLength(points: readonly Pt[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += dist(points[i - 1]!, points[i]!);
  return n;
}

/** The distance from p to the line through a and b (to a when a = b). */
function lineDistance(p: Pt, a: Pt, b: Pt): number {
  const l = dist(a, b);
  if (l === 0) return dist(p, a);
  return Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l;
}

/** Douglas-Peucker: the points that keep the path within eps. */
export function simplify(points: readonly Pt[], eps: number): Pt[] {
  if (points.length < 3) return [...points];
  let worst = 0;
  let at = 0;
  const a = points[0]!;
  const b = points[points.length - 1]!;
  for (let i = 1; i < points.length - 1; i++) {
    const d = lineDistance(points[i]!, a, b);
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= eps) return [a, b];
  return [...simplify(points.slice(0, at + 1), eps).slice(0, -1), ...simplify(points.slice(at), eps)];
}

export interface RuleOptions {
  /** A line may stray this share of its length from straight. */
  readonly lineStray?: number;
  /** A closed stroke ends within this share of its box's diagonal of where it began. */
  readonly closeGap?: number;
  /** Snap a line within this many degrees of level or upright. */
  readonly snapDegrees?: number;
}
const DEFAULTS: Required<RuleOptions> = { lineStray: 0.04, closeGap: 0.2, snapDegrees: 6 };

const r2 = (p: Pt): Pt => [round2(p[0]), round2(p[1])];

function snapLine(a: Pt, b: Pt, degrees: number): [Pt, Pt] {
  const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const level = Math.min(Math.abs(ang), Math.abs(180 - Math.abs(ang)));
  const upright = Math.abs(90 - Math.abs(ang));
  if (level <= degrees) {
    const h = Math.abs(b[0] - a[0]) / 2;
    const s = Math.sign(b[0] - a[0]) || 1;
    return [[m[0] - s * h, m[1]], [m[0] + s * h, m[1]]];
  }
  if (upright <= degrees) {
    const h = Math.abs(b[1] - a[1]) / 2;
    const s = Math.sign(b[1] - a[1]) || 1;
    return [[m[0], m[1] - s * h], [m[0], m[1] + s * h]];
  }
  return [a, b];
}

/** The circle through three points; null when they are in a line. */
function circleOf(a: Pt, b: Pt, c: Pt): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const s = (p: Pt) => p[0] * p[0] + p[1] * p[1];
  const cx = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
  const cy = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
  return { cx, cy, r: dist(a, [cx, cy]) };
}

/** What one stroke is, by rule; null when it is none of the shapes (writing, a squiggle, a dot). */
export function recognise(xy: readonly number[], options: RuleOptions = {}): NeatShape | null {
  const o = { ...DEFAULTS, ...options };
  const pts = pointsOf(xy);
  if (pts.length < 2) return null;
  const box = boxOfXy(xy)!;
  const diag = Math.hypot(box.w, box.h);
  const L = pathLength(pts);
  if (L < 4 || diag < 3) return null;
  const a = pts[0]!;
  const b = pts[pts.length - 1]!;
  const chord = dist(a, b);
  // A line: the ends far apart for the path's length, and no point far from the chord.
  const stray = Math.max(...pts.map((p) => lineDistance(p, a, b)));
  if (chord >= 0.9 * L && stray <= Math.max(1.5, o.lineStray * L)) {
    const [p, q] = snapLine(a, b, o.snapDegrees);
    return { k: "line", a: r2(p), b: r2(q) };
  }
  const closed = chord <= o.closeGap * diag && L >= 2 * diag;
  if (closed) {
    const short = Math.min(box.w, box.h);
    if (short > 2) {
      // A rectangle: every point close to an edge of the box.
      const edge = pts.map((p) => Math.min(p[0] - box.x, box.x + box.w - p[0], p[1] - box.y, box.y + box.h - p[1]));
      const meanEdge = edge.reduce((s, e) => s + e, 0) / edge.length;
      if (meanEdge <= 0.035 * short && Math.max(...edge) <= 0.15 * short) return { k: "rect", x: round2(box.x), y: round2(box.y), w: round2(box.w), h: round2(box.h) };
      // An ellipse: every point near radius 1 once the box is made a unit circle.
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const off = pts.map((p) => Math.abs(Math.hypot((p[0] - cx) / (box.w / 2), (p[1] - cy) / (box.h / 2)) - 1));
      const meanOff = off.reduce((s, e) => s + e, 0) / off.length;
      if (meanOff <= 0.08 && Math.max(...off) <= 0.25) {
        let rx = box.w / 2;
        let ry = box.h / 2;
        if (Math.abs(rx - ry) <= 0.1 * Math.max(rx, ry)) rx = ry = (rx + ry) / 2;
        return { k: "ellipse", cx: round2(cx), cy: round2(cy), rx: round2(rx), ry: round2(ry), rotation: 0 };
      }
    }
    const corners = simplify(pts, Math.max(1.5, 0.05 * diag));
    // The last point closes onto the first: drop it.
    const ring = corners.length > 1 && dist(corners[0]!, corners[corners.length - 1]!) <= o.closeGap * diag ? corners.slice(0, -1) : corners;
    if (ring.length >= 3 && ring.length <= 8) return { k: "polyline", points: ring.map(r2), closed: true };
    return null;
  }
  // An arc: every point near the circle through the start, the middle and the end.
  const mid = pts[Math.floor(pts.length / 2)]!;
  const c = circleOf(a, mid, b);
  if (c !== null && c.r < 4 * diag) {
    const off = pts.map((p) => Math.abs(dist(p, [c.cx, c.cy]) - c.r) / c.r);
    if (off.reduce((s, e) => s + e, 0) / off.length <= 0.05 && Math.max(...off) <= 0.15) {
      const start = Math.atan2(a[1] - c.cy, a[0] - c.cx);
      // The sweep, summed step by step so it keeps its turn (and can pass a half turn).
      let sweep = 0;
      for (let i = 1; i < pts.length; i++) {
        let d = Math.atan2(pts[i]![1] - c.cy, pts[i]![0] - c.cx) - Math.atan2(pts[i - 1]![1] - c.cy, pts[i - 1]![0] - c.cx);
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        sweep += d;
      }
      return { k: "arc", cx: round2(c.cx), cy: round2(c.cy), r: round2(c.r), start: round2(start), sweep: round2(sweep) };
    }
  }
  const runs = simplify(pts, Math.max(1.5, 0.05 * diag));
  if (runs.length >= 3 && runs.length <= 6) return { k: "polyline", points: runs.map(r2), closed: false };
  return null;
}

interface Read {
  readonly id: string;
  shape: NeatShape;
  used: boolean;
}

/** The two arms of a head at end e of a shaft running toward other, or null. */
function armsAt(e: Pt, other: Pt, shaftLength: number, candidates: Read[]): Read[] | null {
  const tol = Math.max(6, 0.15 * shaftLength);
  const back = Math.atan2(other[1] - e[1], other[0] - e[0]);
  const fits = (from: Pt, to: Pt): boolean => {
    const len = dist(from, to);
    if (len === 0 || len > 0.6 * shaftLength) return false;
    let d = Math.abs(Math.atan2(to[1] - from[1], to[0] - from[0]) - back);
    if (d > Math.PI) d = 2 * Math.PI - d;
    return d >= (10 * Math.PI) / 180 && d <= (75 * Math.PI) / 180;
  };
  // One V stroke: three points, its middle at the end.
  for (const c of candidates) {
    if (c.used || c.shape.k !== "polyline" || c.shape.closed || c.shape.points.length !== 3) continue;
    const [p, apex, q] = c.shape.points as [Pt, Pt, Pt];
    if (dist(apex, e) <= tol && fits(apex, p) && fits(apex, q)) return [c];
  }
  // Two barbs: short lines with one end at the end.
  const barbs: Read[] = [];
  for (const c of candidates) {
    if (c.used || c.shape.k !== "line") continue;
    const { a, b } = c.shape;
    if ((dist(a, e) <= tol && fits(a, b)) || (dist(b, e) <= tol && fits(b, a))) barbs.push(c);
    if (barbs.length === 2) return barbs;
  }
  return null;
}

export interface RuleTidy {
  readonly shapes: readonly NeatShape[];
  /** The strokes the shapes stand for. */
  readonly covered: readonly string[];
  /** Strokes no rule read: they stay as ink. */
  readonly left: readonly string[];
}

/** Reads strokes by rule into shapes, arrows joined. Pure. */
export function tidyStrokes(strokes: readonly StrokeIn[], options: RuleOptions = {}): RuleTidy {
  const read: Read[] = [];
  const left: string[] = [];
  for (const s of strokes) {
    const shape = recognise(s.xy, options);
    if (shape === null) left.push(s.id);
    else read.push({ id: s.id, shape, used: false });
  }
  // Longest lines first, so a barb is not taken for a shaft.
  const lines = read.filter((r) => r.shape.k === "line").sort((p, q) => lineLength(q.shape) - lineLength(p.shape));
  const shapes: NeatShape[] = [];
  const covered: string[] = [];
  for (const l of lines) {
    if (l.used || l.shape.k !== "line") continue;
    const { a, b } = l.shape;
    const len = dist(a, b);
    l.used = true;
    const others = read.filter((r) => r !== l);
    const atB = armsAt(b, a, len, others);
    for (const h of atB ?? []) h.used = true;
    const atA = armsAt(a, b, len, others);
    for (const h of atA ?? []) h.used = true;
    if (atA === null && atB === null) {
      shapes.push(l.shape);
      covered.push(l.id);
      continue;
    }
    const heads = atA !== null && atB !== null ? "both" : "end";
    const [from, to] = atB !== null ? [a, b] : [b, a];
    shapes.push({ k: "arrow", a: from, b: to, heads });
    covered.push(l.id, ...(atA ?? []).map((h) => h.id), ...(atB ?? []).map((h) => h.id));
  }
  for (const r of read) {
    if (r.used) continue;
    r.used = true;
    shapes.push(r.shape);
    covered.push(r.id);
  }
  return { shapes, covered, left };
}

function lineLength(s: NeatShape): number {
  return s.k === "line" ? dist(s.a, s.b) : 0;
}

/**
 * The tidy action for a section or ink group by rule, or null when no stroke reads as a shape or
 * the target is not on the page. The turn it goes in names model "rule".
 */
export function tidyByRule(view: PageView, target: string, options: RuleOptions = {}): { action: ActionOf<"tidy">; tidy: RuleTidy } | null {
  const r = parseRef(target);
  if (r === null) return null;
  let ids: readonly string[] = [];
  if (r.kind === "section") ids = view.regions.find((x) => x.id === r.id)?.strokeIds ?? [];
  else if (r.kind === "group") ids = inkGroups(view).find((g) => g.id === r.id)?.strokeIds ?? [];
  else return null;
  const strokes = view.strokes.filter((s) => ids.includes(s.id));
  const tidy = tidyStrokes(strokes, options);
  if (tidy.shapes.length === 0) return null;
  return { action: { do: "tidy", target, shapes: tidy.shapes as ActionOf<"tidy">["shapes"], labels: [] }, tidy };
}

/** The box of the shapes, for tests and the sheet. */
export function shapesBox(shapes: readonly NeatShape[]): Rect | null {
  return union(
    shapes.map((s) => {
      switch (s.k) {
        case "line":
        case "arrow":
          return boxOfXy([s.a[0], s.a[1], s.b[0], s.b[1]]);
        case "polyline":
          return boxOfXy(s.points.flatMap((p) => [p[0], p[1]]));
        case "rect":
          return { x: s.x, y: s.y, w: s.w, h: s.h };
        case "ellipse":
          return { x: s.cx - s.rx, y: s.cy - s.ry, w: 2 * s.rx, h: 2 * s.ry };
        case "arc":
          return { x: s.cx - s.r, y: s.cy - s.r, w: 2 * s.r, h: 2 * s.r };
      }
    }),
  );
}
