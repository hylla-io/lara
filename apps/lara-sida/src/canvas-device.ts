/**
 * The device owns the ink. Every change on the canvas is kept on this device first (the store),
 * queued for the server (the outbox), and sent in the background (the sender). On load the page
 * paints what the device holds with no network; then it asks the server only for what is new and
 * merges by stroke id: an answer adds strokes from other devices and marks what the server holds,
 * and it never removes or replaces ink the server does not know yet. Plain logic: the store, the
 * transport and the clock are given, so the tests run it all with fakes.
 */
import { type Stroke, strokeFromJson, type StrokeJson, strokeToJson } from "linje";
import type { Op, ThinLevel } from "lara-yta";
import { OutboxSender, type SenderClock, type SenderEvents } from "./canvas-sender.ts";
import { type CanvasCall, type DeviceStore, isStrokeOp, type KeptInk, type KeptView, type NewEntry, opId, type OutboxEntry } from "./canvas-store.ts";
import { capForStore, type KnownIds, thinForStore, wireOpsOf } from "./canvas-sync.ts";
import { API_OPS, type HeldCount, KEEPALIVE_MAX_CHARS, type SyncTransport } from "./canvas-transport.ts";
import { batchBody } from "./canvas-sender.ts";
import { API_CANVAS_VIEW, viewBody } from "./canvas-api.ts";
import { type Waiting, waitingOf } from "./canvas-reads.ts";
import type { WireOp } from "./wire.ts";

/** The canvas call that sends a page's view. */
export function viewCall(page: string, view: KeptView): CanvasCall {
  return { op: "canvas", method: "PUT", path: API_CANVAS_VIEW, body: viewBody(page, view), key: "view:" + page };
}

/** What a server answer changes on the canvas. */
export interface PullResult {
  /** Strokes the device did not have: from another device, or from before this device kept ink. */
  readonly add: readonly Stroke[];
  /** Kept strokes that are visible again. */
  readonly show: readonly Stroke[];
  /** Kept strokes another device hid. */
  readonly hide: readonly string[];
  /** The ink converted sections keep out of sight, left out of the load: counted per section, never sent. */
  readonly held?: readonly HeldCount[];
  /** A stroke of the answer was not followed, since it was changed here meanwhile: ask again. */
  readonly again?: boolean;
}

/**
 * The merge, by id. `pending` are ids with a change the server may not have had when it answered (not
 * acknowledged when the answer was asked for, or made since): the device's word stands for them. A stroke
 * the device holds is never replaced by the server's copy.
 */
export function mergePull(
  local: ReadonlyMap<string, { readonly hidden: boolean }>,
  pending: ReadonlySet<string>,
  answer: { readonly strokes: readonly { readonly id: string }[]; readonly hidden: readonly string[] },
): { add: string[]; show: string[]; hide: string[] } {
  const add: string[] = [];
  const show: string[] = [];
  const hide: string[] = [];
  const seen = new Set<string>();
  for (const s of answer.strokes) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    const mine = local.get(s.id);
    if (mine === undefined) add.push(s.id);
    else if (mine.hidden && !pending.has(s.id)) show.push(s.id);
  }
  for (const id of new Set(answer.hidden)) {
    const mine = local.get(id);
    if (mine !== undefined && !mine.hidden && !pending.has(id) && !seen.has(id)) hide.push(id);
  }
  return { add, show, hide };
}

/** The pending strokes the answer says otherwise of than the device does: not followed, so to be asked about again. */
function notFollowed(local: ReadonlyMap<string, { readonly hidden: boolean }>, pending: ReadonlySet<string>, answer: { readonly strokes: readonly { readonly id: string }[]; readonly hidden: readonly string[] }): string[] {
  const shown = new Set(answer.strokes.map((s) => s.id));
  const hidden = new Set(answer.hidden);
  return [...pending].filter((id) => {
    const mine = local.get(id);
    return mine !== undefined && (mine.hidden ? shown.has(id) : hidden.has(id) && !shown.has(id));
  });
}

/** A Board operation with every newly added stroke changed for keeping; what is on screen is not. */
export function mapAdds(op: Op, known: KnownIds, change: (s: Stroke) => Stroke): Op {
  switch (op.kind) {
    case "add":
      return { ...op, strokes: op.strokes.map((p) => (known.has(p.stroke.meta.id) ? p : { ...p, stroke: change(p.stroke) })) };
    case "batch":
      return { ...op, ops: op.ops.map((o) => mapAdds(o, known, change)) };
    default:
      return op;
  }
}

/**
 * The bodies of a last send as the page goes away: the stroke changes of each page as POST
 * /api/ops bodies, oldest first, as many as fit in `limit` characters all told (the browser's
 * keepalive budget). Canvas calls are left out: they go one by one, and only the PUTs, which are
 * safe to send twice. What does not fit waits in the outbox for the next visit.
 */
export function keepaliveBodies(entries: readonly NewEntry[], limit: number): { page: string; body: string }[] {
  const byPage = new Map<string, string[]>();
  for (const e of entries) {
    if (!isStrokeOp(e.op)) continue;
    const list = byPage.get(e.page) ?? [];
    list.push(JSON.stringify(e.op));
    byPage.set(e.page, list);
  }
  const out: { page: string; body: string }[] = [];
  let left = limit;
  for (const [page, texts] of byPage) {
    const taken: string[] = [];
    for (const t of texts) {
      if (batchBody(page, [...taken, t]).length > left) break;
      taken.push(t);
    }
    if (taken.length === 0) continue;
    const body = batchBody(page, taken);
    left -= body.length;
    out.push({ page, body });
  }
  return out;
}

/** The sync words with the changes the Mac refused, said first, until the person has dismissed them. */
export function withRefused(refused: number, rest: string): string {
  if (refused === 0) return rest;
  return refused + (refused === 1 ? " change was" : " changes were") + " not saved" + (rest === "all saved" ? "" : "; " + rest);
}

/**
 * The quiet sync mark in the menu panel: "all saved", "saving 3", or, while the server is out of
 * reach, how many changes wait on this device. `lasting` is false when the device store is
 * memory only, so the words do not promise the ink outlives a reload.
 */
export function syncMark(o: { readonly refused?: number; readonly depth: number; readonly failure: "unreachable" | "full" | null; readonly lasting: boolean; readonly device: string; readonly memoryOnly?: boolean; readonly notKept?: number }): string {
  if (o.memoryOnly) return "not stored: Lära on your Mac is set to keep no ink";
  const lost = o.notKept ?? 0;
  if (lost > 0) {
    // Said plainly, beside the rest: one change that could not be kept never hides the others.
    const rest = syncMark({ ...o, notKept: 0 });
    return "could not keep " + lost + " on " + o.device + (rest === "all saved" ? "" : "; " + rest);
  }
  const refused = o.refused ?? 0;
  if (refused > 0) return withRefused(refused, syncMark({ ...o, refused: 0 }));
  if (o.depth === 0) return "all saved";
  const kept = o.lasting ? o.depth + " kept on " + o.device : o.depth + " waiting; keep this page open";
  if (o.failure === "unreachable") return "offline: " + kept;
  if (o.failure === "full") return "your Mac is full: " + kept;
  return "saving " + o.depth;
}

export interface DeviceCounts {
  /** Strokes written to the device's store. */
  savedOnDevice: number;
  /** Strokes thinned for keeping after they were first kept as drawn. */
  thinned: number;
  /** Strokes the server has said it holds. */
  acked: number;
}

export class DeviceInk {
  readonly page: string;
  readonly sender: OutboxSender;
  readonly counts: DeviceCounts = { savedOnDevice: 0, thinned: 0, acked: 0 };
  readonly #store: DeviceStore;
  readonly #transport: SyncTransport;
  readonly #ink = new Map<string, KeptInk>();
  #order = 0;
  #cursor: string | null = null;
  /** Keys for entries the store could not keep: negative, so they never meet a store's key. */
  #memoryKey = -1;
  /** Set when a write to the store failed: the ink is then held in memory and sent from there. */
  storeFailed = false;
  /** The ids the device holds, asked in place: no copy of them per operation. */
  readonly #known: KnownIds = { has: (id) => this.#ink.has(id) };
  /** Strokes kept as drawn at pen-up, waiting to be thinned in idle time, by id. */
  readonly #toThin = new Map<string, Stroke>();
  /**
   * Outbox entries written but not yet handed to the sender, oldest first: a stroke kept as drawn
   * goes to the server thinned, so it waits here for the thinning (or for the page going away).
   * Once anything waits, every later entry waits behind it, so the server sees them in order.
   */
  #held: OutboxEntry[] = [];
  /**
   * Set while a thinning pass is writing: entries it has taken from #held are not with the sender
   * yet, so any entry written meanwhile waits in #held behind them (the next pass sends it).
   */
  #thinning = false;
  /** Writes started and not finished, with the changes they carry, for a last send. */
  readonly #writing = new Set<{ readonly entries: readonly NewEntry[]; readonly done: Promise<unknown> }>();
  /** The view kept on this device and not sent yet; it goes with the next real change, or as the page goes away. */
  #unsentView: KeptView | null = null;
  /** Asks for new strokes, counted together with the changes made here, and the newest ask whose answer was used. */
  #asks = 0;
  #usedAsk = 0;
  /** When each stroke was last changed here, by the same count. */
  readonly #changedAt = new Map<string, number>();
  /** The note was deleted for good on the Mac (pageGone). */
  #gone = false;
  /** Asks of canvasSent not answered yet. */
  readonly #sentAsks = new Set<{ readonly key: string; readonly tell: (sent: boolean) => void }>();

  constructor(options: { readonly page: string; readonly store: DeviceStore; readonly transport: SyncTransport; readonly clock: SenderClock; readonly random: () => number; readonly events?: SenderEvents }) {
    this.page = options.page;
    this.#store = options.store;
    this.#transport = options.transport;
    const events = options.events ?? {};
    this.sender = new OutboxSender({
      store: options.store,
      transport: options.transport,
      clock: options.clock,
      random: options.random,
      events: {
        ...events,
        acked: (page, ids) => {
          if (page === this.page) this.counts.acked += ids.length;
          events.acked?.(page, ids);
        },
        purged: (page, dropped) => {
          if (page === this.page) this.pageGone();
          events.purged?.(page, dropped);
        },
        attempted: () => {
          events.attempted?.();
          this.#tellSent();
        },
      },
    });
  }

  /**
   * The note was deleted for good on the Mac, and what this device kept of it is being cleared (purged-notes.ts): no
   * answer of the Mac's, one from before that included, is kept or shown any more, nor its cursor. What was written here
   * is still kept and sent, so that the Mac has it.
   */
  pageGone(): void {
    this.#gone = true;
  }

  /** Whether the device keeps a stroke with this id, hidden or not. */
  has(id: string): boolean {
    return this.#ink.has(id);
  }

  get size(): number {
    return this.#ink.size;
  }

  /** Reads the page and the outbox from the store, with no network; gives the strokes to paint. */
  async open(): Promise<{ visible: Stroke[]; unreadable: number }> {
    const [{ ink, cursor }, outbox] = await Promise.all([this.#store.loadPage(this.page), this.#store.loadOutbox()]);
    this.#cursor = cursor;
    const visible: Stroke[] = [];
    let unreadable = 0;
    for (const k of ink) {
      this.#ink.set(k.id, k);
      this.#order = Math.max(this.#order, k.order + 1);
      if (k.hidden) continue;
      try {
        visible.push(strokeFromJson(k.stroke));
      } catch {
        unreadable += 1;
      }
    }
    this.sender.accept(outbox);
    return { visible, unreadable };
  }

  /** Keeps one Board operation: thinned strokes and hide or show marks in the store, and the changes in the outbox. */
  async record(op: Op, level: ThinLevel): Promise<void> {
    await this.#keep(wireOpsOf(mapAdds(op, this.#known, (s) => thinForStore(s, level)), this.#known), false);
  }

  /**
   * Keeps one Board operation now, without thinning: the store's write is started before this
   * returns, in the caller's task, so a stroke lifted just before the page closes is in the
   * store's queue already. Its thinning comes later (thinKept), as a replace.
   */
  keepNow(op: Op): Promise<void> {
    const fresh: Stroke[] = [];
    const capped = mapAdds(op, this.#known, (s) => {
      const c = capForStore(s);
      fresh.push(c);
      return c;
    });
    const ops = wireOpsOf(capped, this.#known);
    for (const s of fresh) this.#toThin.set(s.meta.id, s);
    return this.#keep(ops, fresh.length > 0);
  }

  /** Whether strokes kept as drawn, or changes behind them, wait for thinning. */
  get waitingToThin(): boolean {
    return this.#toThin.size > 0 || this.#held.length > 0 || this.#writing.size > 0 || this.#thinning;
  }

  /**
   * Thins the strokes kept as drawn, in idle time: each is put again thinned, its outbox entry
   * with it, and then the waiting entries go to the sender in order. One stroke that will not thin
   * is sent as drawn; it never holds up the rest.
   */
  async thinKept(level: ThinLevel): Promise<void> {
    while (this.#writing.size > 0) await Promise.all([...this.#writing].map((w) => w.done));
    this.#thinning = true;
    try {
      await this.#thinHeld(level);
    } finally {
      this.#thinning = false;
    }
  }

  async #thinHeld(level: ThinLevel): Promise<void> {
    const held = this.#held.splice(0);
    const put: KeptInk[] = [];
    const replace: OutboxEntry[] = [];
    const out = held.map((e): OutboxEntry => {
      if (e.op.op !== "add" || e.page !== this.page) return e;
      const id = e.op.stroke.id;
      const drawn = this.#toThin.get(id);
      if (!drawn) return e;
      this.#toThin.delete(id);
      try {
        const json = strokeToJson(thinForStore(drawn, level));
        const rec = this.#ink.get(id);
        if (rec) {
          const next = { ...rec, stroke: json };
          this.#ink.set(id, next);
          put.push(next);
        }
        const entry: OutboxEntry = { ...e, op: { op: "add", stroke: json } };
        replace.push(entry);
        return entry;
      } catch {
        return e;
      }
    });
    if (put.length > 0 || replace.length > 0) {
      try {
        await this.#store.write({ put, replaceOutbox: replace });
        this.counts.thinned += replace.length;
      } catch {
        // Not replaced in the store: what goes to the server stays what the store holds, as drawn.
        this.storeFailed = true;
        this.sender.accept(held);
        return;
      }
    }
    this.sender.accept(out);
  }

  /**
   * The page goes away: every waiting entry goes to the sender as it is, and the unsent changes
   * leave once more with fetch keepalive, within its size limit, their answers never read (the
   * outbox keeps them until a later visit hears the server). Synchronous: nothing waits.
   */
  leave(): void {
    // What is sent now is the ink as drawn: it is not thinned after, so the outbox and the server agree.
    this.#toThin.clear();
    const held = this.#held.splice(0);
    if (held.length > 0) this.sender.accept(held);
    const writing = [...this.#writing].flatMap((w) => w.entries);
    let left = KEEPALIVE_MAX_CHARS;
    const view = this.#unsentView;
    if (view) {
      const call = viewCall(this.page, view);
      left -= call.body!.length;
      this.#transport.keepalive("PUT", call.path, call.body!);
      this.#unsentView = null;
    }
    for (const b of keepaliveBodies([...this.sender.unsent(), ...writing], left)) this.#transport.keepalive("POST", API_OPS, b.body);
  }

  /** Changes on their way: waiting in the sender, waiting for thinning, or being written. */
  get depth(): number {
    let writing = 0;
    for (const w of this.#writing) writing += w.entries.length;
    return this.sender.depth + this.#held.length + writing;
  }

  /**
   * Queues one canvas call (a section, a text block, a result) in the outbox, after every change
   * before it; it waits there while the server is out of reach. A call of the same key not sent
   * yet is replaced, so only the newest goes.
   */
  queueCanvas(call: Omit<CanvasCall, "op">): Promise<void> {
    return this.#keepCanvas({ op: "canvas", ...call });
  }

  /**
   * Whether the server has answered every canvas call of this key queued so far: for a request that goes past the outbox
   * and needs them there first (converting a section just made). Tries at once; false when that try gets no answer, and
   * the call then stays queued.
   */
  canvasSent(key: string): Promise<boolean> {
    if (!this.#canvasWaits(key)) return Promise.resolve(true);
    const sent = new Promise<boolean>((tell) => this.#sentAsks.add({ key, tell }));
    this.sender.wake();
    return sent;
  }

  /** Every change of this page the server has not answered: with the sender, held for thinning, or being written. */
  #unanswered(): NewEntry[] {
    return [...this.sender.unsent(), ...this.#held, ...[...this.#writing].flatMap((w) => w.entries)].filter((e) => e.page === this.page);
  }

  #canvasWaits(key: string): boolean {
    return this.#unanswered().some((e) => e.op.op === "canvas" && e.op.key === key);
  }

  /** The sections with a change the server has not answered. */
  canvasWaiting(): Waiting[] {
    return this.#unanswered().flatMap((e) => (e.op.op === "canvas" ? (waitingOf(e.op) ?? []) : []));
  }

  /** The strokes with a change the server has not answered. */
  #unansweredStrokes(): Set<string> {
    return new Set(this.#unanswered().flatMap((e) => (isStrokeOp(e.op) ? [opId(e.op)] : [])));
  }

  #tellSent(): void {
    for (const ask of [...this.#sentAsks]) {
      const waits = this.#canvasWaits(ask.key);
      if (waits && this.sender.failure === null) continue;
      this.#sentAsks.delete(ask);
      ask.tell(!waits);
    }
  }

  /**
   * Keeps the view on this device; it is sent with the next real change, or as the page goes away.
   * `send` false keeps it here only (a server with no view route).
   */
  keepView(view: KeptView, send = true): Promise<void> {
    if (send) this.#unsentView = view;
    return this.#store.write({ view: { page: this.page, view } }).then(
      () => undefined,
      () => undefined,
    );
  }

  /** The view this device kept for the page, if any. */
  loadView(): Promise<KeptView | null> {
    return this.#store.loadView(this.page).catch(() => null);
  }

  async #keepCanvas(call: CanvasCall): Promise<void> {
    const old = this.sender.takeReplaceable(this.page, call.key);
    const i = this.#held.findIndex((e) => e.op.op === "canvas" && e.op.key === call.key);
    const heldOld = i >= 0 ? this.#held.splice(i, 1)[0]! : null;
    await this.#write([], [{ page: this.page, op: call }], 0, false);
    const gone = [old, heldOld].flatMap((e) => (e && e.key > 0 ? [e.key] : []));
    if (gone.length > 0) await this.#store.dropOutbox(gone).catch(() => undefined);
  }

  /** Takes in changes an older page left in its localStorage queue. */
  async adopt(ops: readonly WireOp[]): Promise<void> {
    await this.#keep(ops, false);
  }

  #keep(ops: readonly WireOp[], hold: boolean): Promise<void> {
    const put = new Map<string, KeptInk>();
    const outbox: NewEntry[] = [];
    let adds = 0;
    const at = ++this.#asks;
    for (const w of ops) for (const id of w.kind === "add" ? [w.stroke.id] : w.ids) this.#changedAt.set(id, at);
    for (const w of ops) {
      if (w.kind === "add") {
        const id = w.stroke.id;
        const had = this.#ink.get(id);
        const rec: KeptInk = { page: this.page, id, order: had?.order ?? this.#order++, stroke: w.stroke, hidden: false };
        this.#ink.set(id, rec);
        put.set(id, rec);
        outbox.push({ page: this.page, op: { op: "add", stroke: w.stroke } });
        adds += 1;
        continue;
      }
      for (const id of w.ids) {
        const rec = this.#ink.get(id);
        if (rec) {
          const next = { ...rec, hidden: w.kind === "hide" };
          this.#ink.set(id, next);
          put.set(id, next);
        }
        outbox.push({ page: this.page, op: { op: w.kind, id } });
      }
    }
    if (outbox.length === 0) return Promise.resolve();
    return this.#write([...put.values()], outbox, adds, hold);
  }

  /**
   * One write to the store, started now; its entries go to the sender when it is done, or wait
   * (held) for thinning. The view kept since the last change rides along with a real change.
   */
  #write(put: readonly KeptInk[], entries: readonly NewEntry[], adds: number, hold: boolean): Promise<void> {
    const view = this.#unsentView;
    const outbox = view ? [...entries, { page: this.page, op: viewCall(this.page, view) }] : entries;
    this.#unsentView = null;
    let started: Promise<number[]>;
    try {
      started = this.#store.write({ put, outbox });
    } catch (e) {
      started = Promise.reject(e);
    }
    const done = started.then(
      (keys) => {
        this.counts.savedOnDevice += adds;
        return keys;
      },
      () => {
        // The store refused (full, or gone): the ink stays in memory and is still sent.
        this.storeFailed = true;
        return outbox.map(() => this.#memoryKey--);
      },
    );
    const writing = { entries: outbox, done };
    this.#writing.add(writing);
    return done.then((keys) => {
      this.#writing.delete(writing);
      const kept = outbox.map((e, i): OutboxEntry => ({ ...e, key: keys[i]! }));
      const toThin = hold && kept.some((e) => e.op.op === "add" && this.#toThin.has(e.op.stroke.id));
      if (toThin || this.#held.length > 0 || this.#thinning) this.#held.push(...kept);
      else this.sender.accept(kept);
    });
  }

  /**
   * Asks the server for what is new since the last answer and merges it; null when it did not answer. A stroke with a
   * change not acknowledged when the ask was sent, or changed since, stays as it is here: the answer may be from before.
   */
  async pull(): Promise<PullResult | null> {
    const nothing: PullResult = { add: [], show: [], hide: [] };
    if (this.#gone) return nothing;
    let asked = ++this.#asks;
    let waited = this.#unansweredStrokes();
    let answer = await this.#transport.pullStrokes(this.page, this.#cursor);
    if (answer.kind === "bad-cursor") {
      // Not one of this server's: never asked with, or kept, again.
      this.#cursor = null;
      asked = ++this.#asks;
      waited = this.#unansweredStrokes();
      answer = await this.#transport.pullStrokes(this.page, null);
    }
    if (this.#gone) return nothing;
    if (answer.kind !== "ok") return null;
    // Two asks at once are answered from the same cursor or an older one: all of an older ask's answer is in the newer's.
    if (asked < this.#usedAsk) return nothing;
    this.#usedAsk = asked;
    const decoded = new Map<string, { stroke: Stroke; json: StrokeJson }>();
    for (const item of answer.strokes) {
      try {
        const stroke = strokeFromJson(item);
        decoded.set(stroke.meta.id, { stroke, json: item as StrokeJson });
      } catch {
        // A stroke this page cannot read is left on the server, untouched.
      }
    }
    const waits = this.#unansweredStrokes();
    // A refused change stands here until it is dismissed, but the server has said its word on it: it holds no cursor.
    const refused = this.sender.pendingIds(this.page);
    for (const id of waits) refused.delete(id);
    const pending = new Set([...waited, ...waits]);
    for (const [id, at] of this.#changedAt) if (at > asked) pending.add(id);
    const said = { strokes: [...decoded.keys()].map((id) => ({ id })), hidden: answer.hidden };
    const m = mergePull(this.#ink, new Set([...pending, ...refused]), said);
    const left = notFollowed(this.#ink, pending, said).filter((id) => !refused.has(id));
    // With a stroke not followed the cursor stays, so the next ask is told of it again: another device may have changed it last.
    const cursor = left.length === 0 ? answer.cursor : this.#cursor;
    const put: KeptInk[] = [];
    const add: Stroke[] = [];
    const show: Stroke[] = [];
    for (const id of m.add) {
      const d = decoded.get(id)!;
      const rec: KeptInk = { page: this.page, id, order: this.#order++, stroke: d.json, hidden: false };
      this.#ink.set(id, rec);
      put.push(rec);
      add.push(d.stroke);
    }
    for (const id of m.show) {
      const rec = { ...this.#ink.get(id)!, hidden: false };
      this.#ink.set(id, rec);
      put.push(rec);
      try {
        show.push(strokeFromJson(rec.stroke));
      } catch {
        // Unreadable on this device: kept, not drawn.
      }
    }
    for (const id of m.hide) {
      const rec = { ...this.#ink.get(id)!, hidden: true };
      this.#ink.set(id, rec);
      put.push(rec);
    }
    this.#cursor = cursor;
    try {
      await this.#store.write({ put, cursor: { page: this.page, cursor } });
    } catch {
      this.storeFailed = true;
    }
    return { add, show, hide: m.hide, ...(answer.held !== undefined ? { held: answer.held } : {}), ...(left.some((id) => !waits.has(id)) ? { again: true } : {}) };
  }

  /**
   * A converted section's ink, for "Show my ink": what this device keeps of it, and what it does not from the server,
   * kept on the device after. Strokes hidden here (erased) are left out. Resolves [] when neither has it.
   */
  async sectionInk(region: string, ids: readonly string[]): Promise<Stroke[]> {
    const out: Stroke[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const k = this.#ink.get(id);
      if (k === undefined) missing.push(id);
      else if (!k.hidden) {
        try {
          out.push(strokeFromJson(k.stroke));
        } catch {
          // Unreadable on this device: kept, not drawn.
        }
      }
    }
    if (missing.length === 0 || this.#gone || this.#transport.sectionInk === undefined) return out;
    const list = await this.#transport.sectionInk(this.page, region);
    if (list === null || this.#gone) return out;
    const want = new Set(missing);
    const put: KeptInk[] = [];
    for (const item of list) {
      try {
        const stroke = strokeFromJson(item);
        const id = stroke.meta.id;
        if (!want.has(id) || this.#ink.has(id)) continue;
        const rec: KeptInk = { page: this.page, id, order: this.#order++, stroke: item as StrokeJson, hidden: false };
        this.#ink.set(id, rec);
        put.push(rec);
        out.push(stroke);
      } catch {
        // A stroke this page cannot read is left on the server.
      }
    }
    if (put.length > 0) await this.#store.write({ put }).catch(() => void (this.storeFailed = true));
    return out;
  }

  /** Removes strokes from the device: only when the server's settings say ink is never stored. */
  async forget(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.#ink.delete(id);
    try {
      await this.#store.write({ remove: ids.map((id) => ({ page: this.page, id })) });
    } catch {
      this.storeFailed = true;
    }
  }
}
