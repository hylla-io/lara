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
 * makes the compaction due whatever its size; the pictures and previews only its lines named are then set aside with
 * the log's own copy (blobs.ts retire) and go when that copy does. The clock and the timer are given, so a
 * test runs a day with no wait.
 */
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { InkCap, InkOriginal } from "lara-delat";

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
    /** Erased ink (undone or rubbed out) kept by the same rules: part of bytes. */
    readonly erasedBytes: number;
    readonly erasedStrokes: number;
    readonly cap: InkCap;
    readonly original: InkOriginal;
    /** When the next kept ink goes by the kept time, and from which note; null when none will. */
    readonly next: { readonly at: number; readonly page: string; readonly title: string } | null;
  };
  readonly notes: { readonly bytes: number; readonly pages: number };
  readonly pictures: { readonly bytes: number };
  readonly previews: { readonly bytes: number };
  readonly explainers: { readonly bytes: number; readonly count: number };
  /** The change log as it was before the last time removed ink was given back, kept for a while (changelog.ts). */
  readonly backup: { readonly bytes: number; readonly until: number } | null;
  /** With ?original=&cap=: what those choices would remove now (erased: strokes of erased ink, when any). */
  readonly preview?: { readonly sections: number; readonly bytes: number; readonly erased?: number };
}

/** The copy of the change log a compaction kept in the log folder (changelog.ts BACKUP_PREFIX): its size and when it may go. */
export async function logBackup(dir: string, prefix: string, keepMs: number): Promise<{ bytes: number; until: number } | null> {
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.startsWith(prefix));
  } catch {
    return null;
  }
  let bytes = 0;
  let until = 0;
  for (const n of names) {
    try {
      bytes += (await stat(join(dir, n))).size;
      const at = Number(n.slice(prefix.length));
      until = Math.max(until, Number.isSafeInteger(at) ? at + keepMs : 0);
    } catch {
      // Gone since it was listed.
    }
  }
  return names.length === 0 ? null : { bytes, until };
}

export interface StorageDeps {
  readonly keptInk: () => Promise<{
    readonly keptBytes: number;
    readonly pinnedBytes: number;
    readonly sections: number;
    readonly erasedBytes: number;
    readonly erasedStrokes: number;
    readonly cap: InkCap;
    readonly original: InkOriginal;
    readonly next: { readonly at: number; readonly page: string } | null;
  }>;
  readonly notes: () => { readonly bytes: number; readonly pages: number };
  readonly pictures: () => Promise<number>;
  readonly previews: () => Promise<number>;
  readonly explainers: () => Promise<{ readonly bytes: number; readonly count: number }>;
  /** A page's name, or null when the page has none (the id is said then). */
  readonly titleOf: (page: string) => Promise<string | null>;
  readonly backup?: () => Promise<{ readonly bytes: number; readonly until: number } | null>;
  readonly preview?: () => Promise<{ readonly sections: number; readonly bytes: number; readonly erased?: number }>;
}

export async function storageReport(deps: StorageDeps): Promise<StorageReport> {
  const [k, pictures, previews, explainers, backup, preview] = await Promise.all([deps.keptInk(), deps.pictures(), deps.previews(), deps.explainers(), deps.backup?.() ?? null, deps.preview?.()]);
  const next = k.next === null ? null : { at: k.next.at, page: k.next.page, title: (await deps.titleOf(k.next.page)) ?? k.next.page };
  return {
    v: 1,
    keptInk: { bytes: k.keptBytes, pinnedBytes: k.pinnedBytes, sections: k.sections, erasedBytes: k.erasedBytes, erasedStrokes: k.erasedStrokes, cap: k.cap, original: k.original, next },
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
   * project deleted for good waits for it (then it runs whatever the bytes). retire: the blobs a compaction freed, set
   * aside with the log's copy made at that time; tidy: what was set aside longer ago than the copy is kept goes.
   */
  readonly compact?: {
    readonly reclaimable: () => number;
    readonly pending?: () => boolean;
    readonly run: () => Promise<{ readonly before: number; readonly after: number; readonly waitUntil?: number; readonly blobs?: readonly string[] }>;
    readonly retire?: (blobs: readonly string[]) => Promise<void>;
    readonly tidy?: () => Promise<void>;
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
        if (c.blobs !== undefined && c.blobs.length > 0) await o.compact.retire?.(c.blobs);
      }
      await o.compact?.tidy?.();
    } catch (e) {
      o.log("lara-server: the daily sweep of kept ink failed: " + (e as Error).message);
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
