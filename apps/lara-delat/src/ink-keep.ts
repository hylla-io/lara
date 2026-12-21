/**
 * Which kept original ink goes, and when: the time rule ("Keep my original ink for") and the size rule ("Keep at most"),
 * over every page at once, as plain data. The Mac decides with it (lara-server canvas.ts) and writes one stroke.purge
 * for each section it names; a device never purges on its own, it only folds the purges that sync to it.
 *
 * - Kept ink is the original ink of a converted section whose result stands in its place (canvas.ts inkKept).
 * - Pinned ink ("Keep this ink") counts toward the total and never goes.
 * - The kept time counts from the latest of: the section's first conversion, a later result (a convert again; "Back to
 *   my ink" starts it over, as the next result is a first one), and its page's last restore (keptSince). So a page
 *   restored late gives its kept ink the full time again, never a purge at the next sweep.
 * - The time rule first: ink kept longer than the kept days goes.
 * - Then the size rule: while the rest is over the cap, the oldest unpinned ink goes first (by when its kept time
 *   started, then page, then section id, so every run picks the same).
 *
 * - Erased ink (what undo or the eraser hid, and no redo brought back) goes by the same two rules, its time counted from
 *   when it was hid, and counts toward "Keep at most" with the kept ink. It is kept at least ERASED_MIN_MS whatever
 *   the setting, so Undo and Redo of the day's work always find it.
 *
 * Pure: the clock and the sizes are given.
 */
import { capBytes, type InkCap, type InkOriginal, originalDays } from "./canvas.ts";

const DAY_MS = 86_400_000;

/** One section's kept original ink. */
export interface KeptSection {
  readonly page: string;
  readonly region: string;
  /** When it was first converted, epoch milliseconds. */
  readonly converted: number;
  /** When its kept time started (keptSince), epoch milliseconds; absent: converted. */
  readonly since?: number;
  /** Its strokes' bytes as the Mac's log holds them. */
  readonly bytes: number;
  /** "Keep this ink": never goes. */
  readonly pinned: boolean;
  /** Erased ink: the strokes one hide took (region is then the hide entry's id, converted its time). Absent: a section's original ink. */
  readonly erased?: readonly string[];
}

/** One section whose ink goes now, and why. */
export interface PurgeDue {
  readonly page: string;
  readonly region: string;
  readonly why: "time" | "size";
  /** Whole days it was kept. */
  readonly days: number;
  /** Erased ink: the strokes that go. */
  readonly erased?: readonly string[];
}

export interface KeepPlan {
  readonly due: readonly PurgeDue[];
  /** The kept ink left once the due ink goes, pinned ink included. */
  readonly keptBytes: number;
  readonly pinnedBytes: number;
  readonly sections: number;
  /** The erased ink left (part of keptBytes): its bytes and its strokes. */
  readonly erasedBytes: number;
  readonly erasedStrokes: number;
  /** When the next ink goes by the time rule, after these purges; null when none will (forever, or only pinned ink). */
  readonly next: { readonly at: number; readonly page: string; readonly region: string } | null;
}

/**
 * When a section's kept time starts: the latest of its first conversion, a later result (a convert again), and its
 * page's last restore. Pure.
 */
export function keptSince(o: { readonly converted: number; readonly reconverted?: number | undefined; readonly restored?: number | undefined }): number {
  return Math.max(o.converted, o.reconverted ?? o.converted, o.restored ?? o.converted);
}

/** Erased ink is kept at least this long, whatever the setting ("Do not keep it" too): Undo and Redo still find it. */
export const ERASED_MIN_MS = DAY_MS;

const sinceOf = (k: KeptSection): number => k.since ?? k.converted;
/** Erased ink younger than ERASED_MIN_MS: neither rule takes it yet. */
const tooYoung = (k: KeptSection, now: number): boolean => k.erased !== undefined && now - sinceOf(k) < ERASED_MIN_MS;
const due = (k: KeptSection, days: number | null): number | null => (days === null ? null : sinceOf(k) + (k.erased !== undefined ? Math.max(days * DAY_MS, ERASED_MIN_MS) : days * DAY_MS));
const dueWhy = (k: KeptSection, days: number): PurgeDue => ({ page: k.page, region: k.region, why: "time", days, ...(k.erased !== undefined ? { erased: k.erased } : {}) });
const byAge = (a: KeptSection, b: KeptSection): number => sinceOf(a) - sinceOf(b) || (a.page < b.page ? -1 : a.page > b.page ? 1 : a.region < b.region ? -1 : a.region > b.region ? 1 : 0);

/** The purges due now under both rules, and what is kept after them. */
export function keepPlan(kept: readonly KeptSection[], rules: { readonly original: InkOriginal; readonly cap: InkCap }, now: number): KeepPlan {
  const days = originalDays(rules.original);
  const ageDays = (k: KeptSection): number => Math.max(0, Math.floor((now - sinceOf(k)) / DAY_MS));
  const dueList: PurgeDue[] = [];
  const rest: KeptSection[] = [];
  for (const k of [...kept].sort(byAge)) {
    const at = due(k, days);
    if (!k.pinned && at !== null && now >= at) dueList.push(dueWhy(k, days!));
    else rest.push(k);
  }
  let total = rest.reduce((n, k) => n + k.bytes, 0);
  const cap = capBytes(rules.cap);
  const left: KeptSection[] = [];
  for (const k of rest) {
    if (cap !== null && total > cap && !k.pinned && !tooYoung(k, now)) {
      dueList.push({ page: k.page, region: k.region, why: "size", days: ageDays(k), ...(k.erased !== undefined ? { erased: k.erased } : {}) });
      total -= k.bytes;
    } else left.push(k);
  }
  const pinnedBytes = left.filter((k) => k.pinned).reduce((n, k) => n + k.bytes, 0);
  const erased = left.filter((k) => k.erased !== undefined);
  // The next to go by time: the soonest due of what is left (erased ink keeps its least time).
  let next: KeepPlan["next"] = null;
  for (const k of left) {
    const at = k.pinned ? null : due(k, days);
    if (at !== null && (next === null || at < next.at)) next = { at, page: k.page, region: k.region };
  }
  return {
    due: dueList,
    keptBytes: total,
    pinnedBytes,
    sections: left.length - erased.length,
    erasedBytes: erased.reduce((n, k) => n + k.bytes, 0),
    erasedStrokes: erased.reduce((n, k) => n + k.erased!.length, 0),
    next,
  };
}
