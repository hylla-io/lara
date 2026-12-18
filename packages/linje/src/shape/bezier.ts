/**
 * Smooth curves by P. J. Schneider, "An Algorithm for Automatically Fitting Digitized Curves"
 * (Graphics Gems, 1990): chord-length parameters, a least-squares cubic with fixed end tangents,
 * Newton-Raphson reparameterisation, and a split at the worst point when one cubic is not enough.
 */
import { distance, type Point } from "../geometry.ts";
import { bezierPoint } from "./sample.ts";
import type { CubicSegment, CurveShape } from "./types.ts";

type V = Point;
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const scale = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V): number => a.x * b.x + a.y * b.y;
const unit = (a: V): V => {
  const l = Math.hypot(a.x, a.y);
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};

/** Tangents from a few points in, so one jittery sample does not swing the end of the curve. */
const REACH = 3;

function leftTangent(p: readonly V[], first: number, last: number): V {
  return unit(sub(p[Math.min(last, first + REACH)]!, p[first]!));
}

function rightTangent(p: readonly V[], first: number, last: number): V {
  return unit(sub(p[Math.max(first, last - REACH)]!, p[last]!));
}

function centerTangent(p: readonly V[], i: number): V {
  return unit(sub(p[Math.max(0, i - REACH)]!, p[Math.min(p.length - 1, i + REACH)]!));
}

function chordParams(p: readonly V[], first: number, last: number): number[] {
  const u = [0];
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1]! + distance(p[i]!, p[i - 1]!));
  const total = u[u.length - 1]! || 1;
  return u.map((v) => v / total);
}

function generate(p: readonly V[], first: number, last: number, u: readonly number[], t1: V, t2: V): CubicSegment {
  const p0 = p[first]!;
  const p3 = p[last]!;
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
  for (let i = 0; i < u.length; i++) {
    const t = u[i]!;
    const b0 = (1 - t) ** 3;
    const b1 = 3 * t * (1 - t) ** 2;
    const b2 = 3 * t * t * (1 - t);
    const b3 = t ** 3;
    const a1 = scale(t1, b1);
    const a2 = scale(t2, b2);
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    const tmp = sub(p[first + i]!, add(scale(p0, b0 + b1), scale(p3, b2 + b3)));
    x0 += dot(a1, tmp);
    x1 += dot(a2, tmp);
  }
  const det = c00 * c11 - c01 * c01;
  let alpha1 = det === 0 ? 0 : (x0 * c11 - x1 * c01) / det;
  let alpha2 = det === 0 ? 0 : (c00 * x1 - c01 * x0) / det;
  const seg = distance(p0, p3);
  const eps = 1e-6 * seg;
  if (alpha1 < eps || alpha2 < eps) {
    // Schneider's fallback: the Wu-Barsky heuristic of a third of the chord along each tangent.
    alpha1 = alpha2 = seg / 3;
  }
  return { p0, c1: add(p0, scale(t1, alpha1)), c2: add(p3, scale(t2, alpha2)), p1: p3 };
}

function maxError(p: readonly V[], first: number, last: number, seg: CubicSegment, u: readonly number[]): { err: number; at: number } {
  let err = 0;
  let at = Math.floor((first + last) / 2);
  for (let i = first + 1; i < last; i++) {
    const d = distance(bezierPoint(seg, u[i - first]!), p[i]!);
    if (d > err) {
      err = d;
      at = i;
    }
  }
  return { err, at };
}

function newton(seg: CubicSegment, pt: V, u: number): number {
  const q = bezierPoint(seg, u);
  const d1 = [scale(sub(seg.c1, seg.p0), 3), scale(sub(seg.c2, seg.c1), 3), scale(sub(seg.p1, seg.c2), 3)];
  const d2 = [scale(sub(d1[1]!, d1[0]!), 2), scale(sub(d1[2]!, d1[1]!), 2)];
  const q1 = add(add(scale(d1[0]!, (1 - u) ** 2), scale(d1[1]!, 2 * u * (1 - u))), scale(d1[2]!, u * u));
  const q2 = add(scale(d2[0]!, 1 - u), scale(d2[1]!, u));
  const diff = sub(q, pt);
  const num = dot(diff, q1);
  const den = dot(q1, q1) + dot(diff, q2);
  if (den === 0) return u;
  return Math.max(0, Math.min(1, u - num / den));
}

/** The limit on how deep splitting goes, so a scribble cannot recurse without end. */
const MAX_DEPTH = 10;

function fitCubic(p: readonly V[], first: number, last: number, t1: V, t2: V, tolerance: number, out: CubicSegment[], depth: number): void {
  if (last - first === 1) {
    const d = distance(p[first]!, p[last]!) / 3;
    out.push({ p0: p[first]!, c1: add(p[first]!, scale(t1, d)), c2: add(p[last]!, scale(t2, d)), p1: p[last]! });
    return;
  }
  let u = chordParams(p, first, last);
  let seg = generate(p, first, last, u, t1, t2);
  let { err, at } = maxError(p, first, last, seg, u);
  if (err < tolerance || depth >= MAX_DEPTH) {
    out.push(seg);
    return;
  }
  if (err < tolerance * 4) {
    for (let k = 0; k < 4; k++) {
      u = u.map((v, i) => newton(seg, p[first + i]!, v));
      seg = generate(p, first, last, u, t1, t2);
      ({ err, at } = maxError(p, first, last, seg, u));
      if (err < tolerance) {
        out.push(seg);
        return;
      }
    }
  }
  const tc = centerTangent(p, at);
  fitCubic(p, first, at, t1, tc, tolerance, out, depth + 1);
  fitCubic(p, at, last, scale(tc, -1), t2, tolerance, out, depth + 1);
}

/**
 * Cubic segments through the points to within `tolerance` at every point. `breaks` are indices of
 * sharp corners: the curve may turn there instead of rounding them off.
 */
export function fitCurve(points: readonly Point[], options: { tolerance: number; breaks?: readonly number[] }): CurveShape | undefined {
  if (points.length < 2) return undefined;
  const cuts = [0, ...(options.breaks ?? []).filter((i) => i > 0 && i < points.length - 1), points.length - 1];
  const segments: CubicSegment[] = [];
  for (let k = 1; k < cuts.length; k++) {
    const a = cuts[k - 1]!;
    const b = cuts[k]!;
    if (b <= a) continue;
    fitCubic(points, a, b, leftTangent(points, a, b), rightTangent(points, a, b), options.tolerance, segments, 0);
  }
  return segments.length > 0 ? { kind: "curve", segments } : undefined;
}
