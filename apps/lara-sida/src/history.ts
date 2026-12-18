/**
 * The ink page's document as plain data: every stroke ever added, which are hidden, and the
 * undo and redo stacks. Each user action returns the wire operations the server must receive.
 * Undo never deletes a stroke; it hides or shows it, so redo and the server log stay simple.
 */
import type { Stroke } from "linje";

/** A change the server stores. "add" carries the stroke itself. */
export type InkOp =
  | { readonly kind: "add"; readonly stroke: Stroke }
  | { readonly kind: "hide"; readonly ids: readonly string[] }
  | { readonly kind: "show"; readonly ids: readonly string[] };

/** One undoable user action. */
export type InkAction =
  | { readonly kind: "add"; readonly id: string }
  | { readonly kind: "erase"; readonly ids: readonly string[] }
  | { readonly kind: "clear"; readonly ids: readonly string[] };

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

function idsOf(action: InkAction): readonly string[] {
  return action.kind === "add" ? [action.id] : action.ids;
}

export function undo(state: InkState): InkStep {
  const action = state.undo[state.undo.length - 1];
  if (!action) return { state, ops: [] };
  const ids = idsOf(action);
  const hide = action.kind === "add";
  const moved = { ...state, undo: state.undo.slice(0, -1), redo: [...state.redo, action] };
  return { state: withHidden(moved, ids, hide), ops: [{ kind: hide ? "hide" : "show", ids }] };
}

export function redo(state: InkState): InkStep {
  const action = state.redo[state.redo.length - 1];
  if (!action) return { state, ops: [] };
  const ids = idsOf(action);
  const hide = action.kind !== "add";
  const moved = { ...state, redo: state.redo.slice(0, -1), undo: [...state.undo, action] };
  return { state: withHidden(moved, ids, hide), ops: [{ kind: hide ? "hide" : "show", ids }] };
}
