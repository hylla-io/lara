/** Pure geometry over samples. Every function returns new arrays and leaves its input alone. */
import type { Sample } from "./stroke.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** The axis-aligned box around the points, or undefined for none. */
export function bounds(points: readonly Point[]): Bounds | undefined {
  if (points.length === 0) return undefined;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** The length of the polyline through the points. */
export function pathLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distance(points[i - 1]!, points[i]!);
  return total;
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function lerpAngle(a: number, b: number, u: number, full = 2 * Math.PI): number {
  let d = (b - a) % full;
  if (d > full / 2) d -= full;
  if (d < -full / 2) d += full;
  const r = (a + d * u) % full;
  return r < 0 ? r + full : r;
}

/** The sample a fraction u of the way from a to b; every channel both carry is interpolated. */
export function lerpSample(a: Sample, b: Sample, u: number): Sample {
  return {
    x: lerp(a.x, b.x, u),
    y: lerp(a.y, b.y, u),
    t: lerp(a.t, b.t, u),
    pressure: lerp(a.pressure, b.pressure, u),
    ...(a.tiltX !== undefined && b.tiltX !== undefined ? { tiltX: lerp(a.tiltX, b.tiltX, u) } : {}),
    ...(a.tiltY !== undefined && b.tiltY !== undefined ? { tiltY: lerp(a.tiltY, b.tiltY, u) } : {}),
    ...(a.altitude !== undefined && b.altitude !== undefined ? { altitude: lerp(a.altitude, b.altitude, u) } : {}),
    ...(a.azimuth !== undefined && b.azimuth !== undefined ? { azimuth: lerpAngle(a.azimuth, b.azimuth, u) } : {}),
    ...(a.twist !== undefined && b.twist !== undefined ? { twist: lerpAngle(a.twist, b.twist, u, 360) } : {}),
  };
}

/**
 * Samples spaced `spacing` apart along the path. The first and last samples are always kept,
 * so the last gap may be shorter.
 */
export function resample(samples: readonly Sample[], options: { spacing: number }): Sample[] {
  const { spacing } = options;
  if (!(spacing > 0)) throw new RangeError("resample: spacing must be above 0");
  const first = samples[0];
  if (first === undefined) return [];
  const out: Sample[] = [first];
  let carried = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const seg = distance(a, b);
    let along = spacing - carried;
    while (along <= seg) {
      out.push(lerpSample(a, b, along / seg));
      along += spacing;
    }
    carried = seg - (along - spacing);
  }
  const last = samples[samples.length - 1]!;
  const tail = out[out.length - 1]!;
  if (samples.length > 1 && (tail.x !== last.x || tail.y !== last.y || tail.t !== last.t)) {
    if (distance(tail, last) < spacing * 1e-6) out[out.length - 1] = last;
    else out.push(last);
  }
  return out;
}

/** Drops a sample at the same position as the one before it; the later sample wins. */
export function dedupe(samples: readonly Sample[]): Sample[] {
  const out: Sample[] = [];
  for (const s of samples) {
    const prev = out[out.length - 1];
    if (prev !== undefined && prev.x === s.x && prev.y === s.y) out[out.length - 1] = s;
    else out.push(s);
  }
  return out;
}

/**
 * Centripetal Catmull-Rom smoothing: inserts `segments - 1` points on a curve between each pair.
 * The curve passes through every captured sample, so it adds no lag and keeps the shape the pen
 * made, and the centripetal form never forms cusps or loops on uneven spacing. Channels other
 * than x and y are interpolated linearly between the pair.
 */
export function smooth(samples: readonly Sample[], options: { segments?: number } = {}): Sample[] {
  const segments = Math.max(1, Math.floor(options.segments ?? 4));
  const pts = dedupe(samples);
  if (pts.length < 3 || segments === 1) return pts;
  const n = pts.length;
  const get = (i: number): Point => {
    if (i < 0) {
      const a = pts[0]!;
      const b = pts[1]!;
      return { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
    }
    if (i >= n) {
      const a = pts[n - 1]!;
      const b = pts[n - 2]!;
      return { x: 2 * a.x - b.x, y: 2 * a.y - b.y };
    }
    return pts[i]!;
  };
  const knot = (a: Point, b: Point): number => Math.max(Math.sqrt(distance(a, b)), 1e-9);
  const out: Sample[] = [pts[0]!];
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1);
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = get(i + 2);
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    for (let k = 1; k < segments; k++) {
      const u = k / segments;
      const t = t1 + (t2 - t1) * u;
      const mix = (pa: Point, pb: Point, ta: number, tb: number): Point => {
        const w = (t - ta) / (tb - ta);
        return { x: pa.x + (pb.x - pa.x) * w, y: pa.y + (pb.y - pa.y) * w };
      };
      const a1 = mix(p0, p1, t0, t1);
      const a2 = mix(p1, p2, t1, t2);
      const a3 = mix(p2, p3, t2, t3);
      const b1 = mix(a1, a2, t0, t2);
      const b2 = mix(a2, a3, t1, t3);
      const c = mix(b1, b2, t1, t2);
      out.push({ ...lerpSample(p1, p2, u), x: c.x, y: c.y });
    }
    out.push(p2);
  }
  return out;
}

function perpendicularDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return distance(p, a);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / len;
}

/** Ramer-Douglas-Peucker: keeps the samples that matter to within `tolerance` of the path. */
export function simplify<T extends Point>(points: readonly T[], options: { tolerance: number }): T[] {
  const n = points.length;
  if (n < 3) return [...points];
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let worst = -1;
    let worstAt = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistance(points[i]!, points[start]!, points[end]!);
      if (d > worst) {
        worst = d;
        worstAt = i;
      }
    }
    if (worstAt !== -1 && worst > options.tolerance) {
      keep[worstAt] = 1;
      stack.push([start, worstAt], [worstAt, end]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}
