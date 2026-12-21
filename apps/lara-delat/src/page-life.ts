/**
 * Whether a page is live or removed, and the order of hides and shows: both a function of the entries alone, never of the
 * order they arrived in, so the server (arrival order) and every device (its own local order) end the same.
 *
 * - The last writer: entries are ordered by (time, device, seq). The last remove or restore of a page decides; the last
 *   hide or show of a stroke decides.
 * - A remove does not win over writes it had not seen: page.remove carries upto, the highest seq of each device's writes
 *   on the page that the removing device held. A write on the page from another device with a higher seq than that (one
 *   the remover never saw) keeps the page live, with that write. A write the remover's own device made after the remove
 *   does not. A remove with no upto (written before upto) wins as it always did.
 * - Seen by entries' own fields, not by arrival positions (conflicts.ts hasSeen): a device's local order is not the
 *   server's arrival order, so hasSeen on a device and on the server could disagree.
 *
 * Pure.
 */
import type { Entry } from "./entry.ts";
import { KIND_PAGE_PURGE, KIND_PAGE_REMOVE, KIND_PAGE_RESTORE, MAX_UPTO } from "./kinds.ts";

/** What these folds need of an entry: its id, writer and kind, and the page it names (board.ts PageRow carries them). */
export interface LifeRow {
  readonly id: string;
  readonly time: number;
  readonly kind: string;
  readonly page: string | null;
  readonly device?: string;
  readonly seq?: number;
}

/** Orders two writes: by time, then device id, then seq. Total, so the last of a set is the same in any arrival order. */
export function writerOrder(a: { readonly time: number; readonly device?: string; readonly seq?: number; readonly id?: string }, b: { readonly time: number; readonly device?: string; readonly seq?: number; readonly id?: string }): number {
  if (a.time !== b.time) return a.time < b.time ? -1 : 1;
  const da = a.device ?? "";
  const db = b.device ?? "";
  if (da !== db) return da < db ? -1 : 1;
  const sa = a.seq ?? 0;
  const sb = b.seq ?? 0;
  if (sa !== sb) return sa - sb;
  const ia = a.id ?? "";
  const ib = b.id ?? "";
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/** The kinds that write content onto a page: what a removed page refuses, and what keeps a page a remove had not seen. */
export const PAGE_WRITE_KINDS: ReadonlySet<string> = new Set([
  "stroke.add",
  "stroke.hide",
  "stroke.show",
  "page.rename",
  "note.text",
  "reading.add",
  "reading.correct",
  "section.add",
  "section.set",
  "section.remove",
  "canvas.region.set",
  "canvas.region.remove",
  "canvas.region.state",
  "canvas.portal.set",
  "canvas.portal.remove",
  "canvas.neat.set",
  "canvas.neat.remove",
  "agent.turn",
]);

export const isPageWriteKind = (kind: string): boolean => PAGE_WRITE_KINDS.has(kind);
/** The entries that decide a page's life: remove, restore, and the purge that ends it for good (purge.ts). */
export const isPageMark = (kind: string): boolean => kind === KIND_PAGE_REMOVE || kind === KIND_PAGE_RESTORE || kind === KIND_PAGE_PURGE;

/** The upto a remove of the page written now carries: each device's highest seq among the page's writes. */
export function removeUpto(rows: readonly LifeRow[], page: string): Record<string, number> {
  const top = new Map<string, { seq: number; time: number }>();
  for (const r of rows) {
    if (r.page !== page || !isPageWriteKind(r.kind) || r.device === undefined || r.seq === undefined) continue;
    const t = top.get(r.device);
    if (t === undefined || r.seq > t.seq) top.set(r.device, { seq: r.seq, time: Math.max(r.time, t?.time ?? r.time) });
  }
  // More devices than a remove may name (never seen yet): the ones that wrote last are kept.
  const kept = [...top].sort((a, b) => b[1].time - a[1].time).slice(0, MAX_UPTO);
  return Object.fromEntries(kept.map(([d, t]) => [d, t.seq]));
}

function uptoOf(e: Entry | undefined): Readonly<Record<string, number>> | undefined {
  const p = e?.payload;
  if (typeof p !== "object" || p === null || Array.isArray(p)) return undefined;
  const u = (p as Record<string, unknown>).upto;
  if (typeof u !== "object" || u === null || Array.isArray(u)) return undefined;
  return u as Record<string, number>;
}

export interface PageLife {
  readonly removed: boolean;
  /** When the deciding remove was written (epoch milliseconds), while removed. */
  readonly removedAt?: number;
  /** Deleted for good (page.purge): removed whatever came before or after, and never listed again. */
  readonly purged?: boolean;
}

/**
 * Each page's life from the rows of its entries and the remove entries themselves (for their upto; a remove whose entry
 * is not given counts as one with no upto). A page no remove names is live.
 */
export function pageLives(rows: readonly LifeRow[], removes: readonly Entry[]): Map<string, PageLife> {
  const byId = new Map<string, Entry>();
  for (const e of removes) byId.set(e.id, e);
  const last = new Map<string, LifeRow>();
  /** A purge is the last word, whatever its order among the page's removes and restores. */
  const purgedAt = new Map<string, number>();
  for (const r of rows) {
    if (r.page === null || !isPageMark(r.kind)) continue;
    if (r.kind === KIND_PAGE_PURGE) {
      purgedAt.set(r.page, Math.min(purgedAt.get(r.page) ?? r.time, r.time));
      continue;
    }
    const had = last.get(r.page);
    if (had === undefined || writerOrder(had, r) < 0) last.set(r.page, r);
  }
  const out = new Map<string, PageLife>();
  const deciding = new Map<string, { row: LifeRow; upto: Readonly<Record<string, number>> }>();
  for (const [page, r] of last) {
    if (r.kind === KIND_PAGE_RESTORE) {
      out.set(page, { removed: false });
      continue;
    }
    const upto = uptoOf(byId.get(r.id));
    if (upto === undefined) out.set(page, { removed: true, removedAt: r.time });
    else deciding.set(page, { row: r, upto });
  }
  if (deciding.size > 0) {
    const unseen = new Set<string>();
    for (const w of rows) {
      if (w.page === null || unseen.has(w.page) || !isPageWriteKind(w.kind)) continue;
      const d = deciding.get(w.page);
      if (d === undefined || w.device === undefined || w.seq === undefined) continue;
      // The remover's own later writes were made knowing; another device's write past upto was never seen.
      if (w.device === d.row.device) continue;
      if (w.seq > (d.upto[w.device] ?? 0)) unseen.add(w.page);
    }
    for (const [page, d] of deciding) out.set(page, unseen.has(page) ? { removed: false } : { removed: true, removedAt: d.row.time });
  }
  for (const [page, at] of purgedAt) out.set(page, { removed: true, removedAt: out.get(page)?.removedAt ?? at, purged: true });
  return out;
}

/** Whether one page was deleted for good (a page.purge names it). */
export function isPagePurged(rows: readonly LifeRow[], page: string): boolean {
  return rows.some((r) => r.page === page && r.kind === KIND_PAGE_PURGE);
}

/** Whether one page is removed now. */
export function isPageRemoved(rows: readonly LifeRow[], removes: readonly Entry[], page: string): boolean {
  const mine = rows.filter((r) => r.page === page);
  return pageLives(mine, removes).get(page)?.removed === true;
}

/** The refusal of a write on a removed page, in plain words; the server answers 409 "page-removed" with it. */
export const PAGE_REMOVED_WORDS = "This page was deleted. Restore it first: Library › Recently deleted.";

export class PageRemovedError extends Error {
  override name = "PageRemovedError";
  constructor(readonly page: string) {
    super(PAGE_REMOVED_WORDS);
  }
}

// ---- erased ink ------------------------------------------------------------------------------------

/** How long hidden ink is offered back under "Erased ink". */
export const ERASED_DAYS = 30;

/** One hide still standing: the strokes it hid that no later show brought back. */
export interface ErasedGroup {
  /** The hide entry's id. */
  readonly id: string;
  /** When it was written, epoch milliseconds. */
  readonly time: number;
  readonly ids: readonly string[];
}

/**
 * The hides of a page that still stand, newest first: each stroke under the hide that decides it (the last writer), and
 * only strokes some add put on the page. Rows give the order; targets name the strokes ("stroke:<page>/<id>").
 */
export function erasedGroups(rows: readonly (LifeRow & { readonly targets: readonly string[]; readonly stub?: boolean })[], page: string, since = 0): ErasedGroup[] {
  const prefix = "stroke:" + page + "/";
  const added = new Set<string>();
  const last = new Map<string, LifeRow>();
  // Ink removed for good (stroke.purge) is never offered back.
  const purged = new Set<string>();
  for (const r of rows) {
    if (r.page !== page) continue;
    if (r.kind === "stroke.add") {
      // A stub (the purge in the add's place, kinds.ts isPurgedStubAdd) is never offered back either.
      for (const t of r.targets) if (t.startsWith(prefix)) (r.stub === true ? purged : added).add(t.slice(prefix.length));
    } else if (r.kind === "stroke.purge") {
      for (const t of r.targets) if (t.startsWith(prefix)) purged.add(t.slice(prefix.length));
    } else if (r.kind === "stroke.hide" || r.kind === "stroke.show") {
      for (const t of r.targets) {
        if (!t.startsWith(prefix)) continue;
        const id = t.slice(prefix.length);
        const had = last.get(id);
        if (had === undefined || writerOrder(had, r) < 0) last.set(id, r);
      }
    }
  }
  const groups = new Map<string, { id: string; time: number; ids: string[] }>();
  for (const [id, r] of last) {
    if (r.kind !== "stroke.hide" || !added.has(id) || purged.has(id) || r.time < since) continue;
    let g = groups.get(r.id);
    if (g === undefined) groups.set(r.id, (g = { id: r.id, time: r.time, ids: [] }));
    g.ids.push(id);
  }
  return [...groups.values()].sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1));
}
