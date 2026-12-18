/**
 * The change log: every entry from every device, and from the Mac's own page, in one
 * append-only JSON-lines file, data/log/changes.jsonl. Each line is {"at": n, "entry": {...}},
 * n the arrival position from 1. On start the file is read once into an index (ids, positions,
 * byte ranges, targets); entries are read back from the file by byte range.
 *
 * Nothing is overwritten: an entry id already held is not stored again, and two entries that
 * touch the same thing are both kept (see conflicts()). The file system is behind LogFiles.
 *
 * An append that fails may leave part of its bytes in the file. The index is then read again
 * from the file before the next write, so later entries are indexed at their true offsets; a
 * line cut short is skipped as at start, and a whole line the failed write left is held.
 */
import { mkdir, open, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type Conflict,
  ContractError,
  conflicts as findConflicts,
  cursorAt,
  cursorPosition,
  type Entry,
  entryTargets,
  type LoggedEntry,
  type PullReply,
  validateEntry,
} from "lara-delat";

export interface LogFiles {
  /** Appends bytes, making the folder (mode 0700) and file (mode 0600) when needed. */
  append(path: string, bytes: Uint8Array): Promise<void>;
  /** The whole file, or null when it does not exist. */
  readAll(path: string): Promise<Uint8Array | null>;
  readRange(path: string, start: number, end: number): Promise<Uint8Array>;
  /** File names in a folder; empty when it does not exist. */
  list(dir: string): Promise<string[]>;
}

export const nodeLogFiles: LogFiles = {
  // fsync (FileHandle.sync, which Bun implements) before the write counts as done.
  async append(path, bytes) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const handle = await open(path, "a", 0o600);
    try {
      let done = 0;
      while (done < bytes.length) {
        const { bytesWritten } = await handle.write(bytes, done, bytes.length - done);
        if (bytesWritten <= 0) throw new Error("the change log could not be written");
        done += bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  async readAll(path) {
    try {
      return new Uint8Array(await readFile(path));
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return null;
      throw e;
    }
  },
  async readRange(path, start, end) {
    return new Uint8Array(await Bun.file(path).slice(start, end).arrayBuffer());
  },
  async list(dir) {
    try {
      return await readdir(dir);
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return [];
      throw e;
    }
  },
};

/** The log refuses a write that would pass a cap; the server answers 507 with the message. */
export class CapError extends Error {
  override name = "CapError";
}

export interface SeqGap {
  readonly device: string;
  /** Missing seq numbers as inclusive ranges. */
  readonly missing: readonly (readonly [number, number])[];
}

/** What the index knows of an entry without reading it from the file. */
export interface IndexRow {
  readonly at: number;
  readonly id: string;
  readonly device: string;
  readonly seq: number;
  /** The entry's own time, epoch milliseconds as its device gave it. */
  readonly time: number;
  readonly kind: string;
  readonly page: string | null;
  readonly targets: readonly string[];
}

interface Row extends IndexRow {
  readonly offset: number;
  readonly length: number;
}

export interface Caps {
  /** Most distinct pages the log may name. */
  readonly maxPages: number;
  /** Most bytes the log file and the blobs may take together. */
  readonly maxBytes: number;
  /** Bytes held outside the log (the blobs), counted against maxBytes. */
  readonly otherBytes: () => number;
}

export interface AppendResult {
  /** Every id of the batch the log now holds, in batch order. */
  readonly have: readonly string[];
  readonly added: readonly LoggedEntry[];
  /** Devices whose seq numbers have a hole after this write. */
  readonly gaps: readonly SeqGap[];
}

/** What a local writer sees while it holds the write turn. */
export interface LocalTurn {
  readonly head: number;
  nextSeq(device: string): number;
  has(target: string): boolean;
  hasId(id: string): boolean;
}

export interface ChangeLog {
  /** Stores the entries not yet held. Refuses the whole batch on a cap. */
  append(entries: readonly Entry[]): Promise<AppendResult>;
  /** Builds entries while no other write runs, then stores them; build may return none. */
  appendLocal(build: (turn: LocalTurn) => readonly Entry[]): Promise<AppendResult>;
  /** Entries after a cursor that did not come from device, in arrival order. */
  pull(options: { device: string; after: string; limit: number }): Promise<PullReply>;
  /** Entries naming a page, in arrival order. */
  entriesOfPage(page: string): Promise<LoggedEntry[]>;
  /** The index rows, in arrival order; nothing is read from the file. */
  rows(): readonly IndexRow[];
  /** The entries whose index rows pass the test, in arrival order. */
  select(test: (row: IndexRow) => boolean): Promise<LoggedEntry[]>;
  all(): Promise<LoggedEntry[]>;
  conflicts(): Promise<Conflict[]>;
  gaps(): SeqGap[];
  head(): number;
  bytes(): number;
  pages(): number;
  /** Lines that could not be read at start, such as one cut short by a crash. */
  readonly skipped: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function pageOf(entry: Entry): string | null {
  const p = entry.payload;
  if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
  const page = (p as Record<string, unknown>).page;
  return typeof page === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(page) ? page : null;
}

function rangesMissing(seqs: ReadonlySet<number>): [number, number][] {
  const sorted = [...seqs].sort((a, b) => a - b);
  const out: [number, number][] = [];
  let expect = 1;
  for (const s of sorted) {
    if (s > expect) out.push([expect, s - 1]);
    expect = s + 1;
  }
  return out;
}

/** The largest number, or 0 for none. A loop, since spreading a large set overflows the stack. */
export function highestOf(values: Iterable<number>): number {
  let top = 0;
  for (const v of values) if (v > top) top = v;
  return top;
}

export async function openChangeLog(options: { dir: string; files?: LogFiles; caps?: Caps }): Promise<ChangeLog> {
  const files = options.files ?? nodeLogFiles;
  const path = join(options.dir, "log", "changes.jsonl");
  let rows: Row[] = [];
  let byId = new Map<string, Row>();
  let seqs = new Map<string, Set<number>>();
  let targets = new Set<string>();
  let pages = new Set<string>();
  let size = 0;
  let skipped = 0;
  let needsNewline = false;
  /** Set when an append failed and the index may no longer match the file. */
  let stale = false;

  const index = (entry: Entry, at: number, offset: number, length: number): Row => {
    const row: Row = { at, id: entry.id, device: entry.device, seq: entry.seq, time: entry.time, kind: entry.kind, page: pageOf(entry), targets: entryTargets(entry), offset, length };
    rows.push(row);
    byId.set(row.id, row);
    let s = seqs.get(row.device);
    if (!s) seqs.set(row.device, (s = new Set()));
    s.add(row.seq);
    for (const t of row.targets) targets.add(t);
    if (row.page !== null) pages.add(row.page);
    return row;
  };

  /** Reads the whole file into a fresh index. */
  const load = async (): Promise<void> => {
    const raw = (await files.readAll(path)) ?? new Uint8Array();
    rows = [];
    byId = new Map();
    seqs = new Map();
    targets = new Set();
    pages = new Set();
    size = raw.length;
    skipped = 0;
    needsNewline = false;
    let start = 0;
    for (let i = 0; i <= raw.length; i++) {
      if (i < raw.length && raw[i] !== 10) continue;
      if (i === raw.length) {
        if (start < raw.length) {
          skipped += 1;
          needsNewline = true;
        }
        break;
      }
      const line = raw.subarray(start, i);
      const offset = start;
      start = i + 1;
      if (line.length === 0) continue;
      try {
        const value = JSON.parse(decoder.decode(line)) as { at?: unknown; entry?: unknown };
        const entry = validateEntry(value.entry);
        const at = value.at;
        const last = rows.at(-1)?.at ?? 0;
        if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= last || byId.has(entry.id)) throw new Error("out of order");
        index(entry, at, offset, line.length);
      } catch {
        skipped += 1;
      }
    }
    stale = false;
  };

  await load();
  const skippedAtStart = skipped;

  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  const read = async (row: Row): Promise<LoggedEntry> => {
    const bytes = await files.readRange(path, row.offset, row.offset + row.length);
    const value = JSON.parse(decoder.decode(bytes)) as { entry: unknown };
    return { at: row.at, entry: validateEntry(value.entry) };
  };

  const gaps = (): SeqGap[] => {
    const out: SeqGap[] = [];
    for (const [device, s] of seqs) {
      const missing = rangesMissing(s);
      if (missing.length > 0) out.push({ device, missing });
    }
    return out;
  };

  const store = async (entries: readonly Entry[]): Promise<AppendResult> => {
    if (stale) await load();
    const fresh: Entry[] = [];
    const ids = new Set<string>();
    for (const e of entries) {
      if (byId.has(e.id) || ids.has(e.id)) continue;
      ids.add(e.id);
      fresh.push(e);
    }
    let at = rows.at(-1)?.at ?? 0;
    const lines = fresh.map((entry) => encoder.encode(JSON.stringify({ at: ++at, entry }) + "\n"));
    const prefix = needsNewline && lines.length > 0 ? 1 : 0;
    const total = lines.reduce((n, l) => n + l.length, prefix);
    if (options.caps && lines.length > 0) {
      const newPages = new Set(fresh.map(pageOf).filter((p): p is string => p !== null && !pages.has(p)));
      if (pages.size + newPages.size > options.caps.maxPages) throw new CapError("refused: this would pass the cap of " + options.caps.maxPages + " pages");
      if (size + total + options.caps.otherBytes() > options.caps.maxBytes) throw new CapError("refused: this would pass the cap of " + options.caps.maxBytes + " stored bytes");
    }
    if (lines.length > 0) {
      const all = new Uint8Array(total);
      if (prefix) all[0] = 10;
      let o = prefix;
      for (const l of lines) {
        all.set(l, o);
        o += l.length;
      }
      try {
        await files.append(path, all);
      } catch (e) {
        stale = true;
        // Read the file again now; if that fails too, the next write tries before it appends.
        await load().catch(() => undefined);
        throw e;
      }
      needsNewline = false;
    }
    const added: LoggedEntry[] = [];
    let offset = size + prefix;
    at = rows.at(-1)?.at ?? 0;
    for (let i = 0; i < fresh.length; i++) {
      const entry = fresh[i]!;
      const length = lines[i]!.length - 1;
      index(entry, ++at, offset, length);
      offset += length + 1;
      added.push({ at, entry });
    }
    size += total;
    const touched = new Set(fresh.map((e) => e.device));
    return { have: entries.map((e) => e.id).filter((id, i, a) => a.indexOf(id) === i), added, gaps: gaps().filter((g) => touched.has(g.device)) };
  };

  const firstAfter = (pos: number): number => {
    let lo = 0;
    let hi = rows.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]!.at <= pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const all = (): Promise<LoggedEntry[]> => serial(() => Promise.all(rows.map(read)));

  return {
    skipped: skippedAtStart,
    append: (entries) => serial(() => store(entries)),
    appendLocal: (build) =>
      serial(async () => {
        if (stale) await load();
        const local = new Map<string, number>();
        const turn: LocalTurn = {
          head: rows.at(-1)?.at ?? 0,
          nextSeq(device) {
            const s = seqs.get(device);
            const base = local.get(device) ?? highestOf(s ?? []);
            local.set(device, base + 1);
            return base + 1;
          },
          has: (target) => targets.has(target),
          hasId: (id) => byId.has(id),
        };
        return store(build(turn));
      }),
    async pull({ device, after, limit }) {
      const pos = cursorPosition(after);
      if (pos === null) throw new ContractError("the cursor is not one this server gave");
      const head = rows.at(-1)?.at ?? 0;
      if (pos > head) throw new ContractError("the cursor is past the end of this log");
      const picked: Row[] = [];
      let i = firstAfter(pos);
      let last = pos;
      for (; i < rows.length && picked.length < limit; i++) {
        const row = rows[i]!;
        last = row.at;
        if (row.device !== device) picked.push(row);
      }
      const entries = await Promise.all(picked.map(async (r) => (await read(r)).entry));
      return { v: 1, entries, cursor: cursorAt(last), more: i < rows.length };
    },
    entriesOfPage: (page) => serial(() => Promise.all(rows.filter((r) => r.page === page).map(read))),
    rows: () => rows,
    select: (test) => serial(() => Promise.all(rows.filter(test).map(read))),
    all,
    conflicts: async () => findConflicts(await all()),
    gaps,
    head: () => rows.at(-1)?.at ?? 0,
    bytes: () => size,
    pages: () => pages.size,
  };
}
