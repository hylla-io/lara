/**
 * Settings › Storage, as the Mac answers it (GET /api/storage), and the daily sweep of kept ink.
 *
 * - keptInk: the original ink converted sections keep out of sight (lara-delat inkKept), its size against "Keep at
 *   most", the pinned part, and when the next ink goes by the kept time.
 * - notes: the change log, everything written on every page (the kept ink is part of it).
 * - pictures: the pictures sections were kept as. previews: the Library's previews. explainers: the explainers kept.
 *
 * The sweep: once a day the Mac removes the kept ink that is due (canvas.ts sweepInk), then, when the purged strokes'
 * bytes are worth it, gives them back to the disk (changelog.ts compactPurged). A page or project deleted for good
 * makes the compaction due whatever its size; the pictures and previews only its lines named are set aside with
 * the log's own copy (blobs.ts retire). Every day the copies 30 days old go, and those pictures with them (tidy). The
 * clock and the timer are given, so a test runs a day with no wait.
 *
 * - erasedInk: the ink undo or the eraser hid (lara-delat erasedGroups). It stays in the log, on every page, whatever
 *   the choices above: no sweep takes it, and it counts toward none of them. Its size is said so nobody has to guess.
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { erasedGroups, type InkCap, type InkOriginal } from "lara-delat";
import type { IndexRow } from "./changelog.ts";

/** The bytes and the number of files in a folder (not its subfolders); 0 for a folder that is not there. */
export async function folderBytes(dir: string, end = ""): Promise<{ bytes: number; count: number }> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return { bytes: 0, count: 0 };
  }
  let bytes = 0;
  let count = 0;
  for (const n of names) {
    if (!n.endsWith(end)) continue;
    try {
      const s = await stat(join(dir, n));
      if (!s.isFile()) continue;
      bytes += s.size;
      count += 1;
    } catch {
      // Gone since it was listed.
    }
  }
  return { bytes, count };
}

export interface StorageReport {
  readonly v: 1;
  readonly keptInk: {
    readonly bytes: number;
    readonly pinnedBytes: number;
    readonly sections: number;
    readonly cap: InkCap;
    readonly original: InkOriginal;
    /** When the next kept ink goes by the kept time, and from which note; null when none will. */
    readonly next: { readonly at: number; readonly page: string; readonly title: string } | null;
  };
  /** Ink undone or rubbed out, part of notes: never removed by a choice here, and no part of keptInk. */
  readonly erasedInk?: { readonly bytes: number; readonly strokes: number };
  readonly notes: { readonly bytes: number; readonly pages: number };
  readonly pictures: { readonly bytes: number };
  readonly previews: { readonly bytes: number };
  readonly explainers: { readonly bytes: number; readonly count: number };
  /** The change log as it was before removed ink and deleted notes were given back, kept for a while (changelog.ts). */
  readonly backup: { readonly bytes: number; readonly until: number } | null;
  /** With ?original=&cap=: what those choices would remove now. */
  readonly preview?: { readonly sections: number; readonly bytes: number };
}

/** The bytes and strokes of the ink undo or the eraser hid, on every page the log still holds, from its index alone. */
export function erasedInkSize(rows: readonly IndexRow[]): { bytes: number; strokes: number } {
  const byPage = new Map<string, IndexRow[]>();
  const size = new Map<string, number>();
  for (const r of rows) {
    if (r.page === null || !r.kind.startsWith("stroke.")) continue;
    const list = byPage.get(r.page);
    if (list === undefined) byPage.set(r.page, [r]);
    else list.push(r);
    if (r.kind === "stroke.add") for (const t of r.targets) if (!size.has(t)) size.set(t, r.bytes);
  }
  let bytes = 0;
  let strokes = 0;
  for (const [page, list] of byPage) {
    for (const g of erasedGroups(list, page)) {
      strokes += g.ids.length;
      for (const id of g.ids) bytes += size.get("stroke:" + page + "/" + id) ?? 0;
    }
  }
  return { bytes, strokes };
}

/** The copies of the change log compactions kept in the log folder (changelog.ts BACKUP_PREFIX, REMOVED_PREFIX): their size and when the last may go. */
export async function logBackup(dir: string, prefixes: readonly string[], keepMs: number): Promise<{ bytes: number; until: number } | null> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => prefixes.some((p) => n.startsWith(p)));
  } catch {
    return null;
  }
  let bytes = 0;
  let until = 0;
  for (const n of names) {
    try {
      bytes += (await stat(join(dir, n))).size;
      const at = Number(n.slice(prefixes.find((p) => n.startsWith(p))!.length));
      until = Math.max(until, Number.isSafeInteger(at) ? at + keepMs : 0);
    } catch {
      // Gone since it was listed.
    }
  }
  return names.length === 0 ? null : { bytes, until };
}

export interface StorageDeps {
  readonly keptInk: () => Promise<{ readonly keptBytes: number; readonly pinnedBytes: number; readonly sections: number; readonly cap: InkCap; readonly original: InkOriginal; readonly next: { readonly at: number; readonly page: string } | null }>;
  /** Left out of the report when absent. */
  readonly erasedInk?: () => { readonly bytes: number; readonly strokes: number };
  readonly notes: () => { readonly bytes: number; readonly pages: number };
  readonly pictures: () => Promise<number>;
  readonly previews: () => Promise<number>;
  readonly explainers: () => Promise<{ readonly bytes: number; readonly count: number }>;
  /** A page's name, or null when the page has none (the id is said then). */
  readonly titleOf: (page: string) => Promise<string | null>;
  readonly backup?: () => Promise<{ readonly bytes: number; readonly until: number } | null>;
  readonly preview?: () => Promise<{ readonly sections: number; readonly bytes: number }>;
}

export async function storageReport(deps: StorageDeps): Promise<StorageReport> {
  const [k, pictures, previews, explainers, backup, preview] = await Promise.all([deps.keptInk(), deps.pictures(), deps.previews(), deps.explainers(), deps.backup?.() ?? null, deps.preview?.()]);
  const next = k.next === null ? null : { at: k.next.at, page: k.next.page, title: (await deps.titleOf(k.next.page)) ?? k.next.page };
  return {
    v: 1,
    keptInk: { bytes: k.keptBytes, pinnedBytes: k.pinnedBytes, sections: k.sections, cap: k.cap, original: k.original, next },
    ...(deps.erasedInk !== undefined ? { erasedInk: deps.erasedInk() } : {}),
    notes: deps.notes(),
    pictures: { bytes: pictures },
    previews: { bytes: previews },
    explainers,
    backup,
    ...(preview !== undefined ? { preview } : {}),
  };
}

export const DAY_MS = 86_400_000;
/** Purged bytes worth a rewrite of the log: below this the sweep leaves them for another day. */
export const COMPACT_AT_BYTES = 4 * 1024 * 1024;

/** The first daily sweep: just past the ten minutes after a start in which no kept ink goes (canvas.ts PURGE_AFTER_START_MS). */
export const FIRST_SWEEP_MS = 11 * 60_000;

export interface SweepTimer {
  set(run: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realTimer: SweepTimer = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/**
 * Runs the sweep once a day, the first FIRST_SWEEP_MS after the start (a server started each morning still sweeps). One run
 * at a time; a run that fails is logged and the next day tries again. stop() ends it.
 */
export function startDailySweep(o: {
  readonly sweep: () => Promise<number>;
  /**
   * The purged bytes compaction would give back, and the compaction itself; absent: no compaction. pending: a page or
   * project deleted for good waits for it (then it runs whatever the bytes). tidy: the safety copies old enough go, every
   * day, whether or not anything was compacted.
   */
  readonly compact?: {
    readonly reclaimable: () => number;
    readonly pending?: () => boolean;
    readonly run: () => Promise<{ readonly before: number; readonly after: number; readonly waitUntil?: number }>;
    readonly tidy?: () => Promise<unknown>;
  };
  readonly timer?: SweepTimer;
  readonly every?: number;
  readonly first?: number;
  readonly log: (line: string) => void;
}): { stop(): void; runNow(): Promise<void> } {
  const timer = o.timer ?? realTimer;
  let handle: unknown = null;
  let stopped = false;
  let running: Promise<void> | null = null;
  const once = async (): Promise<void> => {
    try {
      const n = await o.sweep();
      if (n > 0) o.log("lara-server: removed the kept original ink of " + n + (n === 1 ? " section" : " sections") + " (Settings › Storage)");
      if (o.compact !== undefined && (o.compact.reclaimable() >= COMPACT_AT_BYTES || o.compact.pending?.() === true)) {
        const c = await o.compact.run();
        if (c.waitUntil === undefined) o.log("lara-server: the change log gave back " + Math.max(0, c.before - c.after) + " bytes of removed ink");
      }
    } catch (e) {
      o.log("lara-server: the daily sweep of kept ink failed: " + (e as Error).message);
    }
    try {
      // Apart from the rest: old safety copies go on their day whatever became of today's compaction.
      await o.compact?.tidy?.();
    } catch (e) {
      o.log("lara-server: the old safety copies could not be cleared: " + (e as Error).message);
    }
  };
  const runNow = (): Promise<void> => (running ??= once().finally(() => (running = null)));
  const schedule = (ms: number): void => {
    if (stopped) return;
    handle = timer.set(() => {
      handle = null;
      void runNow().then(() => schedule(o.every ?? DAY_MS));
    }, ms);
  };
  schedule(o.first ?? FIRST_SWEEP_MS);
  return {
    stop() {
      stopped = true;
      if (handle !== null) timer.clear(handle);
      handle = null;
    },
    runNow,
  };
}
