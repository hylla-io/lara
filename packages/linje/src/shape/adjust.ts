/**
 * Changing a snapped shape while the pen stays down: the pen's move since the snap reshapes it, and
 * a constraint (a second finger on the surface) squares it up. Always computed from the shape as it
 * snapped, so small moves never pile up drift.
 */
import { distance, type Point } from "../geometry.ts";
import type { CurveShape, EllipseShape, PolylineShape, Shape } from "./types.ts";

export interface AdjustInput {
  /** Where the pen was when the shape snapped. */
  readonly grab: Point;
  /** Where the pen is now. */
  readonly to: Point;
  /** True while a second finger holds: lines go to 15 degree steps, ellipses to circles, rectangles to squares. */
  readonly constrain: boolean;
}

/** Constrained lines and edges turn in steps of this. */
export const ANGLE_STEP = Math.PI / 12;

function snapAngle(from: Point, to: Point): Point {
  const len = distance(from, to);
  const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / ANGLE_STEP) * ANGLE_STEP;
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}

function scaleAbout(center: Point, grab: Point, to: Point): number {
  const before = distance(center, grab);
  return before < 1e-6 ? 1 : distance(center, to) / before;
}

function rotate(p: Point, a: number): Point {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

function adjustEllipse(e: EllipseShape, input: AdjustInput): EllipseShape {
  const k = scaleAbout(e.center, input.grab, input.to);
  let rx = e.rx * k;
  let ry = e.ry * k;
  if (input.constrain) rx = ry = (rx + ry) / 2;
  return { ...e, rx, ry };
}

/** A rectangle with one corner moved and the opposite corner fixed, still square in its own frame. */
function adjustRectangle(r: PolylineShape, index: number, to: Point, constrain: boolean): PolylineShape {
  const pts = r.points;
  const theta = Math.atan2(pts[1]!.y - pts[0]!.y, pts[1]!.x - pts[0]!.x);
  const local = pts.map((p) => rotate(p, -theta));
  const o = local[(index + 2) % 4]!;
  let p = rotate(to, -theta);
  if (constrain) {
    const side = Math.max(Math.abs(p.x - o.x), Math.abs(p.y - o.y));
    p = { x: o.x + (p.x >= o.x ? side : -side), y: o.y + (p.y >= o.y ? side : -side) };
  }
  const next = local[(index + 1) % 4]!;
  const here = local[index]!;
  // The next corner shares x with this one when their side runs along y.
  const sharesX = Math.abs(next.x - here.x) < Math.abs(next.y - here.y);
  const out = [...local];
  out[index] = p;
  out[(index + 2) % 4] = o;
  out[(index + 1) % 4] = sharesX ? { x: p.x, y: o.y } : { x: o.x, y: p.y };
  out[(index + 3) % 4] = sharesX ? { x: o.x, y: p.y } : { x: p.x, y: o.y };
  return { ...r, points: out.map((q) => rotate(q, theta)) };
}

function adjustPolyline(s: PolylineShape, input: AdjustInput): PolylineShape {
  let index = 0;
  let best = Infinity;
  s.points.forEach((p, i) => {
    const d = distance(p, input.grab);
    if (d < best) {
      best = d;
      index = i;
    }
  });
  const moved = s.points[index]!;
  const to = { x: moved.x + input.to.x - input.grab.x, y: moved.y + input.to.y - input.grab.y };
  if (s.name === "rectangle" && s.points.length === 4) return adjustRectangle(s, index, to, input.constrain);
  const prev = index > 0 ? s.points[index - 1] : s.closed ? s.points[s.points.length - 1] : s.points[1];
  const placed = input.constrain && prev ? snapAngle(prev, to) : to;
  return { ...s, points: s.points.map((p, i) => (i === index ? placed : p)) };
}

/** The curve turned and scaled about its start so its end follows the pen. */
function adjustCurve(c: CurveShape, input: AdjustInput): CurveShape {
  const start = c.segments[0]!.p0;
  const end = c.segments[c.segments.length - 1]!.p1;
  const target = { x: end.x + input.to.x - input.grab.x, y: end.y + input.to.y - input.grab.y };
  const before = { x: end.x - start.x, y: end.y - start.y };
  const after = { x: target.x - start.x, y: target.y - start.y };
  const len = Math.hypot(before.x, before.y);
  if (len < 1e-6) return c;
  const k = Math.hypot(after.x, after.y) / len;
  const a = Math.atan2(after.y, after.x) - Math.atan2(before.y, before.x);
  const map = (p: Point): Point => {
    const r = rotate({ x: (p.x - start.x) * k, y: (p.y - start.y) * k }, a);
    return { x: start.x + r.x, y: start.y + r.y };
  };
  return { ...c, segments: c.segments.map((s) => ({ p0: map(s.p0), c1: map(s.c1), c2: map(s.c2), p1: map(s.p1) })) };
}

/** The shape as the pen and the constraint now ask. */
export function adjustShape(base: Shape, input: AdjustInput): Shape {
  const dx = input.to.x - input.grab.x;
  const dy = input.to.y - input.grab.y;
  switch (base.kind) {
    case "line": {
      const to = { x: base.to.x + dx, y: base.to.y + dy };
      return { ...base, to: input.constrain ? snapAngle(base.from, to) : to };
    }
    case "ellipse":
      return adjustEllipse(base, input);
    case "arc": {
      const k = scaleAbout(base.center, input.grab, input.to);
      const turnFrom = Math.atan2(input.grab.y - base.center.y, input.grab.x - base.center.x);
      const turnTo = Math.atan2(input.to.y - base.center.y, input.to.x - base.center.x);
      let d = turnTo - turnFrom;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      let sweep = base.sweep + d;
      if (input.constrain) sweep = Math.round(sweep / ANGLE_STEP) * ANGLE_STEP || Math.sign(base.sweep) * ANGLE_STEP;
      return { ...base, radius: base.radius * k, sweep: Math.max(-2 * Math.PI, Math.min(2 * Math.PI, sweep)) };
    }
    case "polyline":
      return adjustPolyline(base, input);
    case "curve":
      return adjustCurve(base, input);
  }
}
