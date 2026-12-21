/**
 * The board inside Zephium: the host's log (appletHost.log) is the source of truth. Every change
 * is one log.append with the kinds and payloads the server's /sync/push takes; the board is that
 * log read in local order (log.since, 500 a page) and folded by lara-delat's one reducer.
 *
 * The cursor (the last local order read) is kept in the host's kv. IndexedDB holds only a cache of
 * the entries read up to that cursor, so the next open paints at once: when the cache is gone, or
 * its cursor is not the kept one, the board reads the whole log again. Deleting it loses nothing.
 * Entries this page appended are known by id, so reading them again later adds nothing.
 */
import { strokeFromJson } from "linje";
import { isPageMark, isPageRemoved, isPageWriteKind, type LostNote, lostNotes, ownerOf, PageRemovedError, pageRowsOf, purgedOwners, purgedRefusal, stubbedKind, stubPurged, stubPurgedOwners } from "lara-delat";
import { checkLibraryPayload, formatOf, isLibraryKind, KIND_STROKE_ADD, KIND_STROKE_HIDE, KIND_STROKE_SHOW, LARA_FORMAT, OlderLaraError } from "lara-delat";
import { checkProjectPayload, ContractError, type Entry, foldCanvas, isChangeKind, isProjectKind, isPurgedStub, type Json, type LoggedEntry, MAX_PAYLOAD_BYTES, pageOfEntry, payloadBytes, readChange, titleHeads } from "lara-delat";

/** Where the kept cursor lives in the host's kv. */
export const BOARD_CURSOR_KEY = "lara.board.cursor";
/** Entries asked for at once (the host's most). */
export const SINCE_PAGE = 500;

/** One entry as log.since gives it (zephium-mobile applet/calls.rs entry_json). */
export interface HostEntry {
  readonly order: number;
  readonly id: string;
  readonly device: string;
  readonly seq: number;
  readonly time: number;
  readonly kind: string;
  readonly payload: unknown;
}

/** The part of appletHost the board uses (the whole contract: apps/lara-applet/src/host.ts). */
export interface BoardHost {
  readonly log: {
    append(entry: { kind: string; payload: Json; id: string }): Promise<{ order: number; id: string; device: string; seq: number; time: number }>;
    since(order?: number, limit?: number): Promise<{ entries: readonly HostEntry[]; last: number; more: boolean }>;
  };
  readonly kv: {
    get(key: string): Promise<unknown>;
    set(key: string, value: Json): Promise<void>;
  };
}

/** The losable cache of what was read: the entries up to a cursor. */
export interface BoardCache {
  load(): Promise<{ cursor: number; entries: LoggedEntry[] } | null>;
  save(value: { cursor: number; entries: readonly LoggedEntry[] }): Promise<void>;
}

export class MemoryBoardCache implements BoardCache {
  value: { cursor: number; entries: LoggedEntry[] } | null = null;
  async load(): Promise<{ cursor: number; entries: LoggedEntry[] } | null> {
    return this.value === null ? null : JSON.parse(JSON.stringify(this.value));
  }
  async save(value: { cursor: number; entries: readonly LoggedEntry[] }): Promise<void> {
    this.value = JSON.parse(JSON.stringify(value));
  }
}

/** A refusal before the entry reaches the log: the payload is one the server would refuse. */
export class PayloadError extends Error {
  override name = "PayloadError";
}

/**
 * Checks a payload as the server's /sync/push does (lara-server sync.ts checkEntry): lara-delat's
 * reader, the 256 KB bound, and a stroke read by linje. Throws PayloadError.
 */
export function checkPayload(kind: string, payload: Json): void {
  // A project entry (pärm) is checked by pärm's own reader, as the server's checkEntry does.
  if (isProjectKind(kind)) {
    try {
      checkProjectPayload(kind, payload);
    } catch (e) {
      throw new PayloadError((e as Error).message);
    }
    return;
  }
  // A Library entry (a page's preview or pin) by its own reader, as the server's checkEntry does.
  if (isLibraryKind(kind)) {
    try {
      checkLibraryPayload(kind, payload);
    } catch (e) {
      throw new PayloadError((e as Error).message);
    }
    return;
  }
  if (!isChangeKind(kind)) throw new PayloadError("not a kind Lära writes: " + kind);
  try {
    const change = readChange(kind, payload);
    // A purged stub is the purge of its stroke, taken as the server's checkEntry takes it (lara-delat isPurgedStubAdd).
    if (change.kind === "stroke.add" && !isPurgedStub(change.stroke)) strokeFromJson(change.stroke);
  } catch (e) {
    throw new PayloadError(e instanceof ContractError ? e.message : (e as Error).message);
  }
  if (payloadBytes(payload) > MAX_PAYLOAD_BYTES) throw new PayloadError("this change is larger than one change may be (256 KB)");
}

/**
 * Throws PagePurgedError (or ProjectPurgedError) for anything on a page or project the entries hold as deleted for good
 * (lara-delat purge.ts): it never comes back, by a write, a restore or a view.
 */
export function refuseOnPurged(kind: string, payload: Json, entries: readonly LoggedEntry[]): void {
  if (!stubbedKind(kind)) return;
  const owner = ownerOf(kind, payload);
  if (owner !== null && purgedOwners(entries.map((e) => e.entry)).has(owner)) throw purgedRefusal(owner);
}

/** Throws PageRemovedError for a page write on a page the entries hold as removed. */
export function refuseOnRemoved(kind: string, payload: Json, entries: readonly LoggedEntry[]): void {
  if (!isPageWriteKind(kind) || typeof payload !== "object" || payload === null || Array.isArray(payload)) return;
  const page = (payload as Record<string, unknown>).page;
  if (typeof page !== "string") return;
  const mine = entries.filter((e) => pageOfEntry(e.entry) === page);
  if (!mine.some((e) => isPageMark(e.entry.kind))) return;
  if (isPageRemoved(pageRowsOf(mine), mine.filter((e) => isPageMark(e.entry.kind)).map((e) => e.entry), page)) throw new PageRemovedError(page);
}

/**
 * The pen's own ink: a stroke, or a stroke hidden or shown. It is the one thing taken while the notes are in a newer form
 * than this Lära knows, since ro's log is the only place it can be kept; the Mac takes it from a Lära of any form, and an
 * entry of it changes no other. One of a group (an agent's turn) is not: a turn is kept whole or not at all.
 */
function isPenInk(kind: string, payload: Json): boolean {
  if (kind !== KIND_STROKE_ADD && kind !== KIND_STROKE_HIDE && kind !== KIND_STROKE_SHOW) return false;
  const meta = (payload as { meta?: { group?: unknown } | null } | null)?.meta;
  return meta?.group === undefined;
}

const entryOf = (e: HostEntry): LoggedEntry => ({ at: e.order, entry: { id: e.id, device: e.device, seq: e.seq, time: e.time, kind: e.kind, payload: e.payload as Json } });

export class LogBoard {
  readonly #host: BoardHost;
  readonly #cache: BoardCache;
  readonly #newId: () => string;
  /** In local order. */
  #entries: LoggedEntry[] = [];
  readonly #ids = new Set<string>();
  #cursor = 0;
  #opened: Promise<{ fromCache: boolean }> | null = null;
  #reading: Promise<number> | null = null;
  readonly #listeners = new Set<() => void>();
  /** Pages deleted for good with writing of this device the Mac never had, seen as they became stubs. */
  #lost: LostNote[] = [];
  /** The form the log's marks name (lara-delat format.ts); above the one this Lära knows the board is read, and takes ink alone (isPenInk). */
  #format = 1;
  /** The meta.seen of new entries: the server cursor this device has pulled to, when known. */
  seen: string | null = null;

  /** The form this Lära knows. */
  readonly #knows: number;

  /** knows: LARA_FORMAT; a test gives a lower one, to stand for a Lära from before the notes' form. */
  constructor(options: { readonly host: BoardHost; readonly cache: BoardCache; readonly newId?: () => string; readonly knows?: number }) {
    this.#knows = options.knows ?? LARA_FORMAT;
    this.#host = options.host;
    this.#cache = options.cache;
    this.#newId = options.newId ?? (() => crypto.randomUUID());
  }

  /** Every entry read or appended, in local order. */
  entries(): readonly LoggedEntry[] {
    return this.#entries;
  }

  /** The last local order read from the log. */
  get cursor(): number {
    return this.#cursor;
  }

  get format(): number {
    return this.#format;
  }

  /** What went with a page deleted for good that only this device had, once: the page says it (purged-notes.ts). */
  takeLost(): LostNote[] {
    return this.#lost.splice(0);
  }

  /** Told after entries come in or go out. */
  onChange(fn: () => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  /** Reads the cache (when it matches the kept cursor) and then the log after it. Once. */
  open(): Promise<{ fromCache: boolean }> {
    this.#opened ??= (async () => {
      const kept = await this.#host.kv.get(BOARD_CURSOR_KEY).catch(() => null);
      const cached = await this.#cache.load().catch(() => null);
      let fromCache = false;
      if (typeof kept === "number" && cached !== null && cached.cursor === kept) {
        for (const e of cached.entries) this.#take(e);
        this.#stub();
        this.#cursor = kept;
        fromCache = true;
      }
      const added = await this.refresh();
      // Nothing new, but the notes are in a newer form than this Lära knows: whoever listens says so at every open.
      if (added === 0 && this.#format > this.#knows) this.#tell();
      return { fromCache };
    })();
    return this.#opened;
  }

  /** Reads what the log holds after the cursor; resolves the number of entries new to the board. */
  refresh(): Promise<number> {
    if (this.#reading) return this.#reading.then(() => this.refresh());
    const run = (async () => {
      let added = 0;
      for (;;) {
        const page = await this.#host.log.since(this.#cursor, SINCE_PAGE);
        for (const e of page.entries) if (this.#take(entryOf(e))) added += 1;
        const moved = page.last > this.#cursor;
        if (moved) this.#cursor = page.last;
        if (!page.more || !moved) break;
      }
      // Ink removed for good keeps no bytes here either: its adds become stubs, as on the server (lara-delat stubPurged);
      // and a page or project deleted for good on the Mac keeps none of its entries (lara-delat stubPurgedOwners).
      if (added > 0) this.#stub();
      // The cache first, then the cursor: a cursor never names a cache that was not written.
      try {
        await this.#cache.save({ cursor: this.#cursor, entries: this.#entries.filter((e) => e.at <= this.#cursor) });
        await this.#host.kv.set(BOARD_CURSOR_KEY, this.#cursor);
      } catch {
        // A cache that cannot be written only means the next open reads the log again.
      }
      if (added > 0) this.#tell();
      return added;
    })();
    this.#reading = run;
    return run.finally(() => {
      if (this.#reading === run) this.#reading = null;
    });
  }

  /**
   * One change, as one log.append with a fresh lower-case uuid; resolves the entry once the host
   * has it on disk. The payload is checked first as the server will check it.
   */
  async append(kind: string, payload0: Json): Promise<LoggedEntry> {
    // Notes in a newer form than this Lära knows are never written over; what the pen writes is never dropped.
    if (this.#format > this.#knows && !isPenInk(kind, payload0)) throw new OlderLaraError();
    // A page or project deleted for good takes nothing; a page this device holds as removed takes no writes
    // (lara-delat page-life.ts): restored first, then written.
    refuseOnPurged(kind, payload0, this.#entries);
    refuseOnRemoved(kind, payload0, this.#entries);
    const payload = this.withBase(kind, payload0);
    const withSeen = this.seen !== null && this.seen !== "" && typeof payload === "object" && payload !== null && !Array.isArray(payload) && !("meta" in payload) ? ({ ...payload, meta: { seen: this.seen } } as Json) : payload;
    checkPayload(kind, withSeen);
    const id = this.#newId();
    const got = await this.#host.log.append({ kind, payload: withSeen, id });
    const logged: LoggedEntry = { at: got.order, entry: { id: got.id, device: got.device, seq: got.seq, time: got.time, kind, payload: withSeen } };
    this.#take(logged);
    this.#tell();
    return logged;
  }

  /**
   * A converted result and a rename name, as their base, the versions this device has seen (board.ts keepVersion):
   * a result or a name changed on another device that this one has not seen yet stays, as a conflict, not lost.
   */
  withBase(kind: string, payload: Json): Json {
    if (typeof payload !== "object" || payload === null || Array.isArray(payload) || "base" in payload) return payload;
    const p = payload as Record<string, Json>;
    const page = typeof p.page === "string" ? p.page : null;
    if (page === null) return payload;
    if (kind === "canvas.region.state" && p.state === "converted" && typeof p.region === "string") {
      const ofPage = this.#entries.filter((e) => pageOfEntry(e.entry) === page);
      return { ...p, base: [...(foldCanvas(ofPage, page).heads.get(p.region) ?? [])] };
    }
    if (kind === "page.rename") return { ...p, base: titleHeads(this.#entries.map((e) => e.entry), page) };
    return payload;
  }

  /** What was removed or deleted for good as its stub, so no byte of it stays in the board or its cache. */
  #stub(): void {
    this.#lost.push(...lostNotes(this.#entries));
    const stubbed = stubPurgedOwners(stubPurged(this.#entries));
    if (stubbed !== this.#entries) this.#entries = stubbed.slice();
  }

  /** Adds an entry not held yet, at its place in local order; false when its id is held. */
  #take(e: LoggedEntry): boolean {
    if (this.#ids.has(e.entry.id)) return false;
    this.#ids.add(e.entry.id);
    this.#format = Math.max(this.#format, formatOf(e.entry.kind, e.entry.payload) ?? 1);
    const list = this.#entries;
    let i = list.length;
    while (i > 0 && list[i - 1]!.at > e.at) i -= 1;
    list.splice(i, 0, e);
    return true;
  }

  #tell(): void {
    for (const l of this.#listeners) {
      try {
        l();
      } catch {
        // One listener that throws leaves the others told.
      }
    }
  }
}

/** The cache in IndexedDB: one database, one store, one value. Null when there is no IndexedDB. */
export async function openIdbBoardCache(name = "lara-applet-board"): Promise<BoardCache | null> {
  const factory = globalThis.indexedDB;
  if (factory === undefined) return null;
  const done = <T,>(r: IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error ?? new Error("IndexedDB request failed"));
    });
  let db: IDBDatabase;
  try {
    const open = factory.open(name, 1);
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains("board")) open.result.createObjectStore("board");
    };
    db = await done(open);
  } catch {
    return null;
  }
  return {
    async load() {
      const v = (await done(db.transaction("board", "readonly").objectStore("board").get("entries"))) as { cursor?: unknown; entries?: unknown } | undefined;
      return v && typeof v.cursor === "number" && Array.isArray(v.entries) ? { cursor: v.cursor, entries: v.entries as LoggedEntry[] } : null;
    },
    async save(value) {
      const tx = db.transaction("board", "readwrite");
      tx.objectStore("board").put({ cursor: value.cursor, entries: value.entries }, "entries");
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
        tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
      });
    },
  };
}

export type { Entry };
