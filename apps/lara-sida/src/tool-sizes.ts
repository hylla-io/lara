/**
 * The sizes of the pen and the eraser, as plain data: set by dragging, never from presets, in
 * points. On an iPad a CSS pixel is one point, so a size here is its size on the glass while it is
 * used; like the pen's width, a size is taken at the zoom it is used at. Kept with how the person
 * writes (writing-settings.ts, toolSizes), synced to every device unless "Only on this device".
 */
import { PEN_WIDTH } from "./pen-profile.ts";

export interface SizeRange {
  readonly min: number;
  readonly max: number;
  /** The smallest change a value keeps; 0 for any. */
  readonly step: number;
}

/** The eraser's diameter, in points. */
export const ERASER_SIZE: SizeRange & { readonly fallback: number } = { min: 2, max: 120, step: 0, fallback: 16 };
/** The pen's width, in points: the pen profile's own range (pen-profile.ts). */
export const PEN_SIZE: SizeRange = { min: PEN_WIDTH.min, max: PEN_WIDTH.max, step: PEN_WIDTH.step };

/** In points: the eraser's diameter and the pen's width (the pen profile keeps the width it writes with). */
export interface ToolSizes {
  readonly eraser: number;
  readonly pen: number;
}

/** Precise rubs out only what the eraser passes over (it cuts strokes); stroke takes each stroke it touches whole. */
export const ERASER_MODES = ["precise", "stroke"] as const;
export type EraserMode = (typeof ERASER_MODES)[number];
export const ERASER_MODE_WORDS: Readonly<Record<EraserMode, string>> = { precise: "Precise", stroke: "Whole strokes" };

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A value inside the range, on its step. */
export function clampSize(v: number, r: SizeRange): number {
  const stepped = r.step > 0 ? Math.round(v / r.step) * r.step : Math.round(v * 10) / 10;
  return Math.min(r.max, Math.max(r.min, stepped));
}

/** Sizes as kept: each one in its range; undefined when there is nothing that reads. */
export function parseToolSizes(v: unknown): ToolSizes | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (!finite(o.eraser) && !finite(o.pen)) return undefined;
  return { eraser: clampSize(finite(o.eraser) ? o.eraser : ERASER_SIZE.fallback, ERASER_SIZE), pen: clampSize(finite(o.pen) ? o.pen : 3, PEN_SIZE) };
}

export const parseEraserMode = (v: unknown): EraserMode | undefined => ((ERASER_MODES as readonly unknown[]).includes(v) ? (v as EraserMode) : undefined);

/** The eraser's diameter in points: the kept one, else the first. */
export const eraserSizeOf = (w: { readonly toolSizes?: ToolSizes }): number => w.toolSizes?.eraser ?? ERASER_SIZE.fallback;
/** Precise unless whole strokes was chosen. */
export const eraserModeOf = (w: { readonly eraser?: EraserMode }): EraserMode => w.eraser ?? "precise";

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

/** One key's change: a twentieth of the slider, or a fifth with a big step; always at least one step. */
export function nudgeSize(v: number, r: SizeRange, dir: 1 | -1, big = false): number {
  const f = sizeToFraction(v, r) + dir * (big ? 0.2 : 0.05);
  const next = fractionToSize(f, r);
  if (next !== v || r.step === 0) return next;
  return clampSize(v + dir * r.step, r);
}

/** "12 pt", "2.5 pt". */
export function ptWords(v: number): string {
  const n = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
  return n + " pt";
}
