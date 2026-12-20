/**
 * Deleting pages safely, as plain data (the page's part of lara-delat page-life.ts):
 *
 * - nextPageAfterDelete: where to go when the open page is deleted: the most recently changed page left, never one
 *   deleted or being deleted; none left, a fresh page is made.
 * - startPage: the page the notebook opens at with no ?page=: the one last opened on this device if it is live, else
 *   the most recently changed live page, else a new one. Never a removed page, never "p1" by default.
 * - Recently deleted: removed pages for 30 days, latest first (GET /api/pages gives { pages, removed }).
 * - Erased ink: a page's hides still standing, "2 strokes, 3 minutes ago".
 */
import { epochMs, type PageInfo, parsePage } from "./api.ts";
import { isPageId } from "./wire.ts";

/** Where this device keeps the page last opened (deviceKeep: the host's kv inside ro, localStorage in a browser). */
export const LAST_PAGE_KEY = "lara-last-page";
/** How long a deleted page stays under Recently deleted. */
export const RECENTLY_DELETED_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const restorePagePath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/restore";
export const erasedPath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/erased";
export const showPath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/show";

/** A page deleted: its summary and when. */
export interface DeletedPage extends PageInfo {
  /** Epoch milliseconds. */
  readonly removed: number;
}

/** GET /api/pages: the live pages and the deleted ones (an older server sends no removed: none then). */
export function parsePagesAnswer(value: unknown): { pages: PageInfo[]; removed: DeletedPage[] } {
  const obj = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const pages = (Array.isArray(obj.pages) ? obj.pages : []).map(parsePage).filter((p): p is PageInfo => p !== undefined);
  const removed: DeletedPage[] = [];
  for (const r of Array.isArray(obj.removed) ? obj.removed : []) {
    const p = parsePage(r);
    if (p === undefined || typeof r !== "object" || r === null) continue;
    removed.push({ ...p, removed: epochMs((r as Record<string, unknown>).removed) });
  }
  return { pages, removed };
}

export type PageChoice = { readonly open: string } | { readonly make: true };

const byChange = (a: PageInfo, b: PageInfo): number => b.updated - a.updated || b.created - a.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The page to open after the pages named in gone are deleted: the most recently changed one left, or a fresh one. */
export function nextPageAfterDelete(pages: readonly PageInfo[], gone: ReadonlySet<string>): PageChoice {
  const left = pages.filter((p) => !gone.has(p.id)).sort(byChange);
  return left.length > 0 ? { open: left[0]!.id } : { make: true };
}

/** The page the notebook opens at (see the head of this file). asked: ?page=, kept even when removed (it then says so). */
export function startPage(o: { readonly asked: string | null; readonly live: readonly PageInfo[]; readonly lastOpened: string | null }): PageChoice {
  if (o.asked !== null && isPageId(o.asked)) return { open: o.asked };
  if (o.lastOpened !== null && o.live.some((p) => p.id === o.lastOpened)) return { open: o.lastOpened };
  return nextPageAfterDelete(o.live, new Set());
}

/** Deleted pages kept for a restore: removed within the last 30 days, latest first. */
export function recentlyDeletedPages(removed: readonly DeletedPage[], now: number): DeletedPage[] {
  return removed.filter((p) => now - p.removed <= RECENTLY_DELETED_DAYS * DAY_MS).sort((a, b) => b.removed - a.removed);
}

/** "just now", "3 minutes ago", "2 hours ago", "yesterday", "4 days ago". */
export function agoWords(then: number, now: number): string {
  const s = Math.max(0, now - then) / 1000;
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return m === 1 ? "1 minute ago" : m + " minutes ago";
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? "1 hour ago" : h + " hours ago";
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : d + " days ago";
}

/** A deleted page's line: "Deleted 3 minutes ago; kept 30 more days". */
export function deletedPageWords(p: DeletedPage, now: number): string {
  const left = Math.max(0, RECENTLY_DELETED_DAYS - Math.floor((now - p.removed) / DAY_MS));
  return "Deleted " + agoWords(p.removed, now) + "; kept " + left + (left === 1 ? " more day" : " more days");
}

/** One hide still standing: when, and the strokes. */
export interface ErasedInk {
  readonly id: string;
  readonly time: number;
  readonly ids: readonly string[];
}

/** GET /api/pages/<id>/erased: the hides, newest first. */
export function parseErased(value: unknown): ErasedInk[] {
  const list = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>).erased : undefined;
  if (!Array.isArray(list)) return [];
  const out: ErasedInk[] = [];
  for (const g of list) {
    if (typeof g !== "object" || g === null) continue;
    const r = g as Record<string, unknown>;
    if (typeof r.id !== "string" || !Array.isArray(r.ids)) continue;
    const ids = r.ids.filter((x): x is string => typeof x === "string");
    if (ids.length > 0) out.push({ id: r.id, time: epochMs(r.time), ids });
  }
  return out.sort((a, b) => b.time - a.time);
}

/** "2 strokes, 3 minutes ago". */
export function erasedWords(g: ErasedInk, now: number): string {
  return (g.ids.length === 1 ? "1 stroke" : g.ids.length + " strokes") + ", " + agoWords(g.time, now);
}

/** What the start of the page does with a choice, apart from the page: the chooser's edges. */
export interface StartDeps {
  readonly asked: string | null;
  readonly pages: () => Promise<{ live: PageInfo[] } | null>;
  readonly lastOpened: () => Promise<string | null>;
  readonly make: () => Promise<string | null>;
}

/** The page to open, asking for the pages and the kept one only when the link names none; null when nothing can be read or made. */
export async function chooseStart(deps: StartDeps): Promise<string | null> {
  if (deps.asked !== null && isPageId(deps.asked)) return deps.asked;
  const [list, last] = await Promise.all([deps.pages(), deps.lastOpened()]);
  if (list === null) return last;
  const choice = startPage({ asked: null, live: list.live, lastOpened: last });
  return "open" in choice ? choice.open : deps.make();
}
