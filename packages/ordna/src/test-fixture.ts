/** Plain-data pages and strokes for tests: seeded, so every run draws the same ink. */
import type { Pt } from "./geometry.ts";
import type { PageView, RegionIn, StrokeIn } from "./view.ts";

/** A seeded random number in [0, 1) (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stroke in linje's JSON form through these points. */
export function stroke(id: string, points: readonly Pt[]): StrokeIn {
  return {
    v: 1,
    id,
    tool: "pen",
    color: "#222222",
    baseWidth: 2,
    seed: 7,
    device: "pencil",
    xy: points.flatMap((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]),
    t: points.map((_, i) => i * 8),
    p: points.map(() => 0.5),
  };
}

/** Points along a to b, n of them, each moved up to noise in x and y. */
export function linePoints(a: Pt, b: Pt, n = 24, noise = 0, seed = 1): Pt[] {
  const r = seeded(seed);
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return [a[0] + (b[0] - a[0]) * t + (r() - 0.5) * 2 * noise, a[1] + (b[1] - a[1]) * t + (r() - 0.5) * 2 * noise] as const;
  });
}

/** An ellipse drawn once round from angle start, overshooting by over (radians). */
export function ellipsePoints(cx: number, cy: number, rx: number, ry: number, n = 48, noise = 0, seed = 2, start = 0, over = 0.15): Pt[] {
  const r = seeded(seed);
  return Array.from({ length: n }, (_, i) => {
    const t = start + ((2 * Math.PI + over) * i) / (n - 1);
    return [cx + rx * Math.cos(t) + (r() - 0.5) * 2 * noise, cy + ry * Math.sin(t) + (r() - 0.5) * 2 * noise] as const;
  });
}

/** A box drawn round from its top left, each side n points. */
export function boxPoints(x: number, y: number, w: number, h: number, n = 12, noise = 0, seed = 3): Pt[] {
  const corners: Pt[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 2]];
  const out: Pt[] = [];
  for (let i = 0; i < 4; i++) out.push(...linePoints(corners[i]!, corners[i + 1]!, n, noise, seed + i).slice(i === 0 ? 0 : 1));
  return out;
}

/** A small handwritten-looking squiggle (a letter): a wobbly loop no rule reads. */
export function letterPoints(x: number, y: number, size = 20, seed = 4): Pt[] {
  const r = seeded(seed);
  return Array.from({ length: 30 }, (_, i) => {
    const t = (i / 29) * 3 * Math.PI;
    return [x + (i / 29) * size + Math.sin(t) * size * 0.3 + r() * 2, y + size / 2 + Math.cos(t * 1.7) * size * 0.45 + r() * 2] as const;
  });
}

export function region(id: string, rect: RegionIn["rect"], strokeIds: readonly string[], more: Partial<RegionIn> = {}): RegionIn {
  return { id, rect, strokeIds, state: "ink", ...more };
}

export function page(more: Partial<PageView> = {}): PageView {
  return { page: "p1", strokes: [], regions: [], portals: [], ...more };
}
