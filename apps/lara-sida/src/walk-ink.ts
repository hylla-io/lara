/**
 * The ink of one prompt in the walk, with its own undo and redo: each stroke written, each pass of
 * the eraser, and Again (all cleared) is one step. Next takes the ink in and starts afresh. Plain data.
 */
import type { Stroke } from "linje";

type Step =
  | { readonly kind: "add"; readonly stroke: Stroke }
  | { readonly kind: "remove"; readonly removed: readonly { readonly stroke: Stroke; readonly at: number }[] }
  /** A pass of the precise eraser: the ink before and after (cut strokes become pieces). */
  | { readonly kind: "swap"; readonly before: readonly Stroke[]; readonly after: readonly Stroke[] };

export interface WalkInk {
  readonly strokes: readonly Stroke[];
  readonly past: readonly Step[];
  readonly future: readonly Step[];
}

export const EMPTY_INK: WalkInk = { strokes: [], past: [], future: [] };
const MAX_STEPS = 200;

const push = (ink: WalkInk, strokes: readonly Stroke[], step: Step): WalkInk => ({ strokes, past: [...ink.past, step].slice(-MAX_STEPS), future: [] });

export function addStroke(ink: WalkInk, stroke: Stroke): WalkInk {
  return push(ink, [...ink.strokes, stroke], { kind: "add", stroke });
}

/** The strokes with these ids taken away, as one step; the same ink when none is there. */
export function removeStrokes(ink: WalkInk, ids: readonly string[]): WalkInk {
  const gone = new Set(ids);
  const removed = ink.strokes.flatMap((stroke, at) => (gone.has(stroke.meta.id) ? [{ stroke, at }] : []));
  if (removed.length === 0) return ink;
  return push(ink, ink.strokes.filter((s) => !gone.has(s.meta.id)), { kind: "remove", removed });
}

/** The ink replaced by what an eraser pass left, as one step; the same ink when nothing changed. */
export function replaceStrokes(ink: WalkInk, after: readonly Stroke[]): WalkInk {
  const same = after.length === ink.strokes.length && after.every((s, i) => s === ink.strokes[i]);
  if (same) return ink;
  return push(ink, [...after], { kind: "swap", before: ink.strokes, after: [...after] });
}

/** Everything cleared, as one step (Again). */
export const clearInk = (ink: WalkInk): WalkInk => removeStrokes(ink, ink.strokes.map((s) => s.meta.id));

function undoStep(strokes: readonly Stroke[], step: Step): Stroke[] {
  if (step.kind === "swap") return [...step.before];
  if (step.kind === "add") return strokes.filter((s) => s.meta.id !== step.stroke.meta.id);
  const out = [...strokes];
  for (const r of [...step.removed].sort((a, b) => a.at - b.at)) out.splice(Math.min(r.at, out.length), 0, r.stroke);
  return out;
}

function redoStep(strokes: readonly Stroke[], step: Step): Stroke[] {
  if (step.kind === "swap") return [...step.after];
  if (step.kind === "add") return [...strokes, step.stroke];
  const gone = new Set(step.removed.map((r) => r.stroke.meta.id));
  return strokes.filter((s) => !gone.has(s.meta.id));
}

/** One step back; null when there is none. */
export function undoInk(ink: WalkInk): WalkInk | null {
  const step = ink.past.at(-1);
  if (!step) return null;
  return { strokes: undoStep(ink.strokes, step), past: ink.past.slice(0, -1), future: [...ink.future, step] };
}

/** One step forward again; null when there is none. */
export function redoInk(ink: WalkInk): WalkInk | null {
  const step = ink.future.at(-1);
  if (!step) return null;
  return { strokes: redoStep(ink.strokes, step), past: [...ink.past, step], future: ink.future.slice(0, -1) };
}
