/**
 * The ink page's document as plain data: every stroke ever added, which are hidden, and the
 * undo and redo stacks. Each user action returns the wire operations the server must receive.
 * Undo never deletes a stroke; it hides or shows it, so redo and the server log stay simple.
 */
import { restoreOriginal, type Stroke } from "linje";

/** A change the server stores. "add" carries the stroke itself. */
export type InkOp =
  | { readonly kind: "add"; readonly stroke: Stroke }
  | { readonly kind: "hide"; readonly ids: readonly string[] }
  | { readonly kind: "show"; readonly ids: readonly string[] };

/** One undoable user action. */
export type InkAction =
  | { readonly kind: "add"; readonly id: string }
  | { readonly kind: "erase"; readonly ids: readonly string[] }
  | { readonly kind: "clear"; readonly ids: readonly string[] }
  /** A move adds moved copies under new ids and hides the originals, so the server log stays append-only. */
  | { readonly kind: "move"; readonly from: readonly string[]; readonly to: readonly string[] }
  /**
   * A stroke hold-to-clean-up redrew: `id` is the clean stroke, `written` the id of the ink as
   * written, which the clean stroke carries (linje's restoreOriginal). Undo shows that ink; it is
   * sent to the server only then, so a kept snap stores the writing once, inside the clean stroke.
   */
  | { readonly kind: "clean"; readonly id: string; readonly written: string };

export interface InkState {
  /** Every stroke added, oldest first, hidden ones included. */
  readonly strokes: readonly Stroke[];
  readonly hidden: ReadonlySet<string>;
  readonly undo: readonly InkAction[];
  readonly redo: readonly InkAction[];
}

export interface InkStep {
  readonly state: InkState;
  /** What to send to the server, in order; empty when nothing changed. */
  readonly ops: readonly InkOp[];
}

/** How many actions undo keeps. */
export const UNDO_LIMIT = 500;

export function emptyInk(): InkState {
  return { strokes: [], hidden: new Set(), undo: [], redo: [] };
}

export function visibleStrokes(state: InkState): Stroke[] {
  return state.strokes.filter((s) => !state.hidden.has(s.meta.id));
}

function hasStroke(state: InkState, id: string): boolean {
  return state.strokes.some((s) => s.meta.id === id);
}

function withHidden(state: InkState, ids: readonly string[], hide: boolean): InkState {
  const hidden = new Set(state.hidden);
  for (const id of ids) {
    if (hide) hidden.add(id);
    else hidden.delete(id);
  }
  return { ...state, hidden };
}

/** Applies a stored operation (from the server or the unsent queue) without touching undo. */
export function applyOp(state: InkState, op: InkOp): InkState {
  if (op.kind === "add") {
    if (hasStroke(state, op.stroke.meta.id)) return state;
    return { ...state, strokes: [...state.strokes, op.stroke] };
  }
  return withHidden(state, op.ids, op.kind === "hide");
}

function pushUndo(state: InkState, action: InkAction): InkState {
  const undo = [...state.undo, action];
  return { ...state, undo: undo.length > UNDO_LIMIT ? undo.slice(-UNDO_LIMIT) : undo, redo: [] };
}

export function addStroke(state: InkState, stroke: Stroke): InkStep {
  if (hasStroke(state, stroke.meta.id)) return { state, ops: [] };
  const next = pushUndo({ ...state, strokes: [...state.strokes, stroke] }, { kind: "add", id: stroke.meta.id });
  return { state: next, ops: [{ kind: "add", stroke }] };
}

/** Hides the given strokes that are visible now, as one undoable action. */
export function eraseStrokes(state: InkState, ids: readonly string[]): InkStep {
  const live = new Set(visibleStrokes(state).map((s) => s.meta.id));
  const hit = [...new Set(ids)].filter((id) => live.has(id));
  if (hit.length === 0) return { state, ops: [] };
  const next = pushUndo(withHidden(state, hit, true), { kind: "erase", ids: hit });
  return { state: next, ops: [{ kind: "hide", ids: hit }] };
}

export function clearAll(state: InkState): InkStep {
  const ids = visibleStrokes(state).map((s) => s.meta.id);
  if (ids.length === 0) return { state, ops: [] };
  const next = pushUndo(withHidden(state, ids, true), { kind: "clear", ids });
  return { state: next, ops: [{ kind: "hide", ids }] };
}

/** The result of a move: the step, and the ids the moved strokes now have, in the order given. */
export interface MoveStep extends InkStep {
  readonly ids: readonly string[];
}

/**
 * Moves the given visible strokes by (dx, dy) as one undoable action. Each moved stroke is a
 * copy under a new id from `makeId`; the original is hidden.
 */
export function moveStrokes(
  state: InkState,
  options: { readonly ids: readonly string[]; readonly dx: number; readonly dy: number; readonly makeId: () => string },
): MoveStep {
  const { dx, dy, makeId } = options;
  const wanted = new Set(options.ids);
  const picked = visibleStrokes(state).filter((s) => wanted.has(s.meta.id));
  if (picked.length === 0 || !Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) {
    return { state, ops: [], ids: picked.map((s) => s.meta.id) };
  }
  const copies: Stroke[] = picked.map((s) => ({
    meta: { ...s.meta, id: makeId() },
    samples: s.samples.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
  }));
  const from = picked.map((s) => s.meta.id);
  const to = copies.map((s) => s.meta.id);
  const added = { ...state, strokes: [...state.strokes, ...copies] };
  const next = pushUndo(withHidden(added, from, true), { kind: "move", from, to });
  const ops: InkOp[] = [...copies.map((stroke): InkOp => ({ kind: "add", stroke })), { kind: "hide", ids: from }];
  return { state: next, ops, ids: to };
}

/**
 * Adds a stroke that hold-to-clean-up made, as one undoable action whose undo brings back the ink
 * as written. A stroke with no written ink inside it is added as plain ink.
 */
export function addCleaned(state: InkState, clean: Stroke): InkStep {
  if (clean.written === undefined || clean.written.id === clean.meta.id) return addStroke(state, clean);
  if (hasStroke(state, clean.meta.id)) return { state, ops: [] };
  const next = pushUndo({ ...state, strokes: [...state.strokes, clean] }, { kind: "clean", id: clean.meta.id, written: clean.written.id });
  return { state: next, ops: [{ kind: "add", stroke: clean }] };
}

/**
 * Puts `to` in the place of the visible stroke `from`, as one undoable action: "smooth this
 * stroke", or the ink as written brought back. A stroke already known (hidden) is shown again
 * rather than added twice, so the server never sees the same id added again.
 */
export function replaceStroke(state: InkState, from: string, to: Stroke): InkStep {
  if (from === to.meta.id || !visibleStrokes(state).some((s) => s.meta.id === from)) return { state, ops: [] };
  const known = hasStroke(state, to.meta.id);
  const added = known ? state : { ...state, strokes: [...state.strokes, to] };
  const next = pushUndo(withHidden(withHidden(added, [from], true), [to.meta.id], false), { kind: "move", from: [from], to: [to.meta.id] });
  const ops: InkOp[] = known ? [{ kind: "hide", ids: [from] }, { kind: "show", ids: [to.meta.id] }] : [{ kind: "add", stroke: to }, { kind: "hide", ids: [from] }];
  return { state: next, ops };
}

/** The ids an action shows and hides when it is done; undo swaps them. */
function effect(action: InkAction): { show: readonly string[]; hide: readonly string[] } {
  switch (action.kind) {
    case "add":
      return { show: [action.id], hide: [] };
    case "clean":
      return { show: [action.id], hide: [action.written] };
    case "erase":
    case "clear":
      return { show: [], hide: action.ids };
    case "move":
      return { show: action.to, hide: action.from };
  }
}

function applyEffect(state: InkState, show: readonly string[], hide: readonly string[]): InkStep {
  let next = state;
  const ops: InkOp[] = [];
  if (hide.length > 0) {
    next = withHidden(next, hide, true);
    ops.push({ kind: "hide", ids: hide });
  }
  if (show.length > 0) {
    next = withHidden(next, show, false);
    ops.push({ kind: "show", ids: show });
  }
  return { state: next, ops };
}

export function undo(state: InkState): InkStep {
  const action = state.undo[state.undo.length - 1];
  if (!action) return { state, ops: [] };
  const { show, hide } = effect(action);
  const moved = { ...state, undo: state.undo.slice(0, -1), redo: [...state.redo, action] };
  if (action.kind === "clean" && !hasStroke(state, action.written)) {
    // The ink as written was never sent: it comes out of the clean stroke now, under its own id.
    const clean = state.strokes.find((s) => s.meta.id === action.id);
    if (clean === undefined) return applyEffect(moved, hide, show);
    const original = restoreOriginal(clean);
    const step = applyEffect({ ...moved, strokes: [...moved.strokes, original] }, [], show);
    return { state: step.state, ops: [{ kind: "add", stroke: original }, ...step.ops] };
  }
  return applyEffect(moved, hide, show);
}

export function redo(state: InkState): InkStep {
  const action = state.redo[state.redo.length - 1];
  if (!action) return { state, ops: [] };
  const { show, hide } = effect(action);
  const moved = { ...state, redo: state.redo.slice(0, -1), undo: [...state.undo, action] };
  return applyEffect(moved, show, hide);
}
