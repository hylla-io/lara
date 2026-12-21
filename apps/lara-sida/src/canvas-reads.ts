/**
 * A page's sections and portals against GET /api/canvas. The answer says what the server held when it read its log, and
 * can arrive after the page has changed a section, sent it and had it acknowledged. So each read is remembered as it
 * is asked for, with the changes not acknowledged then, and its answer is taken item by item: the page's own word
 * stands for an item with a change that waited when the read was asked for, was made since, or waits now; for every
 * other item the server's word is taken, one it no longer has included. When an item was kept against the answer and
 * nothing of it waits any more, the canvas is read again, so what another device did to it is not missed.
 *
 * Every change to a section or portal goes through HeldItems, which notes it: no place that changes one can forget to.
 * Plain logic: no DOM, no network, no clock.
 */
import type { CanvasCall } from "./canvas-store.ts";

/** An item with a change the server has not acknowledged; gone: the change takes it away. */
export interface Waiting {
  readonly id: string;
  readonly gone: boolean;
}

/** The section a queued canvas call changes ("region:<id>", "result:<id>:<n>"); null for the view. */
export function waitingOf(call: Pick<CanvasCall, "key" | "method">): Waiting | null {
  if (call.key.startsWith("region:")) return { id: call.key.slice("region:".length), gone: call.method === "DELETE" };
  if (call.key.startsWith("result:")) return { id: call.key.slice("result:".length, call.key.lastIndexOf(":")), gone: false };
  return null;
}

/** One read, as it was asked for. */
export interface Asked {
  readonly at: number;
  readonly waiting: ReadonlyMap<string, boolean>;
}

export class CanvasReads {
  readonly #waiting: () => Iterable<Waiting>;
  #now = 0;
  #used = 0;
  /** When each item was last changed on this page, by a person or by the server's answer to their change. */
  readonly #changed = new Map<string, number>();

  constructor(waiting: () => Iterable<Waiting>) {
    this.#waiting = waiting;
  }

  /** An item was changed here. */
  changed(id: string): void {
    this.#changed.set(id, ++this.#now);
  }

  /** Whether this page has changed the item, or taken it away, since it was opened. */
  touched(id: string): boolean {
    return this.#changed.has(id);
  }

  #waits(): Map<string, boolean> {
    const out = new Map<string, boolean>();
    for (const w of this.#waiting()) out.set(w.id, w.gone || (out.get(w.id) ?? false));
    return out;
  }

  /** Whether a change to the item is not acknowledged yet. */
  waits(id: string): boolean {
    return this.#waits().has(id);
  }

  /** A read is asked for now. */
  ask(): Asked {
    return { at: ++this.#now, waiting: this.#waits() };
  }

  /**
   * Takes one answer into what the page holds: the lists of one read, each with its items. Null when a newer read's
   * answer was taken already; else whether the canvas is to be read again.
   */
  take(asked: Asked, lists: readonly HeldList[]): { readonly again: boolean } | null {
    if (asked.at < this.#used) return null;
    this.#used = asked.at;
    const now = this.#waits();
    let again = false;
    for (const { held, answer } of lists) {
      /** Whether the page's word stands for this item. A change waiting from an earlier visit says nothing of how the item looks, unless it takes it away. */
      const mine = (id: string): boolean => {
        if ((this.#changed.get(id) ?? 0) > asked.at) return true;
        const waiting = now.get(id) ?? asked.waiting.get(id);
        return waiting !== undefined && (waiting || held.has(id) || this.touched(id));
      };
      const theirs = new Map(answer.map((x) => [x.id, x]));
      for (const id of new Set([...held.keys(), ...theirs.keys()])) {
        const got = theirs.get(id);
        if (!mine(id)) held.take(id, got);
        else if (!now.has(id) && JSON.stringify(got) !== JSON.stringify(held.get(id))) again = true;
      }
    }
    return { again };
  }
}

interface Item {
  readonly id: string;
}

export interface HeldList<T extends Item = Item> {
  readonly held: HeldItems<T>;
  readonly answer: readonly T[];
}

/** The items the page holds, by id: a Map whose every change is noted, but for what a read's answer says (take). */
export class HeldItems<T extends Item> extends Map<string, T> {
  readonly #reads: CanvasReads;

  constructor(reads: CanvasReads) {
    super();
    this.#reads = reads;
  }

  override set(id: string, item: T): this {
    this.#reads.changed(id);
    return super.set(id, item);
  }

  override delete(id: string): boolean {
    this.#reads.changed(id);
    return super.delete(id);
  }

  /** The server's word for one item; undefined: it has none. */
  take(id: string, item: T | undefined): void {
    if (item === undefined) super.delete(id);
    else super.set(id, item);
  }
}
