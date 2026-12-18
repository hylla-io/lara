/**
 * The plan for the picture a reader gets: the chosen strokes' region in page units, padded, and
 * the canvas size at twice the page scale, kept under the size a reader accepts.
 */
import type { Stroke } from "linje";
import { type Rect, strokesBox } from "./lasso.ts";

export interface RasterPlan {
  /** The region read, in page units. */
  readonly box: Rect;
  /** Canvas pixels per page unit. */
  readonly scale: number;
  readonly width: number;
  readonly height: number;
}

export const RASTER_SCALE = 2;
/** Longest side of the picture, in pixels. */
export const RASTER_MAX_SIDE = 4096;
export const RASTER_PAD = 16;

/** Undefined when there is nothing to draw. */
export function rasterPlan(strokes: readonly Stroke[], options: { readonly pad?: number; readonly scale?: number; readonly maxSide?: number } = {}): RasterPlan | undefined {
  const box = strokesBox(strokes, options.pad ?? RASTER_PAD);
  if (!box) return undefined;
  const want = options.scale ?? RASTER_SCALE;
  const maxSide = options.maxSide ?? RASTER_MAX_SIDE;
  const scale = Math.min(want, maxSide / Math.max(box.w, box.h));
  return { box, scale, width: Math.max(1, Math.round(box.w * scale)), height: Math.max(1, Math.round(box.h * scale)) };
}

/** The base64 part of a PNG data URL, or undefined for anything else. */
export function pngBase64(dataUrl: string): string | undefined {
  const prefix = "data:image/png;base64,";
  return dataUrl.startsWith(prefix) && dataUrl.length > prefix.length ? dataUrl.slice(prefix.length) : undefined;
}
