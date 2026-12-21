/**
 * Deleting a kept explainer, with Undo: the row and every copy it stands for (explainer-data.ts foldExplainers) leave
 * the list at once, and a note at the bottom says so with Undo. They are deleted for good only when the note goes
 * (after DELETE_UNDO_MS), when another delete starts, or when the page is left; Undo before that brings back all of
 * them, since nothing was deleted yet. The clock is a seam, so the waiting is tested without time passing.
 */
export const DELETE_UNDO_MS = 8000;

/** One delete waiting out its Undo: the ids of the row and its copies, and the title the note names. */
export interface PendingDelete {
  readonly ids: readonly string[];
  readonly title: string;
}

export interface DeleteClock {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface PendingDeletes {
  /** Starts a delete; one already waiting is deleted first. */
  start(p: PendingDelete): void;
  /** Takes the waiting delete back: what was brought back, or null when none waits. */
  undo(): PendingDelete | null;
  /** Deletes the waiting one now (keepalive: the page is being left). Resolves whether it was deleted. */
  flush(keepalive?: boolean): Promise<boolean>;
  /** The ids the list leaves out: while their delete waits, and after it, since a list asked for before can still arrive. */
  hidden(): ReadonlySet<string>;
}

export interface PendingDeletesDeps {
  readonly clock: DeleteClock;
  readonly ms?: number;
  /** Deletes these ids; true when every one is gone (one already gone counts as gone). */
  readonly remove: (ids: readonly string[], keepalive: boolean) => Promise<boolean>;
  /** The delete did not happen: the list shows them again and says so. */
  readonly failed: (p: PendingDelete) => void;
}

export function pendingDeletes(deps: PendingDeletesDeps): PendingDeletes {
  let waiting: { readonly p: PendingDelete; readonly timer: unknown } | null = null;
  /**
   * Ids sent for deleting: left out from then on, so no list drawn meanwhile shows them, nor one the server answered
   * before the delete and the page heard after it. An id is never used again; only a delete that fails brings it back.
   */
  const going = new Set<string>();

  const take = (): PendingDelete | null => {
    if (waiting === null) return null;
    deps.clock.clear(waiting.timer);
    const p = waiting.p;
    waiting = null;
    return p;
  };

  const flush = async (keepalive = false): Promise<boolean> => {
    const p = take();
    if (p === null) return true;
    for (const id of p.ids) going.add(id);
    let done = false;
    try {
      done = await deps.remove(p.ids, keepalive);
    } catch {
      done = false;
    }
    if (!done) {
      for (const id of p.ids) going.delete(id);
      deps.failed(p);
    }
    return done;
  };

  return {
    start(p) {
      void flush();
      waiting = { p, timer: deps.clock.set(() => void flush(), deps.ms ?? DELETE_UNDO_MS) };
    },
    undo: take,
    flush,
    hidden() {
      return new Set([...going, ...(waiting?.p.ids ?? [])]);
    },
  };
}

/** The note's words: "Deleted “Limits”." */
export const deletedWords = (title: string): string => "Deleted “" + title + "”.";
/** Said when Undo brought it back. */
export const BROUGHT_BACK = "Brought back.";
/** Said when the delete did not happen after all. */
export const NOT_DELETED = "It could not be deleted just now, so it is back in the list. Try again in a moment.";
