/** Points in math coordinates (y up) and the map to screen pixels (y down). */

export type Vec2 = readonly [number, number];

export function vec(x: number, y: number): Vec2 {
  return [x, y];
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return [a[0] + b[0], a[1] + b[1]];
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return [a[0] - b[0], a[1] - b[1]];
}

export function scale(a: Vec2, k: number): Vec2 {
  return [a[0] * k, a[1] * k];
}

export function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function mid(a: Vec2, b: Vec2): Vec2 {
  return lerp(a, b, 0.5);
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function centroid(points: readonly Vec2[]): Vec2 {
  if (points.length === 0) return [0, 0];
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
  }
  return [x / points.length, y / points.length];
}

/** The point at angle (radians, counter-clockwise) and radius around a centre. */
export function polar(center: Vec2, radius: number, angle: number): Vec2 {
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

/** Wraps an angle into (-PI, PI]. */
export function wrapAngle(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI);
  const w = (t < 0 ? t + 2 * Math.PI : t) - Math.PI;
  return w === -Math.PI ? Math.PI : w;
}

export function isFiniteVec(p: Vec2): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

/** Maps a math point to a screen point. */
export type Mapper = (p: Vec2) => Vec2;

export interface View {
  /** Screen pixel where the math origin sits. */
  readonly origin: Vec2;
  /** Pixels per math unit. */
  readonly scale: number;
}

/** Math to screen: x right, y flipped so math y grows upward. */
export function mapper(view: View): Mapper {
  const [ox, oy] = view.origin;
  const k = view.scale;
  return (p) => [ox + k * p[0], oy - k * p[1]];
}

/** Screen to math, the inverse of mapper(view); for pointer input. */
export function inverseMapper(view: View): Mapper {
  const [ox, oy] = view.origin;
  const k = view.scale;
  return (s) => [(s[0] - ox) / k, (oy - s[1]) / k];
}
