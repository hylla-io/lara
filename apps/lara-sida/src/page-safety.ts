/**
 * Deleting pages safely, as plain data (the page's part of lara-delat page-life.ts):
 *
 * - nextPageAfterDelete: where to go when the open page is deleted: the most recently changed page left, never one
 *   deleted or being deleted; none left, a fresh page is made.
 * - startPage: the page to continue: the one last opened on this device if it is live, else the most recently changed
 *   live page, else a new one. Never a removed page. The Library's Continue tile (library-data.ts continueOf).
 * - Recently deleted: every removed page, latest first (GET /api/pages gives { pages, removed }). The Mac's server is the
 *   one place that says how long a removed page is kept, and it keeps every one (its entries stay in the log), so the
 *   list leaves none out: a page there has Restore, however long ago it was deleted. Each row says when ("Deleted 3
 *   weeks ago"), never a time it goes. Only the person takes one out for good: Delete for good (POST
 *   /api/pages/<id>/purge, lara-delat purge.ts), asked once first.
 * - Erased ink: a page's hides still standing, "2 strokes, 3 minutes ago".
 */
import { epochMs, type PageInfo, parsePage } from "./api.ts";
import { isPageId } from "./wire.ts";

/** Where this device keeps the page last opened (deviceKeep: the host's kv inside ro, localStorage in a browser). */
export const LAST_PAGE_KEY = "lara-last-page";
const DAY_MS = 24 * 60 * 60 * 1000;

export const restorePagePath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/restore";
export const erasedPath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/erased";
export const showPath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/show";
/** Delete for good: a deleted note, out of Lära on the Mac and on every device (lara-delat purge.ts). */
export const purgePagePath = (id: string): string => "/api/pages/" + encodeURIComponent(id) + "/purge";

/** A page deleted: its summary and when. */
export interface DeletedPage extends PageInfo {
  /** Epoch milliseconds. */
  readonly removed: number;
}

/** GET /api/pages: the live pages and the deleted ones (an older server sends no removed: none then). */
export function parsePagesAnswer(value: unknown): { pages: PageInfo[]; removed: DeletedPage[]; purged: string[] } {
  const obj = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const pages = (Array.isArray(obj.pages) ? obj.pages : []).map(parsePage).filter((p): p is PageInfo => p !== undefined);
  const removed: DeletedPage[] = [];
  for (const r of Array.isArray(obj.removed) ? obj.removed : []) {
    const p = parsePage(r);
    if (p === undefined || typeof r !== "object" || r === null) continue;
    removed.push({ ...p, removed: epochMs((r as Record<string, unknown>).removed) });
  }
  const purged = (Array.isArray(obj.purged) ? obj.purged : []).filter((v): v is string => typeof v === "string" && isPageId(v));
  return { pages, removed, purged };
}

export type PageChoice = { readonly open: string } | { readonly make: true };

const byChange = (a: PageInfo, b: PageInfo): number => b.updated - a.updated || b.created - a.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The page to open after the pages named in gone are deleted: the most recently changed one left, or a fresh one. */
export function nextPageAfterDelete(pages: readonly PageInfo[], gone: ReadonlySet<string>): PageChoice {
  const left = pages.filter((p) => !gone.has(p.id)).sort(byChange);
  return left.length > 0 ? { open: left[0]!.id } : { make: true };
}

/** The page to continue (see the head of this file). asked: a page a link names, kept even when removed (it then says so). */
export function startPage(o: { readonly asked: string | null; readonly live: readonly PageInfo[]; readonly lastOpened: string | null }): PageChoice {
  if (o.asked !== null && isPageId(o.asked)) return { open: o.asked };
  if (o.lastOpened !== null && o.live.some((p) => p.id === o.lastOpened)) return { open: o.lastOpened };
  return nextPageAfterDelete(o.live, new Set());
}

/** Every deleted page, for a restore, latest first: the server keeps them all, so none is left out (see the head). */
export function deletedPages(removed: readonly DeletedPage[]): DeletedPage[] {
  return [...removed].sort((a, b) => b.removed - a.removed || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** When a note or project was deleted: "Deleted just now", "Deleted yesterday", "Deleted 3 weeks ago", "Deleted 2 years ago". */
export function deletedAgoWords(removed: number, now: number): string {
  const days = Math.floor(Math.max(0, now - removed) / DAY_MS);
  if (days < 14) return "Deleted " + agoWords(removed, now);
  if (days < 60) return "Deleted " + Math.floor(days / 7) + " weeks ago";
  if (days < 365) return "Deleted " + Math.floor(days / 30) + " months ago";
  const years = Math.floor(days / 365);
  return "Deleted " + (years === 1 ? "1 year ago" : years + " years ago");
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

/**
 * Erased ink as the list shows it: groups next to each other that read the same ("1 stroke, just now" twice) are one
 * row, so no row says what the one above it says; Bring back brings back the strokes of both. Newest first, as given.
 */
export function erasedRows(groups: readonly ErasedInk[], now: number): ErasedInk[] {
  const out: ErasedInk[] = [];
  for (const g of groups) {
    const last = out[out.length - 1];
    if (last !== undefined && agoWords(last.time, now) === agoWords(g.time, now)) out[out.length - 1] = { ...last, ids: [...last.ids, ...g.ids] };
    else out.push(g);
  }
  return out;
}
