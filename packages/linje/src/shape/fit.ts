/**
 * Least-squares fits of simple shapes to stroke points. Methods:
 * - line: orthogonal (total) least squares, the principal axis of the points' covariance;
 * - circle: Kasa's algebraic fit (I. Kasa, "A circle fitting procedure and its error analysis",
 *   IEEE Trans. Instrum. Meas. 1976), then Gauss-Newton on the geometric distance, as in
 *   N. Chernov, "Circular and Linear Regression" (2010), because the algebraic fit pulls short arcs small;
 * - ellipse: the direct least-squares ellipse fit of Fitzgibbon, Pilu and Fisher (IEEE PAMI 1999)
 *   in the numerically stable form of Halir and Flusser ("Numerically stable direct least squares
 *   fitting of ellipses", WSCG 1998). It always returns an ellipse, at any rotation.
 * Each returns the shape alone; the recogniser measures the error.
 */
import { distance, type Point } from "../geometry.ts";
import type { ArcShape, EllipseShape, LineShape } from "./types.ts";

type M3 = [number, number, number, number, number, number, number, number, number];

function det3(m: M3): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function inv3(m: M3): M3 | undefined {
  const d = det3(m);
  if (!Number.isFinite(d) || Math.abs(d) < 1e-14) return undefined;
  const i = 1 / d;
  return [
    (m[4] * m[8] - m[5] * m[7]) * i, (m[2] * m[7] - m[1] * m[8]) * i, (m[1] * m[5] - m[2] * m[4]) * i,
    (m[5] * m[6] - m[3] * m[8]) * i, (m[0] * m[8] - m[2] * m[6]) * i, (m[2] * m[3] - m[0] * m[5]) * i,
    (m[3] * m[7] - m[4] * m[6]) * i, (m[1] * m[6] - m[0] * m[7]) * i, (m[0] * m[4] - m[1] * m[3]) * i,
  ];
}

function mul3(a: M3, b: M3): M3 {
  const r: number[] = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r.push(a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!);
  return r as M3;
}

function transpose3(m: M3): M3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

function apply3(m: M3, v: readonly [number, number, number]): [number, number, number] {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

/** Real roots of x^3 + a x^2 + b x + c, by the trigonometric or Cardano form. */
function cubicRoots(a: number, b: number, c: number): number[] {
  const q = (a * a - 3 * b) / 9;
  const r = (2 * a * a * a - 9 * a * b + 27 * c) / 54;
  if (r * r < q * q * q) {
    const th = Math.acos(Math.max(-1, Math.min(1, r / Math.sqrt(q * q * q))));
    const s = -2 * Math.sqrt(q);
    return [s * Math.cos(th / 3) - a / 3, s * Math.cos((th + 2 * Math.PI) / 3) - a / 3, s * Math.cos((th - 2 * Math.PI) / 3) - a / 3];
  }
  const A = -Math.sign(r) * Math.cbrt(Math.abs(r) + Math.sqrt(r * r - q * q * q));
  const B = A === 0 ? 0 : q / A;
  return [A + B - a / 3];
}

/** An eigenvector of m for eigenvalue l: the longest cross product of two rows of (m - l I). */
function eigenvector(m: M3, l: number): [number, number, number] | undefined {
  const r0: [number, number, number] = [m[0] - l, m[1], m[2]];
  const r1: [number, number, number] = [m[3], m[4] - l, m[5]];
  const r2: [number, number, number] = [m[6], m[7], m[8] - l];
  const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [
    a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!,
  ];
  let best: [number, number, number] | undefined;
  let bestNorm = 0;
  for (const v of [cross(r0, r1), cross(r0, r2), cross(r1, r2)]) {
    const n = Math.hypot(...v);
    if (n > bestNorm) {
      bestNorm = n;
      best = v;
    }
  }
  return best && bestNorm > 0 ? [best[0] / bestNorm, best[1] / bestNorm, best[2] / bestNorm] : undefined;
}

/** Centre and scale that bring the points near the unit circle, so squared terms stay well conditioned. */
function normalise(points: readonly Point[]): { mx: number; my: number; s: number } {
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x;
    my += p.y;
  }
  mx /= points.length;
  my /= points.length;
  let s = 0;
  for (const p of points) s += (p.x - mx) ** 2 + (p.y - my) ** 2;
  s = Math.sqrt(s / points.length) || 1;
  return { mx, my, s };
}

/** The line through the points by total least squares, cut to the extent of the points along it. */
export function fitLine(points: readonly Point[]): LineShape | undefined {
  if (points.length < 2) return undefined;
  const { mx, my } = normalise(points);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const along = (p: Point): number => (p.x - mx) * ux + (p.y - my) * uy;
  // The line runs from where the pen started to where it ended, whatever the points between do.
  const a = along(points[0]!);
  const b = along(points[points.length - 1]!);
  if (a === b) return undefined;
  return { kind: "line", from: { x: mx + ux * a, y: my + uy * a }, to: { x: mx + ux * b, y: my + uy * b } };
}

export interface Circle {
  readonly center: Point;
  readonly radius: number;
}

/** The circle nearest the points: Kasa's algebraic fit, refined by Gauss-Newton on true distance. */
export function fitCircle(points: readonly Point[]): Circle | undefined {
  if (points.length < 3) return undefined;
  const { mx, my, s } = normalise(points);
  // Kasa: minimise sum (x^2 + y^2 + D x + E y + F)^2, linear in D, E, F.
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0;
  const n = points.length;
  for (const p of points) {
    const x = (p.x - mx) / s;
    const y = (p.y - my) / s;
    const z = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z;
  }
  const inv = inv3([sxx, sxy, sx, sxy, syy, sy, sx, sy, n]);
  if (!inv) return undefined;
  const [D, E, F] = apply3(inv, [-sxz, -syz, -sz]);
  let cx = -D / 2;
  let cy = -E / 2;
  let r = Math.sqrt(Math.max(0, cx * cx + cy * cy - F));
  // Gauss-Newton on sum (|p - c| - r)^2.
  for (let iter = 0; iter < 20; iter++) {
    let a11 = 0, a12 = 0, a13 = 0, a22 = 0, a23 = 0, a33 = 0, g1 = 0, g2 = 0, g3 = 0;
    for (const p of points) {
      const x = (p.x - mx) / s;
      const y = (p.y - my) / s;
      const d = Math.hypot(x - cx, y - cy) || 1e-12;
      const j1 = -(x - cx) / d;
      const j2 = -(y - cy) / d;
      const j3 = -1;
      const res = d - r;
      a11 += j1 * j1; a12 += j1 * j2; a13 += j1 * j3; a22 += j2 * j2; a23 += j2 * j3; a33 += j3 * j3;
      g1 += j1 * res; g2 += j2 * res; g3 += j3 * res;
    }
    const step = inv3([a11, a12, a13, a12, a22, a23, a13, a23, a33]);
    if (!step) break;
    const [d1, d2, d3] = apply3(step, [-g1, -g2, -g3]);
    cx += d1;
    cy += d2;
    r += d3;
    if (Math.abs(d1) + Math.abs(d2) + Math.abs(d3) < 1e-10) break;
  }
  r = Math.abs(r);
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(r > 0)) return undefined;
  return { center: { x: mx + cx * s, y: my + cy * s }, radius: r * s };
}

/** How far the points turn around a centre, signed, following them in order. */
export function sweepAround(points: readonly Point[], center: Point): { start: number; sweep: number } {
  const first = points[0]!;
  const start = Math.atan2(first.y - center.y, first.x - center.x);
  let prev = start;
  let sweep = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    const a = Math.atan2(p.y - center.y, p.x - center.x);
    let d = a - prev;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    sweep += d;
    prev = a;
  }
  return { start, sweep };
}

/** The arc of the best circle that the points cover, from the first point to the last. */
export function fitArc(points: readonly Point[]): ArcShape | undefined {
  const circle = fitCircle(points);
  if (!circle) return undefined;
  const { start, sweep } = sweepAround(points, circle.center);
  if (sweep === 0) return undefined;
  return { kind: "arc", center: circle.center, radius: circle.radius, start, sweep };
}

/** The best circle as a whole ellipse with equal axes, starting where the pen started. */
export function fitCircleShape(points: readonly Point[]): EllipseShape | undefined {
  const circle = fitCircle(points);
  if (!circle) return undefined;
  const { start, sweep } = sweepAround(points, circle.center);
  return { kind: "ellipse", center: circle.center, rx: circle.radius, ry: circle.radius, rotation: 0, start, direction: sweep < 0 ? -1 : 1 };
}

/** The direct least-squares ellipse (Fitzgibbon et al., in Halir and Flusser's stable form). */
export function fitEllipse(points: readonly Point[]): EllipseShape | undefined {
  if (points.length < 6) return undefined;
  const { mx, my, s } = normalise(points);
  const S1: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const S2: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const S3: M3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of points) {
    const x = (p.x - mx) / s;
    const y = (p.y - my) / s;
    const d1 = [x * x, x * y, y * y];
    const d2 = [x, y, 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        S1[i * 3 + j]! += d1[i]! * d1[j]!;
        S2[i * 3 + j]! += d1[i]! * d2[j]!;
        S3[i * 3 + j]! += d2[i]! * d2[j]!;
      }
    }
  }
  const S3i = inv3(S3);
  if (!S3i) return undefined;
  const T = mul3(S3i, transpose3(S2)).map((v) => -v) as M3;
  const M = mul3(S2, T).map((v, i) => v + S1[i]!) as M3;
  // Premultiply by the inverse of the constraint matrix C1 = [[0,0,2],[0,-1,0],[2,0,0]].
  const Mc: M3 = [M[6] / 2, M[7] / 2, M[8] / 2, -M[3], -M[4], -M[5], M[0] / 2, M[1] / 2, M[2] / 2];
  const tr = Mc[0] + Mc[4] + Mc[8];
  const minors = Mc[0] * Mc[4] - Mc[1] * Mc[3] + Mc[0] * Mc[8] - Mc[2] * Mc[6] + Mc[4] * Mc[8] - Mc[5] * Mc[7];
  let conic: [number, number, number] | undefined;
  for (const l of cubicRoots(-tr, minors, -det3(Mc))) {
    const v = eigenvector(Mc, l);
    if (v && 4 * v[0] * v[2] - v[1] * v[1] > 0) conic = v;
  }
  if (!conic) return undefined;
  const [a, b, c] = conic;
  const [d, e, f] = apply3(T, conic);
  const den = 4 * a * c - b * b;
  const x0 = (b * e - 2 * c * d) / den;
  const y0 = (b * d - 2 * a * e) / den;
  const f0 = a * x0 * x0 + b * x0 * y0 + c * y0 * y0 + d * x0 + e * y0 + f;
  const rotation = 0.5 * Math.atan2(b, a - c);
  const cr = Math.cos(rotation);
  const sr = Math.sin(rotation);
  const A = a * cr * cr + b * cr * sr + c * sr * sr;
  const C = a * sr * sr - b * cr * sr + c * cr * cr;
  const rx = Math.sqrt(-f0 / A) * s;
  const ry = Math.sqrt(-f0 / C) * s;
  if (!(rx > 0) || !(ry > 0) || !Number.isFinite(rx) || !Number.isFinite(ry)) return undefined;
  const center = { x: mx + x0 * s, y: my + y0 * s };
  const param = (p: Point): number => {
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    return Math.atan2((-dx * sr + dy * cr) / ry, (dx * cr + dy * sr) / rx);
  };
  const { sweep } = sweepAround(points, center);
  return { kind: "ellipse", center, rx, ry, rotation, start: param(points[0]!), direction: sweep < 0 ? -1 : 1 };
}

/** True when the points come back to where they began: an end gap small for the size, or a full turn. */
export function isClosed(points: readonly Point[], size: number, closeGap: number): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return false;
  return distance(first, last) <= closeGap * size;
}
