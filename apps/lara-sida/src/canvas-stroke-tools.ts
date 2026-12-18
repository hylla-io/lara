/**
 * The two choices on one selected stroke: "Smooth this stroke" redraws it along a smooth curve
 * with the writing kept inside it, and "Back to my ink" gives a cleaned-up or smoothed stroke back
 * as it was written. Each is one Board operation, so Undo takes it back.
 */
import { canKeepWriting, restoreOriginal, smoothStroke, type Stroke } from "linje";
import type { Op, Placed } from "lara-yta";

/** The smoothed stroke under a new id, or null when there is nothing to smooth or the writing would not fit beside it. */
export function smoothed(stroke: Stroke, id: string): Stroke | null {
  if (!canKeepWriting(stroke)) return null;
  const next = smoothStroke(stroke, { id });
  return next === stroke ? null : next;
}

/** The ink as written, for a stroke that keeps it; null for one that was never cleaned up. */
export function backToInk(stroke: Stroke): Stroke | null {
  return stroke.written === undefined ? null : restoreOriginal(stroke);
}

/** One stroke for another, in one operation: undo puts the old one back in its place. */
export function replaceOp(old: readonly Placed[], next: Stroke): Op {
  return { kind: "batch", ops: [{ kind: "remove", strokes: old }, { kind: "add", strokes: [{ stroke: next }] }] };
}
