/**
 * The sizes of the pen and the eraser, as plain data: set by dragging, never from presets, in
 * points (1/72 inch on the glass; hand-surface.ts PX_PER_PT). A size is its size on the glass at the
 * zoom it is used at. Kept with how the person writes (writing-settings.ts, toolSizes), synced to
 * every device unless "Only on this device". The training walk and the notebook read the same ones.
 *
 * The pen keeps the width it writes with in its profile (pen-profile.ts, CSS pixels); its size here
 * is that width in points, written with it, so a reader of the setting sees both tools in one unit.
 */
import { penPt, PX_PER_PT } from "./hand-surface.ts";
import { PEN_WIDTH } from "./pen-profile.ts";

export interface SizeRange {
  readonly min: number;
  readonly max: number;
  /** The smallest change a value keeps; 0 for any (kept to a tenth). */
  readonly step: number;
}

/** The eraser's diameter in points: from a fine point to an inch; 14 until one is dragged. */
export const ERASER_SIZE: SizeRange & { readonly start: number } = { min: 2, max: 72, step: 0, start: 14 };

/** A pen width in points, from its CSS pixels (to a tenth). */
export const ptOfPx = penPt;
/** A size in points as CSS pixels on the glass. */
export const pxOfPt = (pt: number): number => pt * PX_PER_PT;

/** The pen's width in points: the pen profile's own range (pen-profile.ts), turned to points. */
export const PEN_SIZE: SizeRange = { min: ptOfPx(PEN_WIDTH.min), max: ptOfPx(PEN_WIDTH.max), step: 0 };

/** In points: the eraser's diameter and the pen's width. */
export interface ToolSizes {
  readonly eraser: number;
  readonly pen: number;
}

/** Precise rubs out only what the eraser passes over (it cuts strokes); stroke takes each stroke it touches whole. */
export const ERASER_MODES = ["precise", "stroke"] as const;
export type EraserMode = (typeof ERASER_MODES)[number];
export const ERASER_MODE_WORDS: Readonly<Record<EraserMode, string>> = { precise: "Precise", stroke: "Whole strokes" };
export const ERASER_MODE_NOTES: Readonly<Record<EraserMode, string>> = { precise: "Rubs out only where it passes", stroke: "Takes each stroke it touches" };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A value inside the range, on its step. */
export function clampSize(v: number, r: SizeRange): number {
  const stepped = r.step > 0 ? Math.round(v / r.step) * r.step : Math.round(v * 10) / 10;
  return Math.min(r.max, Math.max(r.min, stepped));
}

/**
 * The eraser's kept size: toolSizes.eraser, else an older setting's `eraser` (a number in points,
 * from before toolSizes), else the start. Nothing stored is lost.
 */
export function parseEraserSize(toolSizes: unknown, older: unknown): number {
  const o = typeof toolSizes === "object" && toolSizes !== null && !Array.isArray(toolSizes) ? (toolSizes as Record<string, unknown>) : {};
  if (finite(o.eraser)) return clampSize(o.eraser, ERASER_SIZE);
  if (finite(older)) return clampSize(older, ERASER_SIZE);
  return ERASER_SIZE.start;
}

/** The eraser's way: `eraserMode`, else an older setting's `eraser` when it was a way; precise unless chosen. */
export function parseEraserMode(v: unknown, older?: unknown): EraserMode {
  if ((ERASER_MODES as readonly unknown[]).includes(v)) return v as EraserMode;
  if ((ERASER_MODES as readonly unknown[]).includes(older)) return older as EraserMode;
  return "precise";
}

/**
 * Where a size sits along a slider, 0 at the smallest and 1 at the largest: by its logarithm, so
 * the small sizes, where a point matters, get as much of the slider as the large ones.
 */
export function sizeToFraction(v: number, r: SizeRange): number {
  const lo = Math.log(r.min);
  const hi = Math.log(r.max);
  return Math.min(1, Math.max(0, (Math.log(Math.min(r.max, Math.max(r.min, v))) - lo) / (hi - lo)));
}

/** The size at a place along a slider. */
export function fractionToSize(f: number, r: SizeRange): number {
  const lo = Math.log(r.min);
  const hi = Math.log(r.max);
  return clampSize(Math.exp(lo + Math.min(1, Math.max(0, f)) * (hi - lo)), r);
}

/** One key's change: a twentieth of the slider, or a fifth with a big step; always at least a tenth. */
export function nudgeSize(v: number, r: SizeRange, dir: 1 | -1, big = false): number {
  const f = sizeToFraction(v, r) + dir * (big ? 0.2 : 0.05);
  const next = fractionToSize(f, r);
  if (next !== v) return next;
  return clampSize(v + dir * (r.step > 0 ? r.step : 0.1), r);
}

/** One key on a size slider: arrows a little, Page keys more, Home and End the ends; null for another key. */
export function keySize(key: string, v: number, r: SizeRange): number | null {
  switch (key) {
    case "ArrowUp":
    case "ArrowRight":
      return nudgeSize(v, r, 1);
    case "ArrowDown":
    case "ArrowLeft":
      return nudgeSize(v, r, -1);
    case "PageUp":
      return nudgeSize(v, r, 1, true);
    case "PageDown":
      return nudgeSize(v, r, -1, true);
    case "Home":
      return r.min;
    case "End":
      return r.max;
    default:
      return null;
  }
}

const num = (v: number): string => String(Math.round(v * 10) / 10);
/** "12 pt", "2.5 pt". */
export const ptWords = (v: number): string => num(v) + " pt";
/** For a screen reader: "12 points", "1 point". */
export const ptSpoken = (v: number): string => num(v) + (num(v) === "1" ? " point" : " points");

/** The eraser's circle on the glass, in CSS pixels. */
export const eraserPx = (pt: number): number => pxOfPt(pt);
/** The eraser's radius on the page at a zoom, in page units. */
export const eraserRadius = (pt: number, zoom: number): number => eraserPx(pt) / 2 / Math.max(0.01, zoom);
