/**
 * The lasso as plain geometry: which strokes a closed path drawn around them takes, the box of a
 * selection, and whether a point falls in it. A stroke is taken when most of its points are inside.
 */
import type { Stroke } from "linje";
import { type Point, strokesHit } from "./erase.ts";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Even-odd ray casting; the polygon is closed implicitly. */
export function pointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function polygonArea(polygon: readonly Point[]): number {
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += (polygon[j]!.x + polygon[i]!.x) * (polygon[j]!.y - polygon[i]!.y);
  }
  return Math.abs(sum) / 2;
}

export interface LassoOptions {
  readonly strokes: readonly Stroke[];
  readonly path: readonly Point[];
  /** Share of a stroke's points that must be inside; default one half. */
  readonly minInside?: number;
  /** A path enclosing less than this area is a tap: it takes the strokes near its first point. Default 64. */
  readonly tapArea?: number;
  /** How near a tap must be to a stroke. Default 12. */
  readonly tapRadius?: number;
}

/** Ids of the strokes the lasso takes, in the strokes' order. */
export function lassoSelect(options: LassoOptions): string[] {
  const { strokes, path } = options;
  const first = path[0];
  if (!first) return [];
  if (path.length < 3 || polygonArea(path) < (options.tapArea ?? 64)) {
    return strokesHit({ strokes, at: first, radius: options.tapRadius ?? 12 });
  }
  const need = options.minInside ?? 0.5;
  return strokes
    .filter((s) => {
      if (s.samples.length === 0) return false;
      const inside = s.samples.filter((p) => pointInPolygon(p, path)).length;
      return inside / s.samples.length >= need;
    })
    .map((s) => s.meta.id);
}

/** The box around the centre lines of the strokes, widened by each stroke's width; undefined when empty. */
export function strokesBox(strokes: readonly Stroke[], pad = 0): Rect | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    const half = s.meta.baseWidth / 2;
    for (const p of s.samples) {
      minX = Math.min(minX, p.x - half);
      minY = Math.min(minY, p.y - half);
      maxX = Math.max(maxX, p.x + half);
      maxY = Math.max(maxY, p.y + half);
    }
  }
  if (!Number.isFinite(minX)) return undefined;
  return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
}

export function rectContains(rect: Rect, p: Point): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
}
