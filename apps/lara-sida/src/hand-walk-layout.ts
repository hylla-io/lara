/**
 * Where the walk's lines sit: one row of guide lines across the turned sheet, sized so the prompt
 * fits across the screen with room to spare, never smaller than a comfortable writing size. Pure.
 */
import { DEFAULT_METRICS, type HandMetrics } from "handstil";
import type { Handed } from "./hand-walk.ts";

export interface WalkGuides {
  /** In the sheet's units (CSS pixels), y down. */
  readonly baseline: number;
  readonly xLine: number;
  readonly capLine: number;
  readonly descender: number;
  readonly xHeight: number;
}

/** The x-height for a prompt on a w by h stage: a share of the width per character, held between two sizes. */
export function walkXHeight(w: number, h: number, text: string): number {
  const n = Math.max(3, Array.from(text).length);
  const across = (w * 0.8) / (n * 0.62);
  return Math.round(Math.max(16, Math.min(across, h * 0.14, 96)));
}

/** The guide lines on a sheet of side `size`: the baseline a little below its middle. */
export function walkGuides(size: number, xHeight: number, metrics: HandMetrics = DEFAULT_METRICS): WalkGuides {
  const baseline = Math.round(size / 2 + xHeight * 0.6);
  const unit = xHeight / metrics.xHeight;
  return { baseline, xLine: baseline - xHeight, capLine: baseline - unit * metrics.capHeight, descender: baseline + unit * metrics.descent, xHeight };
}

/** The controls sit on the side away from the writing hand, where the palm does not rest. */
export const controlsSide = (handed: Handed): "left" | "right" => (handed === "left" ? "right" : "left");
