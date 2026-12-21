/**
 * The canvas as one document: strokes, sections and portals, changed only by operations that
 * know their own inverse. Undo applies the inverse of the last operation; redo applies it again.
 * The history is bounded by a setting, so a long session does not hold every stroke twice forever.
 */
import type { Stroke } from "linje";
import type { Portal } from "./portals.ts";
import type { Section } from "./sections.ts";
import { moveStroke, StrokeStore } from "./store.ts";

/** A stroke and, when it is given back by undo, its old place in the drawing order. */
export interface Placed {
  readonly stroke: Stroke;
  readonly at?: number;
}

export type Op =
  | { readonly kind: "add"; readonly strokes: readonly Placed[] }
  | { readonly kind: "remove"; readonly strokes: readonly Placed[] }
  | { readonly kind: "move"; readonly ids: readonly string[]; readonly dx: number; readonly dy: number }
  | { readonly kind: "section"; readonly before: Section | null; readonly after: Section | null }
  | { readonly kind: "portal"; readonly before: Portal | null; readonly after: Portal | null }
  | { readonly kind: "batch"; readonly ops: readonly Op[] };

export function invert(op: Op): Op {
  switch (op.kind) {
    case "add":
      return { kind: "remove", strokes: op.strokes };
    case "remove":
      return { kind: "add", strokes: op.strokes };
    case "move":
      return { kind: "move", ids: op.ids, dx: -op.dx, dy: -op.dy };
    case "section":
      return { kind: "section", before: op.after, after: op.before };
    case "portal":
      return { kind: "portal", before: op.after, after: op.before };
    case "batch":
      return { kind: "batch", ops: [...op.ops].reverse().map(invert) };
  }
}

/** The undo and redo stacks: plain arrays of operations, the oldest dropped past the limit. */
export class History {
  #done: Op[] = [];
  #undone: Op[] = [];

  constructor(public limit = 200) {
    if (!Number.isInteger(limit) || limit < 0) throw new RangeError("the history limit must be a whole number, 0 or more");
  }

  push(op: Op): void {
    this.#done.push(op);
    if (this.#done.length > this.limit) this.#done.splice(0, this.#done.length - this.limit);
    this.#undone = [];
  }

  /** The operation to apply to undo, moved to the redo stack. */
  takeUndo(): Op | null {
    const op = this.#done.pop();
    if (!op) return null;
    this.#undone.push(op);
    return invert(op);
  }

  takeRedo(): Op | null {
    const op = this.#undone.pop();
    if (!op) return null;
    this.#done.push(op);
    return op;
  }

  /**
   * Forgets strokes that are gone for good (removed by the Mac, lara-delat ink-keep.ts): every add or remove of them
   * leaves both stacks, and an operation left with nothing is dropped, so undo and redo never offer them again.
   */
  forget(ids: ReadonlySet<string>): void {
    const strip = (op: Op): Op | null => {
      switch (op.kind) {
        case "add":
        case "remove": {
          const strokes = op.strokes.filter((p) => !ids.has(p.stroke.meta.id));
          return strokes.length === op.strokes.length ? op : strokes.length === 0 ? null : { kind: op.kind, strokes };
        }
        case "move": {
          const left = op.ids.filter((id) => !ids.has(id));
          return left.length === op.ids.length ? op : left.length === 0 ? null : { ...op, ids: left };
        }
        case "batch": {
          const ops = op.ops.map(strip).filter((o): o is Op => o !== null);
          return ops.length === 0 ? null : { kind: "batch", ops };
        }
        default:
          return op;
      }
    };
    this.#done = this.#done.map(strip).filter((o): o is Op => o !== null);
    this.#undone = this.#undone.map(strip).filter((o): o is Op => o !== null);
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  get depth(): number {
    return this.#done.length;
  }
}

export type BoardListener = (op: Op) => void;

export class Board {
  readonly strokes: StrokeStore;
  readonly sections = new Map<string, Section>();
  readonly portals = new Map<string, Portal>();
  readonly history: History;
  readonly #listeners = new Set<BoardListener>();

  constructor(options: { readonly historyLimit?: number; readonly tileSize?: number } = {}) {
    this.strokes = new StrokeStore(options.tileSize);
    this.history = new History(options.historyLimit ?? 200);
  }

  /** Called after every applied operation, undo and redo too; returns the way to stop listening. */
  listen(fn: BoardListener): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  /** Applies and records: the usual way to change the board. */
  do(op: Op): void {
    this.apply(op);
    this.history.push(op);
  }

  /** Records an operation already applied piece by piece, as an eraser drag is. */
  record(op: Op): void {
    this.history.push(op);
  }

  /** Applies without recording: for loading, for the pieces of a drag, and for agent results. */
  apply(op: Op): void {
    this.#apply(op);
    for (const fn of this.#listeners) fn(op);
  }

  undo(): boolean {
    const op = this.history.takeUndo();
    if (op) this.apply(op);
    return op !== null;
  }

  redo(): boolean {
    const op = this.history.takeRedo();
    if (op) this.apply(op);
    return op !== null;
  }

  /**
   * Strokes gone for good: out of the history (History.forget) and off the board, applied without recording. Returns
   * whether any was on the board.
   */
  forget(ids: Iterable<string>): boolean {
    const set = new Set(ids);
    this.history.forget(set);
    const off = this.removal(set);
    if (off.kind === "remove" && off.strokes.length > 0) this.apply(off);
    return off.kind === "remove" && off.strokes.length > 0;
  }

  /** The operation that removes these strokes, with their drawing order so undo puts them back beneath what lay over them. */
  removal(ids: Iterable<string>): Op {
    const strokes: Placed[] = [];
    for (const id of ids) {
      const stroke = this.strokes.get(id);
      const at = this.strokes.orderOf(id);
      if (stroke) strokes.push(at === undefined ? { stroke } : { stroke, at });
    }
    return { kind: "remove", strokes };
  }

  #apply(op: Op): void {
    switch (op.kind) {
      case "add":
        for (const p of op.strokes) this.strokes.put(p.stroke, p.at);
        return;
      case "remove":
        for (const p of op.strokes) this.strokes.delete(p.stroke.meta.id);
        return;
      case "move":
        for (const id of op.ids) {
          const s = this.strokes.get(id);
          if (s) this.strokes.put(moveStroke(s, op.dx, op.dy));
        }
        return;
      case "section":
        if (op.before) this.sections.delete(op.before.id);
        if (op.after) this.sections.set(op.after.id, op.after);
        return;
      case "portal":
        if (op.before) this.portals.delete(op.before.id);
        if (op.after) this.portals.set(op.after.id, op.after);
        return;
      case "batch":
        for (const o of op.ops) this.#apply(o);
        return;
    }
  }
}
