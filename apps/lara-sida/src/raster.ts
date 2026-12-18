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

/** Most bytes a read request's body may have; the server takes up to 8 MiB, this leaves room. */
export const READ_BODY_MAX = 6 * 1024 * 1024;
/** Below this many canvas pixels per page unit, handwriting is too small to read. */
export const RASTER_MIN_SCALE = 0.25;

/**
 * A smaller plan for a picture whose request came to `bytes`, aiming under `budget`: the side
 * shrinks by the square root of the ratio, with a margin, since PNG bytes follow the pixel count.
 * Undefined when the picture is already as small as it may be.
 */
export function shrinkPlan(plan: RasterPlan, bytes: number, budget = READ_BODY_MAX): RasterPlan | undefined {
  if (bytes <= budget) return plan;
  const scale = plan.scale * Math.min(0.9, Math.sqrt(budget / bytes) * 0.9);
  if (scale < RASTER_MIN_SCALE) return undefined;
  const { box } = plan;
  return { box, scale, width: Math.max(1, Math.round(box.w * scale)), height: Math.max(1, Math.round(box.h * scale)) };
}

/** The base64 part of a PNG data URL, or undefined for anything else. */
export function pngBase64(dataUrl: string): string | undefined {
  const prefix = "data:image/png;base64,";
  return dataUrl.startsWith(prefix) && dataUrl.length > prefix.length ? dataUrl.slice(prefix.length) : undefined;
}
