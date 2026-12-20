/**
 * The eraser, one for the training walk and the notebook, as plain data. Its size is in points on
 * the glass (tool-sizes.ts), so on the page its radius is that size over the zoom. Two ways:
 * - whole strokes: a stroke the circle touches anywhere goes whole;
 * - precise: where the circle passes over a stroke, only that part goes; the rest stays as one or
 *   more strokes of their own. A stroke the circle only grazes is cut where its centre line enters
 *   and leaves the circle (the stroke's own half width counted), so a sparse stroke whose points all
 *   lie outside is still cut where its line crosses.
 * The eraser's path is walked in steps no longer than half its radius (sweep), so a fast pass misses
 * nothing between two readings. The lasso's tap test uses the same hit test (strokesHit).
 */
import type { Sample, Stroke } from "linje";
import type { EraserMode } from "./tool-sizes.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Distance from a point to a stroke's centre line. */
export function distanceToStroke(stroke: Stroke, p: Point): number {
  const s = stroke.samples;
  const first = s[0];
  if (!first) return Infinity;
  if (s.length === 1) return Math.hypot(p.x - first.x, p.y - first.y);
  let best = Infinity;
  for (let i = 1; i < s.length; i++) best = Math.min(best, segmentDistance(p, s[i - 1]!, s[i]!));
  return best;
}

/** Ids of the strokes within `radius` of the point, counting each stroke's own half width. */
export function strokesHit(options: { strokes: readonly Stroke[]; at: Point; radius: number }): string[] {
  const { strokes, at, radius } = options;
  return strokes
    .filter((s) => distanceToStroke(s, at) <= radius + s.meta.baseWidth * 0.75)
    .map((s) => s.meta.id);
}

// ---- precise: cutting a stroke where the circle passes ----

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

// ---- one reading of the eraser, and a whole pass ----

/** What one reading of the eraser changes: the ids of strokes that go, and the pieces that stay in their place. */
export interface Erased {
  readonly removed: readonly string[];
  readonly added: readonly Stroke[];
}

/**
 * The eraser at one point, over the strokes the caller found near it: whole strokes takes every
 * stroke it touches; precise cuts each one and keeps the pieces outside the circle (new ids).
 */
export function eraseAt(strokes: readonly Stroke[], at: Point, radius: number, mode: EraserMode, makeId: () => string): Erased {
  if (mode === "stroke") return { removed: strokesHit({ strokes, at, radius }), added: [] };
  const removed: string[] = [];
  const added: Stroke[] = [];
  for (const s of strokes) {
    const pieces = cutStroke(s, at, radius, makeId);
    if (pieces === null) continue;
    removed.push(s.meta.id);
    added.push(...pieces);
  }
  return { removed, added };
}

/**
 * A pass of the eraser along a path (page units) over a set of strokes: the strokes as they are
 * after it, in their order (a cut stroke's pieces take its place), and the ids of the strokes given
 * that changed, and for each new piece the given stroke it came from. `from` is where the pass was at its previous reading, so the path between is erased too.
 */
export function erasePath(strokes: readonly Stroke[], from: Point | null, path: readonly Point[], radius: number, mode: EraserMode, makeId: () => string): { strokes: Stroke[]; removed: string[]; origin: Map<string, string> } {
  const given = new Set(strokes.map((s) => s.meta.id));
  let now = [...strokes];
  const removed: string[] = [];
  /** Each new piece's stroke as it was given. */
  const origin = new Map<string, string>();
  for (const p of sweep(from, path, Math.max(0.5, radius / 2))) {
    const next: Stroke[] = [];
    for (const s of now) {
      const pieces = mode === "stroke" ? (strokesHit({ strokes: [s], at: p, radius }).length > 0 ? [] : null) : cutStroke(s, p, radius, makeId);
      if (pieces === null) {
        next.push(s);
        continue;
      }
      if (given.has(s.meta.id)) removed.push(s.meta.id);
      for (const piece of pieces) origin.set(piece.meta.id, origin.get(s.meta.id) ?? s.meta.id);
      next.push(...pieces);
    }
    now = next;
  }
  return { strokes: now, removed, origin };
}
