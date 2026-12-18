/**
 * Polylines with sharp corners: corners from ShortStraw, then one total-least-squares line per side,
 * and each corner placed where neighbouring sides meet, so a wobbly side does not bend the corner.
 */
import { distance, type Point } from "../geometry.ts";
import { findCorners } from "./corners.ts";
import { fitLine } from "./fit.ts";
import type { PolylineName, PolylineShape } from "./types.ts";

interface Line {
  readonly p: Point;
  readonly u: Point;
}

function lineOf(points: readonly Point[]): Line | undefined {
  const fit = fitLine(points);
  if (!fit) return undefined;
  const len = distance(fit.from, fit.to);
  return { p: fit.from, u: { x: (fit.to.x - fit.from.x) / len, y: (fit.to.y - fit.from.y) / len } };
}

function intersect(a: Line, b: Line): Point | undefined {
  const den = a.u.x * b.u.y - a.u.y * b.u.x;
  // Sides within about 6 degrees of parallel have no useful crossing.
  if (Math.abs(den) < 0.1) return undefined;
  const t = ((b.p.x - a.p.x) * b.u.y - (b.p.y - a.p.y) * b.u.x) / den;
  return { x: a.p.x + a.u.x * t, y: a.p.y + a.u.y * t };
}

function project(p: Point, l: Line): Point {
  const t = (p.x - l.p.x) * l.u.x + (p.y - l.p.y) * l.u.y;
  return { x: l.p.x + l.u.x * t, y: l.p.y + l.u.y * t };
}

/** Within this of a right angle, a closed four-sided shape is taken as a rectangle. */
const RIGHT_ANGLE_SLACK = (20 * Math.PI) / 180;

function cornerAngle(a: Point, b: Point, c: Point): number {
  const v1 = Math.atan2(a.y - b.y, a.x - b.x);
  const v2 = Math.atan2(c.y - b.y, c.x - b.x);
  let d = Math.abs(v1 - v2);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

/** The rectangle nearest four corners, keeping their order and the mean direction of their sides. */
export function regularRectangle(points: readonly Point[]): Point[] {
  // The mean of the side directions, taken mod 90 degrees by working with four times the angle.
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % 4]!;
    const th = Math.atan2(b.y - a.y, b.x - a.x);
    const w = distance(a, b);
    sx += w * Math.cos(4 * th);
    sy += w * Math.sin(4 * th);
  }
  const theta = Math.atan2(sy, sx) / 4;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const local = points.map((p) => ({ x: p.x * c + p.y * s, y: -p.x * s + p.y * c }));
  const xs = local.map((p) => p.x).sort((a, b) => a - b);
  const ys = local.map((p) => p.y).sort((a, b) => a - b);
  const left = (xs[0]! + xs[1]!) / 2;
  const right = (xs[2]! + xs[3]!) / 2;
  const top = (ys[0]! + ys[1]!) / 2;
  const bottom = (ys[2]! + ys[3]!) / 2;
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  return local.map((p) => {
    const x = p.x < cx ? left : right;
    const y = p.y < cy ? top : bottom;
    return { x: x * c - y * s, y: x * s + y * c };
  });
}

/**
 * The polyline through the corners of evenly spaced points, or undefined when there is no sharp
 * corner (that is a line or a smooth shape). `closed` joins the last side to the first.
 */
export function fitPolyline(points: readonly Point[], options: { minTurn: number; closed: boolean }): PolylineShape | undefined {
  const corners = findCorners(points, { minTurn: options.minTurn }).map((c) => c.index);
  if (corners.length === 0) return undefined;
  const cuts = [0, ...corners, points.length - 1];
  const sides: Point[][] = [];
  for (let i = 1; i < cuts.length; i++) sides.push(points.slice(cuts[i - 1]!, cuts[i]! + 1));
  if (options.closed) {
    if (sides.length < 3) return undefined;
    const first = lineOf(sides[0]!);
    const lastLine = lineOf(sides[sides.length - 1]!);
    if (!first || !lastLine) return undefined;
    const across = Math.abs(Math.asin(Math.max(-1, Math.min(1, first.u.x * lastLine.u.y - first.u.y * lastLine.u.x))));
    // Unless the pen started at a corner, it started and ended on the same side: join the halves.
    if (across < options.minTurn) {
      const last = sides.pop()!;
      sides[0] = [...last, ...sides[0]!];
    }
    if (sides.length < 3) return undefined;
  }
  const lines: Line[] = [];
  for (const side of sides) {
    const l = lineOf(side);
    if (!l) return undefined;
    lines.push(l);
  }
  const vertex = (i: number, j: number, fallback: Point): Point => intersect(lines[i]!, lines[j]!) ?? fallback;
  let out: Point[];
  if (options.closed) {
    out = lines.map((_, i) => vertex((i - 1 + lines.length) % lines.length, i, sides[i]![0]!));
  } else {
    out = [project(points[0]!, lines[0]!)];
    for (let i = 1; i < lines.length; i++) out.push(vertex(i - 1, i, points[cuts[i]!]!));
    out.push(project(points[points.length - 1]!, lines[lines.length - 1]!));
  }
  let name: PolylineName = "open";
  if (options.closed) {
    name = out.length === 3 ? "triangle" : "polygon";
    if (out.length === 4) {
      const square = out.every((p, i) => Math.abs(cornerAngle(out[(i + 3) % 4]!, p, out[(i + 1) % 4]!) - Math.PI / 2) < RIGHT_ANGLE_SLACK);
      if (square) {
        out = regularRectangle(out);
        name = "rectangle";
      }
    }
  }
  return { kind: "polyline", points: out, closed: options.closed, name };
}
