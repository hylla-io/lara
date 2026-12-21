/**
 * The background sender: it takes the outbox's changes to the server in batches through
 * POST /api/ops, one batch in flight at a time. Every change is idempotent by stroke id on the
 * server, so a batch sent twice (a reply lost, two tabs, a reload mid-send) does no harm. When the
 * server is out of reach it waits longer each time, with jitter, and goes again when the browser
 * says it is back online. Nothing here touches the DOM, the clock or the network: the page gives
 * it a transport and a clock, and the tests give fakes.
 */
import { type CanvasCall, type DeviceStore, isStrokeOp, opId, type OutboxEntry } from "./canvas-store.ts";

/** One op's answer, as POST /api/ops gives it. */
export type OpResult =
  | { readonly id: string; readonly ok: true; readonly already?: boolean }
  | { readonly id: string; readonly ok: false; readonly error: string; readonly message?: string };

/** What one batch came to. */
export type PostAnswer =
  | { readonly kind: "results"; readonly results: readonly OpResult[] }
  /** No answer: the server or the network is down. */
  | { readonly kind: "unreachable" }
  /** 507: the Mac's store for Lära is full. */
  | { readonly kind: "full" }
  /** 413: the batch is too big; smaller batches may pass. */
  | { readonly kind: "too-large" }
  /** 409 page-purged: the page was deleted for good on the Mac. It keeps what was sent out of sight for 30 days, and shows none of it. */
  | { readonly kind: "purged" }
  /** The whole batch was refused for a reason that sending again will not change. */
  | { readonly kind: "refused"; readonly reason: string };

/** What one canvas call came to; "ok" carries the reply's body for the page to read. */
export type CanvasAnswer =
  | { readonly kind: "ok"; readonly body: string }
  | { readonly kind: "unreachable" }
  | { readonly kind: "full" }
  | { readonly kind: "purged" }
  | { readonly kind: "refused"; readonly reason: string };

export interface OpsTransport {
  postOps(page: string, body: string): Promise<PostAnswer>;
  /** One canvas call (a section, a text block, a result, the view); without it such changes are refused. */
  canvasCall?(call: CanvasCall): Promise<CanvasAnswer>;
}

export interface SenderClock {
  now(): number;
  later(fn: () => void, ms: number): number;
  cancel(handle: number): void;
}

export interface SenderEvents {
  /** Adds the server now holds (stored now or before). */
  acked?(page: string, ids: readonly string[]): void;
  /** Adds the server holds with other content: the device keeps its own; said once by the page. */
  conflict?(page: string, ids: readonly string[]): void;
  /** Adds the server will not keep because its settings say never store ink. */
  notStored?(page: string, ids: readonly string[]): void;
  /** Entries refused for good; they stay listed until dismissed. */
  refused?(entries: readonly OutboxEntry[]): void;
  /**
   * The page was deleted for good on the Mac: these, all that waited for it, leave this sender and are not refusals to copy
   * out. The store still holds them: the page hands them to the Mac and then clears them (purged-notes.ts).
   */
  purged?(page: string, dropped: readonly OutboxEntry[]): void;
  /** Anything that changes the sync mark. */
  change?(): void;
  /** A canvas call the server took, with its reply's body. */
  canvasDone?(entry: OutboxEntry, body: string): void;
  /** One send came to an end, answered or not (failure says which), after every other event it raised. */
  attempted?(): void;
}

export const MAX_BATCH_OPS = 200;
/** Under the server's 4 MiB, with room for the page name and brackets. */
export const MAX_BATCH_CHARS = 3_800_000;
export const BACKOFF_FIRST_MS = 1000;
export const BACKOFF_MAX_MS = 30_000;

/** The wait after `failures` failed sends in a row: doubling to a cap, then between half and all of it. */
export function backoffMs(failures: number, random: number): number {
  const cap = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.max(0, failures - 1));
  return Math.round(cap * (0.5 + 0.5 * Math.min(1, Math.max(0, random))));
}

/** The body of one batch, built from each op's JSON text so nothing is serialised twice. */
export function batchBody(page: string, texts: readonly string[]): string {
  return '{"page":' + JSON.stringify(page) + ',"ops":[' + texts.join(",") + "]}";
}

export class OutboxSender {
  readonly #store: DeviceStore;
  readonly #transport: OpsTransport;
  readonly #clock: SenderClock;
  readonly #random: () => number;
  readonly #events: SenderEvents;
  /** Unanswered entries, oldest first, refused ones apart. */
  #queue: OutboxEntry[] = [];
  #refused: OutboxEntry[] = [];
  readonly #text = new Map<number, string>();
  #inFlight = false;
  #timer: number | null = null;
  #failures = 0;
  #failure: "unreachable" | "full" | null = null;
  /** Shrinks after a 413 so a smaller batch can pass; grows back after a success. */
  #limit = MAX_BATCH_OPS;
  #stopped = false;
  /** Keys of entries that have been in a batch at least once: the server may hold them already. */
  readonly #tried = new Set<number>();
  /** Keys of the entries in the batch in flight. */
  #flying = new Set<number>();

  constructor(options: { readonly store: DeviceStore; readonly transport: OpsTransport; readonly clock: SenderClock; readonly random: () => number; readonly events?: SenderEvents }) {
    this.#store = options.store;
    this.#transport = options.transport;
    this.#clock = options.clock;
    this.#random = options.random;
    this.#events = options.events ?? {};
  }

  /** Changes not yet answered. */
  get depth(): number {
    return this.#queue.length;
  }

  /** Changes waiting for one page; their ids are ink the server may not hold yet. */
  pendingIds(page: string): Set<string> {
    const out = new Set<string>();
    for (const e of this.#queue) if (e.page === page) out.add(opId(e.op));
    for (const e of this.#refused) if (e.page === page) out.add(opId(e.op));
    return out;
  }

  get refused(): readonly OutboxEntry[] {
    return this.#refused;
  }

  /** Why the last send failed while it keeps failing; null when the last one was answered. */
  get failure(): "unreachable" | "full" | null {
    return this.#failure;
  }

  get sending(): boolean {
    return this.#inFlight;
  }

  /** Takes entries in (from the store at start, or just written), and sends when it may. */
  accept(entries: readonly OutboxEntry[]): void {
    for (const e of entries) (e.refused === undefined ? this.#queue : this.#refused).push(e);
    this.#queue.sort((a, b) => a.key - b.key);
    this.#events.change?.();
    this.#pump();
  }

  /** The browser is online again, or the page came back to the front: try at once. */
  wake(): void {
    if (this.#timer !== null) {
      this.#clock.cancel(this.#timer);
      this.#timer = null;
    }
    this.#pump();
  }

  /** The entries not yet answered, oldest first: for a last send as the page goes away. */
  unsent(): readonly OutboxEntry[] {
    return [...this.#queue];
  }

  /**
   * Takes out a canvas call of this page and key that a newer one of the same key may stand in
   * for, so only the newest goes; the caller drops it from the store. A PUT or a DELETE says the
   * whole state, so one tried before is replaced too, unless it is in flight; a POST only if it
   * was never sent. Null when there is none.
   */
  takeReplaceable(page: string, key: string): OutboxEntry | null {
    const i = this.#queue.findIndex(
      (e) => e.page === page && e.op.op === "canvas" && e.op.key === key && !this.#flying.has(e.key) && (e.op.method !== "POST" || !this.#tried.has(e.key)),
    );
    if (i < 0) return null;
    const [e] = this.#queue.splice(i, 1);
    return e!;
  }

  /** Forgets refused entries: only on the person's own choice, after they were shown. */
  async dismissRefused(): Promise<void> {
    const keys = this.#refused.map((e) => e.key);
    this.#refused = [];
    await this.#store.dropOutbox(keys);
    this.#events.change?.();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== null) this.#clock.cancel(this.#timer);
    this.#timer = null;
  }

  #textOf(e: OutboxEntry): string {
    let t = this.#text.get(e.key);
    if (t === undefined) {
      t = JSON.stringify(e.op);
      this.#text.set(e.key, t);
    }
    return t;
  }

  /**
   * The next batch: the oldest page's stroke changes in order, up to the op and size limits and
   * never past one of its canvas calls; a canvas call at the head goes alone.
   */
  #nextBatch(): { page: string; entries: OutboxEntry[]; texts: string[] } | null {
    const first = this.#queue[0];
    if (!first) return null;
    if (!isStrokeOp(first.op)) return { page: first.page, entries: [first], texts: [] };
    const entries: OutboxEntry[] = [];
    const texts: string[] = [];
    let chars = 0;
    for (const e of this.#queue) {
      if (e.page !== first.page) continue;
      if (!isStrokeOp(e.op)) break;
      const t = this.#textOf(e);
      if (entries.length > 0 && (entries.length >= this.#limit || chars + t.length + 1 > MAX_BATCH_CHARS)) break;
      entries.push(e);
      texts.push(t);
      chars += t.length + 1;
    }
    return { page: first.page, entries, texts };
  }

  #pump(): void {
    if (this.#stopped || this.#inFlight || this.#timer !== null) return;
    const batch = this.#nextBatch();
    if (!batch) return;
    this.#inFlight = true;
    for (const e of batch.entries) this.#tried.add(e.key);
    this.#flying = new Set(batch.entries.map((e) => e.key));
    this.#events.change?.();
    const head = batch.entries[0]!;
    if (head.op.op === "canvas") void this.#sendCanvas(head, head.op);
    else void this.#send(batch.page, batch.entries, batch.texts);
  }

  async #sendCanvas(entry: OutboxEntry, call: CanvasCall): Promise<void> {
    let answer: CanvasAnswer;
    try {
      answer = this.#transport.canvasCall ? await this.#transport.canvasCall(call) : { kind: "refused", reason: "this page cannot send that change" };
    } catch {
      answer = { kind: "unreachable" };
    }
    this.#inFlight = false;
    this.#flying = new Set();
    if (this.#stopped) return;
    switch (answer.kind) {
      case "ok":
        this.#queue = this.#queue.filter((e) => e.key !== entry.key);
        this.#tried.delete(entry.key);
        await this.#store.dropOutbox([entry.key]);
        this.#failures = 0;
        this.#failure = null;
        this.#events.canvasDone?.(entry, answer.body);
        break;
      case "unreachable":
      case "full":
        this.#failures += 1;
        this.#failure = answer.kind;
        this.#timer = this.#clock.later(() => {
          this.#timer = null;
          this.#pump();
        }, backoffMs(this.#failures, this.#random()));
        break;
      case "purged":
        await this.#purge(entry.page);
        break;
      case "refused":
        await this.#refuse([entry], [answer.reason]);
        this.#failures = 0;
        this.#failure = null;
        break;
    }
    this.#events.change?.();
    this.#events.attempted?.();
    this.#pump();
  }

  async #send(page: string, entries: OutboxEntry[], texts: string[]): Promise<void> {
    let answer: PostAnswer;
    try {
      answer = await this.#transport.postOps(page, batchBody(page, texts));
    } catch {
      answer = { kind: "unreachable" };
    }
    this.#inFlight = false;
    this.#flying = new Set();
    if (this.#stopped) return;
    // An answer with no result for any op changed nothing; waiting keeps it from spinning.
    if (answer.kind === "results" && answer.results.length === 0 && entries.length > 0) answer = { kind: "unreachable" };
    switch (answer.kind) {
      case "results":
        await this.#settle(page, entries, answer.results);
        this.#failures = 0;
        this.#failure = null;
        this.#limit = Math.min(MAX_BATCH_OPS, this.#limit * 2);
        break;
      case "unreachable":
      case "full":
        this.#failures += 1;
        this.#failure = answer.kind;
        this.#timer = this.#clock.later(() => {
          this.#timer = null;
          this.#pump();
        }, backoffMs(this.#failures, this.#random()));
        break;
      case "purged":
        await this.#purge(page);
        break;
      case "too-large":
      case "refused":
        if (entries.length > 1) {
          // Halving finds the change at fault, and lets every other one through.
          this.#limit = Math.max(1, Math.floor(entries.length / 2));
        } else {
          const reason = answer.kind === "refused" ? answer.reason : "the change is larger than Lära on your Mac takes";
          await this.#refuse(entries, [reason]);
          this.#failures = 0;
          this.#failure = null;
        }
        break;
    }
    this.#events.change?.();
    this.#events.attempted?.();
    this.#pump();
  }

  async #settle(page: string, entries: readonly OutboxEntry[], results: readonly OpResult[]): Promise<void> {
    const done: OutboxEntry[] = [];
    const refused: OutboxEntry[] = [];
    const reasons: string[] = [];
    const acked: string[] = [];
    const conflict: string[] = [];
    const notStored: string[] = [];
    entries.forEach((e, i) => {
      const r = results[i];
      // A missing answer leaves the change queued; it goes again with the next batch.
      if (r === undefined) return;
      if (r.ok) {
        done.push(e);
        if (e.op.op === "add") acked.push(e.op.stroke.id);
      } else if (r.error === "conflict") {
        done.push(e);
        conflict.push(opId(e.op));
      } else if (r.error === "ink-not-stored") {
        done.push(e);
        notStored.push(opId(e.op));
      } else {
        refused.push(e);
        reasons.push(r.message ?? r.error);
      }
    });
    const gone = new Set([...done, ...refused].map((e) => e.key));
    this.#queue = this.#queue.filter((e) => !gone.has(e.key));
    for (const k of gone) {
      this.#text.delete(k);
      this.#tried.delete(k);
    }
    await this.#store.dropOutbox(done.map((e) => e.key));
    if (refused.length > 0) await this.#refuse(refused, reasons);
    if (acked.length > 0) this.#events.acked?.(page, acked);
    if (conflict.length > 0) this.#events.conflict?.(page, conflict);
    if (notStored.length > 0) this.#events.notStored?.(page, notStored);
  }

  /** Everything that waits for a page deleted for good leaves the queue, in one step; the page hands it over (purged-notes.ts). */
  async #purge(page: string): Promise<void> {
    const dropped = [...this.#queue, ...this.#refused].filter((e) => e.page === page);
    this.#queue = this.#queue.filter((e) => e.page !== page);
    this.#refused = this.#refused.filter((e) => e.page !== page);
    for (const e of dropped) {
      this.#text.delete(e.key);
      this.#tried.delete(e.key);
    }
    this.#failures = 0;
    this.#failure = null;
    // The store is left as it is: the page reads what it still holds, hands that to the Mac, and clears it.
    this.#events.purged?.(page, dropped);
  }

  async #refuse(entries: readonly OutboxEntry[], reasons: readonly string[]): Promise<void> {
    const keys = new Set(entries.map((e) => e.key));
    this.#queue = this.#queue.filter((e) => !keys.has(e.key));
    const marked = entries.map((e, i) => ({ ...e, refused: reasons[i] ?? reasons[0] ?? "refused" }));
    for (const e of marked) {
      this.#text.delete(e.key);
      await this.#store.refuseOutbox(e.key, e.refused);
    }
    this.#refused.push(...marked);
    this.#events.refused?.(marked);
  }
}
