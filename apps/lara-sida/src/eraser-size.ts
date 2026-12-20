/**
 * The eraser's size, as the person sets it: dragged to any size in points (1/72 inch on the glass),
 * not picked from presets, then remembered and synced with the writing setting (writing-settings.ts,
 * Writing.eraser). Its circle on the glass is that size whatever the zoom, so on the page its
 * radius is the size over the zoom. A stroke eraser: a stroke the circle touches anywhere goes
 * whole. Plain data; the notebook can use the same size and the same hit test.
 */
import type { Stroke } from "linje";
import { strokesHit } from "./erase.ts";
import { PX_PER_PT } from "./hand-surface.ts";

/** Sizes in points: the circle's width on the glass. */
export const ERASER_PT = { min: 2, max: 72, start: 14, step: 0.5 } as const;

export const clampEraserPt = (pt: number): number => Math.min(ERASER_PT.max, Math.max(ERASER_PT.min, Math.round(pt / ERASER_PT.step) * ERASER_PT.step));

/** A stored size; anything else is the start. */
export function parseEraserPt(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? clampEraserPt(v) : ERASER_PT.start;
}

/** The circle's width on the glass, in CSS pixels. */
export const eraserPx = (pt: number): number => pt * PX_PER_PT;

/** The circle's radius on the page at a zoom, in page units. */
export const eraserRadius = (pt: number, zoom: number): number => eraserPx(pt) / 2 / Math.max(0.01, zoom);

/** "14 pt", and for a screen reader "14 points". */
export const ptShort = (pt: number): string => (Number.isInteger(pt) ? String(pt) : pt.toFixed(1)) + " pt";
export const ptWords = (pt: number): string => (Number.isInteger(pt) ? String(pt) : pt.toFixed(1)) + (pt === 1 ? " point" : " points");

/**
 * Where along a slider (0 at the small end, 1 at the large) a size sits, and back: squared, so the
 * small sizes a person uses most get most of the slider.
 */
export const ptAt = (f: number): number => clampEraserPt(ERASER_PT.min + (ERASER_PT.max - ERASER_PT.min) * Math.min(1, Math.max(0, f)) ** 2);
export const fractionOf = (pt: number): number => Math.sqrt((clampEraserPt(pt) - ERASER_PT.min) / (ERASER_PT.max - ERASER_PT.min));

/** One key on the size: arrows a half point, Page keys five, Home and End the ends; null for another key. */
export function keySize(key: string, pt: number): number | null {
  if (key === "ArrowUp" || key === "ArrowRight") return clampEraserPt(pt + ERASER_PT.step);
  if (key === "ArrowDown" || key === "ArrowLeft") return clampEraserPt(pt - ERASER_PT.step);
  if (key === "PageUp") return clampEraserPt(pt + 5);
  if (key === "PageDown") return clampEraserPt(pt - 5);
  if (key === "Home") return ERASER_PT.min;
  if (key === "End") return ERASER_PT.max;
  return null;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Ids of the strokes an eraser of `radius` touches along a path (page units): tested every half
 * radius along each step, so a fast stroke of the eraser misses nothing between two readings.
 */
export function eraseAlong(strokes: readonly Stroke[], path: readonly Point[], radius: number): string[] {
  const hit = new Set<string>();
  const step = Math.max(0.5, radius / 2);
  const test = (at: Point): void => {
    const left = strokes.filter((s) => !hit.has(s.meta.id));
    for (const id of strokesHit({ strokes: left, at, radius })) hit.add(id);
  };
  path.forEach((p, i) => {
    const a = i === 0 ? p : path[i - 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(p.x - a.x, p.y - a.y) / step));
    for (let k = i === 0 ? n : 1; k <= n; k++) test({ x: a.x + ((p.x - a.x) * k) / n, y: a.y + ((p.y - a.y) * k) / n });
  });
  return strokes.filter((s) => hit.has(s.meta.id)).map((s) => s.meta.id);
}
