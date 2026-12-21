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
 *
 * The one rewrite: compactPurged() gives back the bytes of strokes a stroke.purge removed for good.
 * Each such stroke.add keeps its line, at, id, device, seq, time and kind (sync cursors and seq
 * checks depend on them), its stroke replaced by lara-delat's purgedStub; every other line stays
 * byte for byte. The new file is written beside the old one (changes.jsonl.compact), synced, and
 * renamed over it; the index is then built from the new bytes. It runs in the write turn, and every
 * read by byte range does too, so no read takes an old offset into the new file.
 *
 * The same rewrite gives back the bytes of a page or project deleted for good (lara-delat purge.ts): every line of its
 * owner but the purge becomes its stub (kind "purged", the same at, id, device, seq and time). The log reads such lines
 * as stubs from the moment the purge is held, and stores a later entry of that owner only as its stub, so nothing of it
 * is read, pulled or stored again; the compaction only gives the disk its bytes back. The pictures only those lines
 * named are given to the caller to set aside (compactPurged's setAside) before the new file takes the old one's place, so
 * a stop between the two never leaves them in the store for good.
 *
 * The old file is kept: just before the rename it gets a second name, changes.jsonl.before-<ms> (a hard link, so
 * no byte is copied), and stays for 30 days (BACKUP_KEEP_MS). One such copy at most: while one is younger than
 * that, no compaction of removed ink runs, so a purge that should not have happened can still be undone from it.
 * What was deleted for good does not wait for that copy: its lines alone are compacted then, and those lines, as they
 * were, are kept in changes.jsonl.removed-<ms> for the same 30 days. So a note deleted for good is out of the log at the
 * next daily sweep, and out of every safety copy 30 days later; tidyCopies removes the copies once they are that old.
 */
import { link, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type Conflict,
  ContractError,
  conflicts as findConflicts,
  cursorAt,
  cursorPosition,
  type Entry,
  entryTargets,
  isPurgedStub,
  isPurgedStubAdd,
  isRecord,
  isSha256Hex,
  type LoggedEntry,
  ownerOf,
  type PullReply,
  purgedEntry,
  purgedStub,
  purgeOwner,
  stubbedKind,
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
  /**
   * The three below are for compactPurged() alone; files without them cannot be compacted.
   * writeAll writes a whole new file (mode 0600), synced to the disk before it resolves.
   */
  writeAll?(path: string, bytes: Uint8Array): Promise<void>;
  /** Puts from in the place of to in one step, then syncs the folder where the system allows. */
  rename?(from: string, to: string): Promise<void>;
  /** Removes a file; nothing happens when it does not exist. */
  remove?(path: string): Promise<void>;
  /** Gives an existing file a second name (a hard link), then syncs the folder where the system allows. */
  link?(existing: string, newPath: string): Promise<void>;
}

/** How long the log as it was before a compaction is kept beside it. */
export const BACKUP_KEEP_MS = 30 * 86_400_000;
/** The name of the kept copy, before the time (epoch ms) of the compaction that made it. */
export const BACKUP_PREFIX = "changes.jsonl.before-";
/** The lines a compaction took out while a whole copy was still young, as they were; before the time (epoch ms). */
export const REMOVED_PREFIX = "changes.jsonl.removed-";
const COPY_PREFIXES: readonly string[] = [BACKUP_PREFIX, REMOVED_PREFIX];
/** The time in a kept copy's name; NaN for a name that is no copy's, or whose time does not read. */
function copyTime(name: string): number {
  const p = COPY_PREFIXES.find((x) => name.startsWith(x));
  const at = p === undefined || name.length === p.length ? Number.NaN : Number(name.slice(p.length));
  return Number.isSafeInteger(at) ? at : Number.NaN;
}

const syncFolder = async (dir: string): Promise<void> => {
  try {
    const folder = await open(dir, "r");
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
  } catch {
    // Not every system allows it; the name is made, only its durability through a power cut is less sure.
  }
};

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
  async writeAll(path, bytes) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const handle = await open(path, "w", 0o600);
    try {
      let done = 0;
      while (done < bytes.length) {
        const { bytesWritten } = await handle.write(bytes, done, bytes.length - done);
        if (bytesWritten <= 0) throw new Error("the new change log could not be written");
        done += bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  async rename(from, to) {
    await rename(from, to);
    // The folder holds the name: syncing it keeps the rename through a power cut.
    await syncFolder(dirname(to));
  },
  async link(existing, newPath) {
    await link(existing, newPath);
    await syncFolder(dirname(newPath));
  },
  async remove(path) {
    await rm(path, { force: true });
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
  /** The line's length in the file, in bytes, without its newline. */
  readonly bytes: number;
  /** A stroke.add whose stroke is a purged stub: the purge of that stroke (lara-delat isPurgedStubAdd). */
  readonly stub: boolean;
}

interface Row extends IndexRow {
  readonly offset: number;
  /** For a stroke.add not yet a stub: the length its line would have as one; else 0. */
  readonly stubBytes: number;
  /** The page or project the entry belongs to (lara-delat ownerOf), as "page:<id>" or "project:<id>". */
  readonly owner: string | null;
  /** Its owner was deleted for good and its line on disk still holds what it carried: the next compaction stubs it. */
  readonly pending: boolean;
}

/** What compactPurged() did: the file's size before and after, and the strokes it replaced by stubs. */
export interface Compacted {
  readonly before: number;
  readonly after: number;
  readonly stubbed: number;
  /** Set when nothing was compacted because the copy kept from the last one is still young: when it may go. */
  readonly waitUntil?: number;
  /** The blobs (pictures, previews) the stubbed lines of pages or projects deleted for good named and no line left names. */
  readonly blobs?: readonly string[];
  /** The time in the name of the copy this compaction kept (BACKUP_PREFIX or REMOVED_PREFIX + at), when it kept one. */
  readonly copiedAt?: number;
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
  /** Whether a stroke.purge names this target ("stroke:<page>/<id>"), or its page was deleted for good. */
  purged(target: string): boolean;
  /** Whether a page.purge or project.purge names this owner ("page:<id>", "project:<id>"). */
  ownerPurged(owner: string): boolean;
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
  /**
   * Rewrites the file with every purged stroke's add as a stub (see the top of this file), in the
   * write turn. Does nothing when nothing is to be reclaimed. A failure before the rename leaves
   * the old file as it was and the log usable. setAside is given the blobs freed and the kept copy's time, before the
   * new file is in place; when it fails, nothing is compacted.
   */
  compactPurged(options?: { readonly setAside?: (blobs: readonly string[], at: number) => Promise<unknown> }): Promise<Compacted>;
  /**
   * Removes the kept copies 30 days old or older; resolves how many went. blobs, given, runs first, with every blob a
   * line of the log names now (a line of what was deleted for good names none), the time and how long a copy is kept: the
   * pictures set aside then go by the same rule as the copies. All in the write turn, so no line that names a blob lands
   * while they go.
   */
  tidyCopies(blobs?: (named: ReadonlySet<string>, now: number, keepMs: number) => Promise<unknown>): Promise<number>;
  /** The bytes compactPurged() would give back now, from the index alone. */
  reclaimable(): number;
  /** Whether lines of a page or project deleted for good still hold what they carried: a compaction is due for them. */
  purgePending(): boolean;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function pageOf(entry: Entry): string | null {
  const p = entry.payload;
  if (typeof p !== "object" || p === null || Array.isArray(p)) return null;
  const page = (p as Record<string, unknown>).page;
  return typeof page === "string" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(page) ? page : null;
}

/** The line a stroke.add would have with its stroke as a purged stub, or null for any other entry or a stub already. */
function stubbedText(at: number, entry: unknown): string | null {
  if (!isRecord(entry) || entry.kind !== "stroke.add" || !isRecord(entry.payload)) return null;
  const stroke = entry.payload.stroke;
  if (!isRecord(stroke) || typeof stroke.id !== "string" || isPurgedStub(stroke)) return null;
  // Spreads keep every other key, in its order.
  return JSON.stringify({ at, entry: { ...entry, payload: { ...entry.payload, stroke: purgedStub(stroke.id) } } });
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

/** The line an entry of an owner deleted for good has as its stub (lara-delat purgedEntry), or null for one that is already. */
function purgedText(at: number, entry: unknown, owner: string): string | null {
  if (!isRecord(entry) || entry.kind === "purged" || typeof entry.kind !== "string") return null;
  return JSON.stringify({ at, entry: purgedEntry(entry as unknown as Entry, owner) });
}

/** Byte arrays, one after the other. */
function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Every 64-hex-digit string a line names: the blobs it may point at (a picture, a preview, the hand). */
function hashesIn(text: string, into: Set<string>): void {
  for (const m of text.matchAll(/"([0-9a-f]{64})"/g)) if (isSha256Hex(m[1])) into.add(m[1]!);
}

/** The largest number, or 0 for none. A loop, since spreading a large set overflows the stack. */
export function highestOf(values: Iterable<number>): number {
  let top = 0;
  for (const v of values) if (v > top) top = v;
  return top;
}

export async function openChangeLog(options: {
  dir: string;
  files?: LogFiles;
  caps?: Caps;
  /** The copy of the old file a compaction keeps (see the top of this file); false only in tests that compact often. */
  backup?: false | { readonly now?: () => number; readonly keepMs?: number };
}): Promise<ChangeLog> {
  const files = options.files ?? nodeLogFiles;
  const path = join(options.dir, "log", "changes.jsonl");
  const backup = options.backup === false ? null : { now: options.backup?.now ?? Date.now, keepMs: options.backup?.keepMs ?? BACKUP_KEEP_MS };
  /** Where a compaction writes the new file before the rename. */
  const temp = path + ".compact";
  let rows: Row[] = [];
  let byId = new Map<string, Row>();
  let seqs = new Map<string, Set<number>>();
  let targets = new Set<string>();
  let pages = new Set<string>();
  /** Targets a stroke.purge names ("stroke:<page>/<id>"). */
  let purgedTargets = new Set<string>();
  /** Owners a page.purge or project.purge names (lara-delat purge.ts). */
  let purgedOwnerSet = new Set<string>();
  /** Rows whose owner is deleted for good and whose line still holds what it carried. */
  let pendingRows = 0;
  let size = 0;
  let skipped = 0;
  let needsNewline = false;
  /** Set when an append failed and the index may no longer match the file. */
  let stale = false;

  /** The row of an entry of an owner deleted for good, as its stub reads; pending while its line holds more. */
  const stubRow = (r: { at: number; id: string; device: string; seq: number; time: number; bytes: number; offset: number }, owner: string, pending: boolean): Row => {
    const shown = purgedEntry({ id: r.id, device: r.device, seq: r.seq, time: r.time, kind: "purged", payload: null }, owner);
    const stubBytes = pending ? encoder.encode(JSON.stringify({ at: r.at, entry: shown })).length : 0;
    return { at: r.at, id: r.id, device: r.device, seq: r.seq, time: r.time, kind: shown.kind, page: pageOf(shown), targets: [], bytes: r.bytes, offset: r.offset, stub: false, stubBytes, owner, pending };
  };

  /** Every row of an owner just deleted for good reads as its stub from now on. */
  const restub = (owner: string): void => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (r.owner !== owner || !stubbedKind(r.kind)) continue;
      const next = stubRow(r, owner, true);
      rows[i] = next;
      byId.set(next.id, next);
      pendingRows += 1;
    }
  };

  const index = (entry: Entry, at: number, offset: number, bytes: number, raw: unknown): Row => {
    const owner = ownerOf(entry.kind, entry.payload);
    const gone = owner !== null && purgedOwnerSet.has(owner) && stubbedKind(entry.kind);
    let row: Row;
    if (gone) {
      row = stubRow({ at, id: entry.id, device: entry.device, seq: entry.seq, time: entry.time, bytes, offset }, owner, true);
      pendingRows += 1;
    } else {
      const stubbed = stubbedText(at, raw);
      const stub = isPurgedStubAdd(entry.kind, entry.payload);
      const stubBytes = stubbed === null ? 0 : encoder.encode(stubbed).length;
      row = { at, id: entry.id, device: entry.device, seq: entry.seq, time: entry.time, kind: entry.kind, page: pageOf(entry), targets: entryTargets(entry), bytes, offset, stub, stubBytes, owner, pending: false };
    }
    rows.push(row);
    byId.set(row.id, row);
    let s = seqs.get(row.device);
    if (!s) seqs.set(row.device, (s = new Set()));
    s.add(row.seq);
    for (const t of row.targets) targets.add(t);
    if (row.kind === "stroke.purge") for (const t of row.targets) purgedTargets.add(t);
    if (row.page !== null) pages.add(row.page);
    const ends = purgeOwner(entry.kind, entry.payload);
    if (ends !== null && !purgedOwnerSet.has(ends)) {
      purgedOwnerSet.add(ends);
      restub(ends);
    }
    return row;
  };

  /** Whether a stroke target ("stroke:<page>/<id>") is on a page deleted for good. */
  const onPurgedPage = (target: string): boolean => {
    if (purgedOwnerSet.size === 0 || !target.startsWith("stroke:")) return false;
    const slash = target.indexOf("/");
    return slash > 7 && purgedOwnerSet.has("page:" + target.slice(7, slash));
  };

  /** Builds a fresh index from the file's bytes. */
  const indexAll = (raw: Uint8Array): void => {
    rows = [];
    byId = new Map();
    seqs = new Map();
    targets = new Set();
    pages = new Set();
    purgedTargets = new Set();
    purgedOwnerSet = new Set();
    pendingRows = 0;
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
        index(entry, at, offset, line.length, value.entry);
      } catch {
        skipped += 1;
      }
    }
    stale = false;
  };

  /** Reads the whole file into a fresh index. */
  const load = async (): Promise<void> => indexAll((await files.readAll(path)) ?? new Uint8Array());

  // A new file a compaction left by a crash before its rename: the old file is still whole.
  await files.remove?.(temp).catch(() => undefined);
  await load();
  const skippedAtStart = skipped;

  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };

  /** A read by byte range, in the write turn; an index that may not match the file is read again first. */
  const reading = <T>(work: () => Promise<T>): Promise<T> =>
    serial(async () => {
      if (stale) await load();
      return work();
    });

  const read = async (row: Row): Promise<LoggedEntry> => {
    // Deleted for good: read as its stub, whatever its line still holds until the next compaction.
    if (row.pending) return { at: row.at, entry: purgedEntry({ id: row.id, device: row.device, seq: row.seq, time: row.time, kind: "purged", payload: null }, row.owner!) };
    const bytes = await files.readRange(path, row.offset, row.offset + row.bytes);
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
    // An entry of an owner deleted for good (before, or earlier in this batch) is stored as its stub alone.
    const gone = new Set(purgedOwnerSet);
    for (const e of entries) {
      if (byId.has(e.id) || ids.has(e.id)) continue;
      ids.add(e.id);
      const owner = ownerOf(e.kind, e.payload);
      fresh.push(owner !== null && gone.has(owner) && stubbedKind(e.kind) ? purgedEntry(e, owner) : e);
      const ends = purgeOwner(e.kind, e.payload);
      if (ends !== null) gone.add(ends);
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
      index(entry, ++at, offset, length, entry);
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

  const all = (): Promise<LoggedEntry[]> => reading(() => Promise.all(rows.map(read)));

  /** A stroke.add not yet a stub whose stroke a stroke.purge names, or a line of an owner deleted for good. */
  const reclaimableRow = (row: Row): boolean => row.pending || (row.stubBytes > 0 && row.targets.length === 1 && purgedTargets.has(row.targets[0]!));

  const compact = async (setAside?: (blobs: readonly string[], at: number) => Promise<unknown>): Promise<Compacted> => {
    if (stale) await load();
    const before = size;
    let picked = rows.filter(reclaimableRow);
    if (picked.length === 0) return { before, after: before, stubbed: 0 };
    const { writeAll, rename: move, link: keep, remove } = files;
    if (writeAll === undefined || move === undefined) throw new Error("these log files cannot be rewritten, so the log is not compacted");
    // The copy the last compaction kept: while it is young, nothing is compacted; once old, it goes after this one.
    let oldCopies: string[] = [];
    let copy: string | null = null;
    let copyAt = 0;
    /** A whole copy is still young: only what was deleted for good goes, and the copy kept is of its lines alone. */
    let linesOnly = false;
    if (backup !== null) {
      if (keep === undefined || remove === undefined) throw new Error("these log files cannot keep a copy of the log, so the log is not compacted");
      const t = backup.now();
      const names = await files.list(dirname(path));
      oldCopies = names.filter((n) => n.startsWith(BACKUP_PREFIX));
      // A name whose time does not read, or reads later than now (a clock set back), counts as young.
      const young = oldCopies.map(copyTime).filter((at) => Number.isNaN(at) || at > t || t - at < backup.keepMs);
      if (young.length > 0) {
        const until = Math.max(...young.map((at) => (Number.isNaN(at) ? Number.MAX_SAFE_INTEGER : at + backup.keepMs)));
        picked = picked.filter((row) => row.pending);
        if (picked.length === 0) return { before, after: before, stubbed: 0, waitUntil: until };
        linesOnly = true;
        oldCopies = [];
      }
      // Never the name of a copy already there: it would take its place.
      const taken = new Set(names.map(copyTime));
      copyAt = t;
      while (taken.has(copyAt)) copyAt += 1;
      copy = join(dirname(path), (linesOnly ? REMOVED_PREFIX : BACKUP_PREFIX) + copyAt);
    }
    const raw = (await files.readAll(path)) ?? new Uint8Array();
    if (raw.length !== size) {
      stale = true;
      throw new Error("the change log is not the size its index says; nothing was compacted");
    }
    // Rows are in file order, so the new file is the old bytes with each picked line swapped for its stub.
    const parts: Uint8Array[] = [];
    const lines: Uint8Array[] = [];
    let from = 0;
    /** The blobs the lines of owners deleted for good named. */
    const named = new Set<string>();
    for (const row of picked) {
      const line = decoder.decode(raw.subarray(row.offset, row.offset + row.bytes));
      const value = JSON.parse(line) as { at?: unknown; entry?: unknown };
      const text = row.pending ? purgedText(row.at, value.entry, row.owner!) : stubbedText(row.at, value.entry);
      if (row.pending) hashesIn(line, named);
      if (value.at !== row.at || !isRecord(value.entry) || value.entry.id !== row.id || text === null) {
        stale = true;
        throw new Error("the change log does not match its index at entry " + row.id + "; nothing was compacted");
      }
      parts.push(raw.subarray(from, row.offset), encoder.encode(text));
      if (linesOnly) lines.push(raw.subarray(row.offset, row.offset + row.bytes), encoder.encode("\n"));
      from = row.offset + row.bytes;
    }
    parts.push(raw.subarray(from));
    const out = joined(parts);
    // A blob some line still names (another page's picture, a copy's, the hand) stays.
    let blobs: string[] = [];
    if (named.size > 0) {
      const still = new Set<string>();
      hashesIn(decoder.decode(out), still);
      blobs = [...named].filter((h) => !still.has(h)).sort();
    }
    try {
      await writeAll.call(files, temp, out);
    } catch (e) {
      // The old file was not touched, so the index still holds.
      await files.remove?.(temp).catch(() => undefined);
      throw e;
    }
    try {
      if (copy !== null) {
        // The old file keeps a second name, and the rename below leaves it whole under that name; or its lines alone are kept.
        if (linesOnly) await writeAll.call(files, copy, joined(lines));
        else await keep!.call(files, path, copy);
      }
      // Set aside before the rename: a stop from here on leaves them aside, to go with the copy, never in the store for good.
      if (blobs.length > 0) await setAside?.(blobs, copy !== null ? copyAt : Date.now());
    } catch (e) {
      await files.remove?.(temp).catch(() => undefined);
      if (copy !== null) await files.remove?.(copy).catch(() => undefined);
      throw e;
    }
    try {
      await move.call(files, temp, path);
    } catch (e) {
      // Whichever file is in place now, the index is read from it again before the next read or write.
      stale = true;
      await files.remove?.(temp).catch(() => undefined);
      // The copy is the file still in place: it is not a copy of anything older, so it goes.
      if (copy !== null) await files.remove?.(copy).catch(() => undefined);
      await load().catch(() => undefined);
      throw e;
    }
    indexAll(out);
    // The new copy is in place: the ones older than the keep time go now, so one copy at most is kept.
    for (const n of oldCopies) await remove!.call(files, join(dirname(path), n)).catch(() => undefined);
    return { before, after: out.length, stubbed: picked.length, ...(named.size > 0 ? { blobs } : {}), ...(copy !== null ? { copiedAt: copyAt } : {}) };
  };

  /** Every blob a line of the file names, but those of what was deleted for good and not compacted yet. */
  const namedNow = async (): Promise<Set<string>> => {
    if (stale) await load();
    const raw = (await files.readAll(path)) ?? new Uint8Array();
    if (raw.length !== size) {
      stale = true;
      throw new Error("the change log is not the size its index says; nothing was tidied");
    }
    const out = new Set<string>();
    let from = 0;
    for (const row of rows) {
      if (!row.pending) continue;
      hashesIn(decoder.decode(raw.subarray(from, row.offset)), out);
      from = row.offset + row.bytes;
    }
    hashesIn(decoder.decode(raw.subarray(from)), out);
    return out;
  };

  const tidy = async (blobs?: (named: ReadonlySet<string>, now: number, keepMs: number) => Promise<unknown>): Promise<number> => {
    if (backup === null || files.remove === undefined) return 0;
    const t = backup.now();
    // First, so that a failure there leaves the copies for another day.
    if (blobs !== undefined) await blobs(await namedNow(), t, backup.keepMs);
    let n = 0;
    for (const name of await files.list(dirname(path))) {
      const at = copyTime(name);
      // A time that does not read, or reads later than now, stays.
      if (Number.isNaN(at) || at > t || t - at < backup.keepMs) continue;
      await files.remove(join(dirname(path), name));
      n += 1;
    }
    return n;
  };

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
          purged: (target) => purgedTargets.has(target) || onPurgedPage(target),
          ownerPurged: (owner) => purgedOwnerSet.has(owner),
        };
        return store(build(turn));
      }),
    // In the write turn, as every read by byte range: a compaction moves the offsets.
    pull: ({ device, after, limit }) =>
      reading(async () => {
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
        return { v: 1, entries, cursor: cursorAt(last), more: i < rows.length } satisfies PullReply;
      }),
    entriesOfPage: (page) => reading(() => Promise.all(rows.filter((r) => r.page === page).map(read))),
    rows: () => rows,
    select: (test) => reading(() => Promise.all(rows.filter(test).map(read))),
    all,
    conflicts: async () => findConflicts(await all()),
    gaps,
    head: () => rows.at(-1)?.at ?? 0,
    bytes: () => size,
    pages: () => pages.size,
    compactPurged: (o) => serial(() => compact(o?.setAside)),
    tidyCopies: (blobs) => serial(() => tidy(blobs)),
    reclaimable: () => {
      let n = 0;
      for (const row of rows) if (reclaimableRow(row)) n += Math.max(0, row.bytes - row.stubBytes);
      return n;
    },
    purgePending: () => pendingRows > 0,
  };
}
