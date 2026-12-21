/**
 * Where the canvas keeps its ink on the device, behind one small interface: the strokes of each
 * page, the outbox of changes the server has not taken yet, and the cursor of the last answer
 * from the server. The page uses IndexedDB (canvas-idb.ts); the tests and a browser without
 * IndexedDB use the in-memory store here. Ink is never kept in localStorage.
 */
import type { StrokeJson } from "linje";

/** One stroke as the device keeps it: the stored (thinned) form, its place, and whether it is hidden. */
export interface KeptInk {
  readonly page: string;
  readonly id: string;
  /** Drawing order on the page; larger is later. */
  readonly order: number;
  readonly stroke: StrokeJson;
  readonly hidden: boolean;
}

/**
 * A change to a section, a text block, a result or the view: one call to the canvas routes the
 * server already has, queued in the same outbox as the ink so it works offline and goes in order.
 * `key` names what it changes: a newer change of the same key that has not been tried yet takes
 * the older one's place, so a section that gains ten strokes offline is sent once.
 */
export interface CanvasCall {
  readonly op: "canvas";
  readonly method: "PUT" | "POST" | "DELETE";
  readonly path: string;
  readonly body?: string;
  readonly key: string;
}

/** One change for the server: a stroke change in the form POST /api/ops takes, or a canvas call. */
export type SyncOp =
  | { readonly op: "add"; readonly stroke: StrokeJson }
  | { readonly op: "hide"; readonly id: string }
  | { readonly op: "show"; readonly id: string }
  | CanvasCall;

/** A stroke change, the kind POST /api/ops takes. */
export type StrokeOp = Exclude<SyncOp, CanvasCall>;

export function isStrokeOp(op: SyncOp): op is StrokeOp {
  return op.op !== "canvas";
}

/** The stroke id a change is about; a canvas call's key. */
export function opId(op: SyncOp): string {
  return op.op === "add" ? op.stroke.id : op.op === "canvas" ? op.key : op.id;
}

/** The view of a page as the device keeps it. */
export interface KeptView {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface NewEntry {
  readonly page: string;
  readonly op: SyncOp;
}

/** An outbox entry: its key gives the order; `refused` holds the server's reason once it refused it. */
export interface OutboxEntry extends NewEntry {
  readonly key: number;
  readonly refused?: string;
}

/** One write, done as one transaction: strokes put, strokes removed, new outbox entries, a cursor. */
export interface DeviceWrite {
  readonly put?: readonly KeptInk[];
  readonly remove?: readonly { readonly page: string; readonly id: string }[];
  readonly outbox?: readonly NewEntry[];
  /** Outbox entries written again under their own keys: a stroke thinned after it was first kept. */
  readonly replaceOutbox?: readonly OutboxEntry[];
  readonly cursor?: { readonly page: string; readonly cursor: string | null };
  readonly view?: { readonly page: string; readonly view: KeptView };
}

/** Writing of a page that was still waiting to be sent when the page was forgotten (forgetPages). */
export interface UnsentLost {
  readonly page: string;
  /** Strokes among it. */
  readonly strokes: number;
}

/** What of these outbox entries is a person's writing on each of the pages: ink and sections, not where the page was scrolled. */
export function unsentOn(entries: readonly NewEntry[], pages: ReadonlySet<string>): UnsentLost[] {
  const lost = new Map<string, number>();
  for (const e of entries) {
    if (!pages.has(e.page) || (e.op.op === "canvas" && e.op.key.startsWith("view:"))) continue;
    lost.set(e.page, (lost.get(e.page) ?? 0) + (e.op.op === "add" ? 1 : 0));
  }
  return [...lost].map(([page, strokes]) => ({ page, strokes }));
}

export interface DeviceStore {
  /** Every stroke of a page, hidden ones too, and the page's cursor. */
  loadPage(page: string): Promise<{ ink: KeptInk[]; cursor: string | null }>;
  /** Every outbox entry of every page, oldest first. */
  loadOutbox(): Promise<OutboxEntry[]>;
  /** Writes it all or nothing; resolves the keys of the new outbox entries, in order. */
  write(change: DeviceWrite): Promise<number[]>;
  /** Removes outbox entries the server has answered. */
  dropOutbox(keys: readonly number[]): Promise<void>;
  /** Marks an entry refused, with the reason; it is kept until the person dismisses it. */
  refuseOutbox(key: number, reason: string): Promise<void>;
  /** The view this device last kept for a page, or null. */
  loadView(page: string): Promise<KeptView | null>;
  /** Drops all it holds of these pages (deleted for good on the Mac): ink, unsent changes, cursor and view. Resolves the writing among the unsent. */
  forgetPages(pages: readonly string[]): Promise<UnsentLost[]>;
  /** True when what is written outlives a reload (IndexedDB); false for memory only. */
  readonly lasting: boolean;
}

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** The store in memory: for tests, and the fallback when IndexedDB cannot be opened. */
export class MemoryDeviceStore implements DeviceStore {
  readonly lasting: boolean;
  readonly #ink = new Map<string, KeptInk>();
  readonly #outbox = new Map<number, OutboxEntry>();
  readonly #cursor = new Map<string, string | null>();
  readonly #view = new Map<string, KeptView>();
  #next = 1;
  /** When set, the next write throws this, once: for tests of a store that fails. */
  failNext: Error | null = null;
  /** Writes done, for tests that count them. */
  writes = 0;

  constructor(options: { readonly lasting?: boolean } = {}) {
    this.lasting = options.lasting ?? false;
  }

  async loadPage(page: string): Promise<{ ink: KeptInk[]; cursor: string | null }> {
    const ink = [...this.#ink.values()].filter((k) => k.page === page).sort((a, b) => a.order - b.order);
    return { ink: copy(ink), cursor: this.#cursor.get(page) ?? null };
  }

  async loadOutbox(): Promise<OutboxEntry[]> {
    return copy([...this.#outbox.values()].sort((a, b) => a.key - b.key));
  }

  async write(change: DeviceWrite): Promise<number[]> {
    this.writes += 1;
    const fail = this.failNext;
    if (fail) {
      this.failNext = null;
      throw fail;
    }
    for (const e of change.replaceOutbox ?? []) if (this.#outbox.has(e.key)) this.#outbox.set(e.key, copy(e));
    if (change.view) this.#view.set(change.view.page, copy(change.view.view));
    for (const k of change.put ?? []) this.#ink.set(k.page + "/" + k.id, copy(k));
    for (const r of change.remove ?? []) this.#ink.delete(r.page + "/" + r.id);
    if (change.cursor) this.#cursor.set(change.cursor.page, change.cursor.cursor);
    const keys: number[] = [];
    for (const e of change.outbox ?? []) {
      const key = this.#next++;
      this.#outbox.set(key, copy({ ...e, key }));
      keys.push(key);
    }
    return keys;
  }

  async loadView(page: string): Promise<KeptView | null> {
    const v = this.#view.get(page);
    return v ? copy(v) : null;
  }

  async forgetPages(pages: readonly string[]): Promise<UnsentLost[]> {
    const gone = new Set(pages);
    const lost = unsentOn([...this.#outbox.values()], gone);
    for (const [k, v] of this.#ink) if (gone.has(v.page)) this.#ink.delete(k);
    for (const [k, v] of this.#outbox) if (gone.has(v.page)) this.#outbox.delete(k);
    for (const p of gone) (this.#cursor.delete(p), this.#view.delete(p));
    return lost;
  }

  async dropOutbox(keys: readonly number[]): Promise<void> {
    for (const k of keys) this.#outbox.delete(k);
  }

  async refuseOutbox(key: number, reason: string): Promise<void> {
    const e = this.#outbox.get(key);
    if (e) this.#outbox.set(key, { ...e, refused: reason });
  }
}
