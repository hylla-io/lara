/**
 * The precise eraser, as plain data: where the eraser's circle passes over a stroke, only that part
 * goes; the rest stays as one or more strokes of their own. A stroke the circle only grazes is cut
 * where its centre line enters and leaves the circle (the stroke's own half width counted), so a
 * sparse stroke whose points all lie outside is still cut where its line crosses.
 */
import type { Sample, Stroke } from "linje";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** A sample part of the way from a to b: place, time, pressure and lean in between; the turning angles from the nearer one. */
export function sampleBetween(a: Sample, b: Sample, t: number): Sample {
  const mix = (p: number, q: number): number => p + (q - p) * t;
  const near = t < 0.5 ? a : b;
  const out: { -readonly [K in keyof Sample]: Sample[K] } = { x: mix(a.x, b.x), y: mix(a.y, b.y), t: mix(a.t, b.t), pressure: mix(a.pressure, b.pressure) };
  for (const k of ["tiltX", "tiltY", "altitude"] as const) {
    const p = a[k];
    const q = b[k];
    if (p !== undefined && q !== undefined) out[k] = mix(p, q);
  }
  if (near.azimuth !== undefined) out.azimuth = near.azimuth;
  if (near.twist !== undefined) out.twist = near.twist;
  return out;
}

/** Where the segment a→b is inside the circle, as the part [t0, t1] of it; null when it stays outside. */
function inside(a: Point, b: Point, c: Point, r: number): readonly [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const A = dx * dx + dy * dy;
  const C = fx * fx + fy * fy - r * r;
  if (A === 0) return C <= 0 ? [0, 1] : null;
  const B = 2 * (fx * dx + fy * dy);
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t0 = Math.max(0, (-B - s) / (2 * A));
  const t1 = Math.min(1, (-B + s) / (2 * A));
  return t0 <= t1 ? [t0, t1] : null;
}

/**
 * The parts of a stroke's samples left after the circle (centre `c`, radius `r`) erases: null when
 * the circle misses the stroke, [] when it takes it all. Parts of a single point are dropped.
 */
export function cutSamples(samples: readonly Sample[], c: Point, r: number): Sample[][] | null {
  const first = samples[0];
  if (!first) return null;
  if (samples.length === 1) return Math.hypot(first.x - c.x, first.y - c.y) <= r ? [] : null;
  const parts: Sample[][] = [];
  let cut = false;
  let piece: Sample[] = Math.hypot(first.x - c.x, first.y - c.y) <= r ? [] : [first];
  const close = (): void => {
    if (piece.length >= 2) parts.push(piece);
    piece = [];
  };
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!;
    const b = samples[i]!;
    const hit = inside(a, b, c, r);
    if (hit === null) {
      piece.push(b);
      continue;
    }
    cut = true;
    const [t0, t1] = hit;
    if (t0 > 0) piece.push(sampleBetween(a, b, t0));
    close();
    if (t1 < 1) piece = [sampleBetween(a, b, t1), b];
  }
  close();
  if (!cut) return null;
  return parts;
}

/** Times from each part's own first sample, as a stroke keeps them. */
const fromZero = (part: readonly Sample[]): Sample[] => {
  const t0 = part[0]?.t ?? 0;
  return part.map((s) => ({ ...s, t: s.t - t0 }));
};

/**
 * A stroke cut by the eraser at one point: null when untouched, else the strokes that stay (maybe
 * none), each a plain stroke under a new id with the old one's pen, colour and width. A clean shape
 * cut in two is plain ink from then on.
 */
export function cutStroke(stroke: Stroke, at: Point, radius: number, makeId: () => string): Stroke[] | null {
  const parts = cutSamples(stroke.samples, at, radius + stroke.meta.baseWidth / 2);
  if (parts === null) return null;
  return parts.map((p) => ({ meta: { ...stroke.meta, id: makeId() }, samples: fromZero(p) }));
}

/**
 * The eraser's path as points no further apart than `step`: a quick stroke of the eraser reads few
 * points, and the circle must pass over everything between them.
 */
export function sweep(from: Point | null, to: readonly Point[], step: number): Point[] {
  const out: Point[] = [];
  let last = from;
  for (const p of to) {
    if (last !== null && step > 0) {
      const d = Math.hypot(p.x - last.x, p.y - last.y);
      const n = Math.ceil(d / step) - 1;
      for (let i = 1; i <= n; i++) out.push({ x: last.x + ((p.x - last.x) * i) / (n + 1), y: last.y + ((p.y - last.y) * i) / (n + 1) });
    }
    out.push({ x: p.x, y: p.y });
    last = p;
  }
  return out;
}
