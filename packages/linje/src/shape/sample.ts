/** Points along a shape, and point-to-path distances: what the fits measure and the clean ink is drawn from. */
import { distance, pathLength, type Point } from "../geometry.ts";
import type { CubicSegment, Shape } from "./types.ts";

export function bezierPoint(s: CubicSegment, u: number): Point {
  const v = 1 - u;
  const a = v * v * v;
  const b = 3 * v * v * u;
  const c = 3 * v * u * u;
  const d = u * u * u;
  return { x: a * s.p0.x + b * s.c1.x + c * s.c2.x + d * s.p1.x, y: a * s.p0.y + b * s.c1.y + c * s.c2.y + d * s.p1.y };
}

function ellipsePoint(center: Point, rx: number, ry: number, rotation: number, t: number): Point {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const x = rx * Math.cos(t);
  const y = ry * Math.sin(t);
  return { x: center.x + x * c - y * s, y: center.y + x * s + y * c };
}

/** Ramanujan's second approximation of an ellipse's perimeter; well within a point for any hand-drawn size. */
function ellipsePerimeter(rx: number, ry: number): number {
  const h = ((rx - ry) / (rx + ry)) ** 2;
  return Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

function steps(length: number, spacing: number): number {
  return Math.max(1, Math.min(20_000, Math.ceil(length / spacing)));
}

/**
 * Points along the shape about `spacing` apart, in the order the pen drew it. Corners of a
 * polyline are always points, so the ink keeps them sharp; a closed shape ends where it began.
 */
export function shapePoints(shape: Shape, options: { spacing: number }): Point[] {
  const spacing = Math.max(1e-3, options.spacing);
  switch (shape.kind) {
    case "line": {
      const n = steps(distance(shape.from, shape.to), spacing);
      return Array.from({ length: n + 1 }, (_, i) => lerpPoint(shape.from, shape.to, i / n));
    }
    case "polyline": {
      const corners = shape.closed && shape.points.length > 0 ? [...shape.points, shape.points[0]!] : [...shape.points];
      const out: Point[] = corners.length > 0 ? [corners[0]!] : [];
      for (let i = 1; i < corners.length; i++) {
        const a = corners[i - 1]!;
        const b = corners[i]!;
        const n = steps(distance(a, b), spacing);
        for (let k = 1; k <= n; k++) out.push(lerpPoint(a, b, k / n));
      }
      return out;
    }
    case "ellipse": {
      const n = Math.max(8, steps(ellipsePerimeter(shape.rx, shape.ry), spacing));
      return Array.from({ length: n + 1 }, (_, i) =>
        ellipsePoint(shape.center, shape.rx, shape.ry, shape.rotation, shape.start + (shape.direction * 2 * Math.PI * i) / n),
      );
    }
    case "arc": {
      const n = Math.max(2, steps(Math.abs(shape.sweep) * shape.radius, spacing));
      return Array.from({ length: n + 1 }, (_, i) =>
        ellipsePoint(shape.center, shape.radius, shape.radius, 0, shape.start + (shape.sweep * i) / n),
      );
    }
    case "curve": {
      const out: Point[] = [];
      shape.segments.forEach((seg, j) => {
        const rough = distance(seg.p0, seg.c1) + distance(seg.c1, seg.c2) + distance(seg.c2, seg.p1);
        const n = Math.max(2, steps(rough, spacing));
        for (let k = j === 0 ? 0 : 1; k <= n; k++) out.push(bezierPoint(seg, k / n));
      });
      return out;
    }
  }
}

export function lerpPoint(a: Point, b: Point, u: number): Point {
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** `count` points evenly spaced along the polyline, both ends kept. */
export function resamplePoints(points: readonly Point[], count: number): Point[] {
  const first = points[0];
  if (first === undefined) return [];
  const total = pathLength(points);
  if (total === 0 || count < 2) return [first];
  const step = total / (count - 1);
  const out: Point[] = [first];
  let target = step;
  let walked = 0;
  for (let i = 1; i < points.length && out.length < count - 1; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const seg = distance(a, b);
    while (seg > 0 && walked + seg >= target && out.length < count - 1) {
      out.push(lerpPoint(a, b, (target - walked) / seg));
      target += step;
    }
    walked += seg;
  }
  out.push(points[points.length - 1]!);
  return out;
}

export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return distance(p, a);
  const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy));
}

/** The shortest distance from p to the polyline. */
export function polylineDistance(p: Point, line: readonly Point[]): number {
  if (line.length === 1) return distance(p, line[0]!);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const d = segmentDistance(p, line[i - 1]!, line[i]!);
    if (d < best) best = d;
  }
  return best;
}

/**
 * How far apart two paths are, measured both ways: every point of each to the other path. Both
 * ways matter: a short arc lies close to a big ellipse, but the ellipse does not lie close to it.
 */
export function pathGap(a: readonly Point[], b: readonly Point[]): { rms: number; max: number } {
  let sum = 0;
  let max = 0;
  const one = (from: readonly Point[], to: readonly Point[]): number => {
    let s = 0;
    for (const p of from) {
      const d = polylineDistance(p, to);
      s += d * d;
      if (d > max) max = d;
    }
    return from.length === 0 ? 0 : s / from.length;
  };
  sum = (one(a, b) + one(b, a)) / 2;
  return { rms: Math.sqrt(sum), max };
}
