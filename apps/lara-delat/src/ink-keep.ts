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
}

/** One section whose ink goes now, and why. */
export interface PurgeDue {
  readonly page: string;
  readonly region: string;
  readonly why: "time" | "size";
  /** Whole days it was kept. */
  readonly days: number;
}

export interface KeepPlan {
  readonly due: readonly PurgeDue[];
  /** The kept ink left once the due ink goes, pinned ink included. */
  readonly keptBytes: number;
  readonly pinnedBytes: number;
  readonly sections: number;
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

const sinceOf = (k: KeptSection): number => k.since ?? k.converted;
const byAge = (a: KeptSection, b: KeptSection): number => sinceOf(a) - sinceOf(b) || (a.page < b.page ? -1 : a.page > b.page ? 1 : a.region < b.region ? -1 : a.region > b.region ? 1 : 0);

/** The purges due now under both rules, and what is kept after them. */
export function keepPlan(kept: readonly KeptSection[], rules: { readonly original: InkOriginal; readonly cap: InkCap }, now: number): KeepPlan {
  const days = originalDays(rules.original);
  const ageDays = (k: KeptSection): number => Math.max(0, Math.floor((now - sinceOf(k)) / DAY_MS));
  const due: PurgeDue[] = [];
  const rest: KeptSection[] = [];
  for (const k of [...kept].sort(byAge)) {
    if (!k.pinned && days !== null && now - sinceOf(k) >= days * DAY_MS) due.push({ page: k.page, region: k.region, why: "time", days: days });
    else rest.push(k);
  }
  let total = rest.reduce((n, k) => n + k.bytes, 0);
  const cap = capBytes(rules.cap);
  const left: KeptSection[] = [];
  for (const k of rest) {
    if (cap !== null && total > cap && !k.pinned) {
      due.push({ page: k.page, region: k.region, why: "size", days: ageDays(k) });
      total -= k.bytes;
    } else left.push(k);
  }
  const pinnedBytes = left.filter((k) => k.pinned).reduce((n, k) => n + k.bytes, 0);
  const oldest = days === null ? undefined : left.find((k) => !k.pinned);
  return {
    due,
    keptBytes: total,
    pinnedBytes,
    sections: left.length,
    next: oldest === undefined || days === null ? null : { at: sinceOf(oldest) + days * DAY_MS, page: oldest.page, region: oldest.region },
  };
}
