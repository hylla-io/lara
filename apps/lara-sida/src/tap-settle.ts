/**
 * When a question that took the place of what was just tapped may be answered by a tap: once every pointer has been let
 * go and none has touched the page for a short quiet time. A second tap of a double tap, however slow, starts the quiet
 * again, so it can never land on a button the first one brought there. Plain logic: the timer and the events are given.
 */

/** No tap for this long after the last one: longer than any double tap (a slow one is about half a second). */
export const QUIET_MS = 700;

export interface TapSettle {
  /** True once a tap counts. It stays true. */
  readonly settled: boolean;
  down(pointer: number): void;
  up(pointer: number): void;
  /** The question is gone: nothing is told any more. */
  stop(): void;
}

export function tapSettle(o: { readonly later: (run: () => void, ms: number) => unknown; readonly cancel: (handle: unknown) => void; readonly onSettled: () => void; readonly quietMs?: number }): TapSettle {
  const quiet = o.quietMs ?? QUIET_MS;
  const held = new Set<number>();
  let settled = false;
  let timer: unknown = null;
  const stop = (): void => {
    if (timer !== null) o.cancel(timer);
    timer = null;
  };
  /** The quiet time begins again; with a pointer still down it does not begin at all. */
  const again = (): void => {
    if (settled) return;
    stop();
    if (held.size > 0) return;
    timer = o.later(() => {
      timer = null;
      settled = true;
      o.onSettled();
    }, quiet);
  };
  again();
  return {
    get settled() {
      return settled;
    },
    down(pointer) {
      held.add(pointer);
      again();
    },
    up(pointer) {
      held.delete(pointer);
      again();
    },
    stop,
  };
}

/** The same over the page's own pointers, from now until it has settled or is stopped. */
export function settleTaps(doc: Document, onSettled: () => void): TapSettle {
  const down = (e: PointerEvent): void => settle.down(e.pointerId);
  const up = (e: PointerEvent): void => settle.up(e.pointerId);
  const off = (): void => {
    doc.removeEventListener("pointerdown", down, true);
    doc.removeEventListener("pointerup", up, true);
    doc.removeEventListener("pointercancel", up, true);
  };
  const settle = tapSettle({
    later: (run, ms) => setTimeout(run, ms),
    cancel: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    onSettled: () => (off(), onSettled()),
  });
  doc.addEventListener("pointerdown", down, true);
  doc.addEventListener("pointerup", up, true);
  doc.addEventListener("pointercancel", up, true);
  return {
    get settled() {
      return settle.settled;
    },
    down: settle.down,
    up: settle.up,
    stop: () => (off(), settle.stop()),
  };
}

interface Box {
  readonly top: number;
  readonly height: number;
}

/**
 * Where a question opens so that the button that keeps everything lies where the tapped row was (row, on the screen).
 * keepAt: the middle of that button from the question's own top. When it cannot stand there, it opens clear of the row,
 * below it or above; and when no room is left for that either, null: the caller then keeps the deleting button off the row.
 */
export function questionTop(o: { readonly row: Box; readonly keepAt: number; readonly height: number; readonly viewport: number; readonly edge?: number }): { readonly top: number; readonly over: "keep" | "clear" } | null {
  const edge = o.edge ?? 8;
  const last = o.viewport - edge - o.height;
  const over = o.row.top + o.row.height / 2 - o.keepAt;
  if (over >= edge && over <= last) return { top: over, over: "keep" };
  const below = o.row.top + o.row.height + 4;
  if (below <= last) return { top: below, over: "clear" };
  const above = o.row.top - 4 - o.height;
  return above >= edge ? { top: above, over: "clear" } : null;
}
