/**
 * The Library as plain data: the notes a project shows, in the order the person chose, the one to
 * continue, the search that joins titles with the converted text the server found, the move of the
 * focus in the grid, the selection, and the words for each. No DOM, no clock, no network: the page
 * (library-page.ts) gives the times and the answers.
 */
import { DEFAULT_PROJECT, type Project } from "parm";
import type { PageInfo } from "./api.ts";
import type { SearchHit } from "./canvas-api.ts";
import { startPage } from "./page-safety.ts";
import { projectById, projectOfKey, type ProjectsState } from "./projects-data.ts";

export const API_LIBRARY = "/api/library";
export const API_LIBRARY_THUMB = "/api/library/thumb";
export const API_LIBRARY_PIN = "/api/library/pin";
export const thumbPath = (blob: string): string => API_LIBRARY_THUMB + "/" + blob;
export const duplicatePath = (page: string): string => "/api/pages/" + encodeURIComponent(page) + "/duplicate";

/** Where a note opens: the notebook at that page (the old "/?page=" links keep working). */
export const noteHref = (page: string): string => "/?page=" + encodeURIComponent(page);
/** The Library at a project ("all" for every note); from a note, the note to come back to. */
export function libraryHref(where: { project?: string; from?: string } = {}): string {
  const q = new URLSearchParams();
  if (where.project !== undefined && where.project !== ALL) q.set("project", where.project);
  if (where.from !== undefined) q.set("from", where.from);
  const s = q.toString();
  return s === "" ? "/" : "/?" + s;
}

/**
 * The page the Mac makes when it first starts (lara-server's FIRST_PAGE, "p1", named "Page 1"). It is kept, so an old
 * "/?page=p1" link still opens with its name, but the Library shows it only once it is used: a fresh Library shows
 * no note until the person makes one.
 */
export const FIRST_PAGE = { id: "p1", title: "Page 1" } as const;

/** That first page, never used: its name as made, no stroke, and nothing written to it since it was made. */
export function unusedFirstPage(p: Pick<PageInfo, "id" | "title" | "strokes" | "created" | "updated">): boolean {
  return p.id === FIRST_PAGE.id && p.title === FIRST_PAGE.title && p.strokes === 0 && p.updated <= p.created;
}

/** The view "All notes". */
export const ALL = "all";

// ---- what this device keeps ----------------------------------------------------------------------

export type Layout = "tiles" | "list";
export type SortBy = "changed" | "created" | "name";
export interface ViewPrefs {
  readonly layout: Layout;
  readonly sort: SortBy;
}
export const VIEW_KEY = "lara-library-view";
/** The project the Library showed last on this device. */
export const PLACE_KEY = "lara-library-project";
export const DEFAULT_VIEW: ViewPrefs = { layout: "tiles", sort: "changed" };
export const SORT_WORDS: Readonly<Record<SortBy, string>> = { changed: "Last changed", created: "Date made", name: "Name" };
export const LAYOUT_WORDS: Readonly<Record<Layout, string>> = { tiles: "Tiles", list: "List" };

export function parseViewPrefs(text: string | null): ViewPrefs {
  if (text === null) return DEFAULT_VIEW;
  try {
    const v = JSON.parse(text) as { layout?: unknown; sort?: unknown };
    return {
      layout: v.layout === "list" ? "list" : "tiles",
      sort: v.sort === "created" || v.sort === "name" ? v.sort : "changed",
    };
  } catch {
    return DEFAULT_VIEW;
  }
}
export const viewPrefsText = (p: ViewPrefs): string => JSON.stringify({ layout: p.layout, sort: p.sort });

// ---- the server's library answer -----------------------------------------------------------------

export interface ThumbInfo {
  readonly blob: string;
  readonly width: number;
  readonly height: number;
  /** "auto": drawn on white, turned over in dark; else the paper's colour. */
  readonly paper: string;
  readonly strokes: number;
}
export interface LibraryInfo {
  readonly thumbs: ReadonlyMap<string, ThumbInfo>;
  readonly pins: readonly string[];
}
export const EMPTY_LIBRARY: LibraryInfo = { thumbs: new Map(), pins: [] };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const SHA = /^[0-9a-f]{64}$/;

/** GET /api/library, read; anything that does not read is left out. */
export function parseLibrary(value: unknown): LibraryInfo {
  if (!isObj(value) || value.v !== 1) return EMPTY_LIBRARY;
  const thumbs = new Map<string, ThumbInfo>();
  if (isObj(value.thumbs)) {
    for (const [page, t] of Object.entries(value.thumbs)) {
      if (!isObj(t) || typeof t.blob !== "string" || !SHA.test(t.blob)) continue;
      const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
      thumbs.set(page, { blob: t.blob, width: n(t.width), height: n(t.height), paper: typeof t.paper === "string" ? t.paper : "auto", strokes: n(t.strokes) });
    }
  }
  const pins = Array.isArray(value.pins) ? value.pins.filter((p): p is string => typeof p === "string") : [];
  return { thumbs, pins };
}

// ---- notes ---------------------------------------------------------------------------------------

export interface Note {
  readonly id: string;
  readonly title: string;
  readonly created: number;
  readonly updated: number;
  readonly strokes: number;
  readonly project: string;
  readonly pinned: boolean;
  readonly thumb: ThumbInfo | null;
}

/** A new note's name until the person gives one: the day it was made, as "Note 20 Dec". */
export function newNoteTitle(d: Date, locale?: string): string {
  return "Note " + d.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** A note's name as shown: its title, or "Untitled" (never its id). */
export const noteName = (title: string): string => (title.trim() === "" ? "Untitled" : title.trim());

/** Every page as a note: its project (Notes before the projects are known), its pin and its preview. */
export function notesOf(pages: readonly PageInfo[], projects: ProjectsState | null, library: LibraryInfo): Note[] {
  const pinned = new Set(library.pins);
  return pages.filter((p) => !unusedFirstPage(p)).map((p) => ({
    id: p.id,
    title: noteName(p.title),
    created: p.created,
    updated: p.updated,
    strokes: p.strokes,
    project: projects === null ? DEFAULT_PROJECT : projectOfKey(projects, "page", p.id),
    pinned: pinned.has(p.id),
    thumb: library.thumbs.get(p.id) ?? null,
  }));
}

/** Whether a note's preview should be drawn again: none yet, or the page's ink changed since it was drawn. */
export const needsThumb = (n: Pick<Note, "strokes" | "thumb">): boolean => n.thumb === null || n.thumb.strokes !== n.strokes;

/**
 * A note with nothing on it yet: no ink, and no preview kept (one drawn from sections alone counts). Its tile shows a calm
 * empty page rather than a white box that looks broken.
 */
export const isBlankNote = (n: Pick<Note, "strokes" | "thumb">): boolean => n.strokes === 0 && n.thumb === null;

const collator = typeof Intl !== "undefined" ? new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }) : null;
const byName = (a: Note, b: Note): number => (collator ? collator.compare(a.title, b.title) : a.title.localeCompare(b.title)) || a.id.localeCompare(b.id);

export function compareNotes(sort: SortBy): (a: Note, b: Note) => number {
  if (sort === "name") return byName;
  if (sort === "created") return (a, b) => b.created - a.created || b.updated - a.updated || a.id.localeCompare(b.id);
  return (a, b) => b.updated - a.updated || b.created - a.created || a.id.localeCompare(b.id);
}

export interface Shelf {
  /** The note to continue: the last one opened on this device, first, when it is in this view. */
  readonly next: Note | null;
  /** The rest: pinned ones first (each group in the chosen order). */
  readonly rest: readonly Note[];
}

/**
 * The note to continue, by the notebook's start rule (page-safety.ts startPage): the one last opened on this device
 * while it is live, else the most recently changed live note; none when there is no note.
 */
export function continueOf(notes: readonly Pick<Note, "id" | "title" | "created" | "updated" | "strokes">[], last: string | null): string | null {
  const choice = startPage({ asked: null, live: notes, lastOpened: last });
  return "open" in choice ? choice.open : null;
}

/** The notes of a view in the order shown: Continue, then pinned, then the others, each note once. */
export function shelfOf(notes: readonly Note[], project: string, sort: SortBy, last: string | null): Shelf {
  const shown = project === ALL ? [...notes] : notes.filter((n) => n.project === project);
  const next = last === null ? null : (shown.find((n) => n.id === last) ?? null);
  const others = shown.filter((n) => n !== next).sort(compareNotes(sort));
  return { next, rest: [...others.filter((n) => n.pinned), ...others.filter((n) => !n.pinned)] };
}

/** The notes as one list, in the order shown. */
export const shelfList = (s: Shelf): Note[] => (s.next === null ? [...s.rest] : [s.next, ...s.rest]);

/** The project each live project's note count by, and "all". */
export function noteCounts(notes: readonly Note[]): Map<string, number> {
  const out = new Map<string, number>([[ALL, notes.length]]);
  for (const n of notes) out.set(n.project, (out.get(n.project) ?? 0) + 1);
  return out;
}

export const notesWords = (n: number): string => (n === 0 ? "No notes" : n === 1 ? "1 note" : n + " notes");

/** The one line a view with no notes says, with what to do. */
export function emptyWords(projectName: string | null): string {
  return projectName === null ? "No notes yet. New note starts one." : "No notes in " + projectName + " yet. New note starts one here.";
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** When a note was last changed, in plain words: "Changed just now", "Changed 5 minutes ago", "Changed yesterday", "Changed 3 Dec". */
export function changedWords(at: number, now: number, date: (ms: number, withYear: boolean) => string = defaultDate): string {
  if (at <= 0) return "Not changed yet";
  const ago = Math.max(0, now - at);
  if (ago < MINUTE) return "Changed just now";
  if (ago < HOUR) {
    const m = Math.floor(ago / MINUTE);
    return "Changed " + m + (m === 1 ? " minute ago" : " minutes ago");
  }
  const a = new Date(at);
  const n = new Date(now);
  const sameDay = a.toDateString() === n.toDateString();
  if (sameDay) {
    const h = Math.floor(ago / HOUR);
    return "Changed " + h + (h === 1 ? " hour ago" : " hours ago");
  }
  const yesterday = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).toDateString() === a.toDateString();
  if (yesterday) return "Changed yesterday";
  return "Changed " + date(at, a.getFullYear() !== n.getFullYear());
}

function defaultDate(ms: number, withYear: boolean): string {
  return new Date(ms).toLocaleDateString(undefined, withYear ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });
}

// ---- Recently deleted -----------------------------------------------------------------------------

/**
 * The one line over Recently deleted. The Mac keeps every deleted note and project (page-safety.ts), so it names no
 * days; each row says when it was deleted (page-safety.ts deletedAgoWords). When a project is there, the line says
 * where its notes wait, once (the toast and the row do not).
 */
export function binIntro(hasProject: boolean): string {
  return "Deleted notes and projects stay here until you restore them or delete them for good." + (hasProject ? " A deleted project's notes stay in Notes." : "");
}

/** A device paired with ro, as the Mac lists it (GET /api/devices); seen: when the Mac last heard from it, or null. */
export interface OtherDevice {
  readonly label: string;
  readonly seen: number | null;
}

/** The devices still paired, from the Mac's list; none when it does not read. */
export function parseDevices(value: unknown): OtherDevice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((d): OtherDevice[] => {
    if (typeof d !== "object" || d === null) return [];
    const { label, revoked, lastSeen } = d as Record<string, unknown>;
    if (typeof label !== "string" || label.trim() === "" || revoked === true) return [];
    return [{ label: label.trim(), seen: typeof lastSeen === "number" && Number.isFinite(lastSeen) ? lastSeen : null }];
  });
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "14:05 today", "yesterday", "3 January", with the year when it is another; by this device's own day. */
function sinceWords(at: number, now: number): string {
  const d = new Date(at);
  const n = new Date(now);
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000);
  if (days <= 0) return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") + " today";
  if (days === 1) return "yesterday";
  return d.getDate() + " " + MONTHS[d.getMonth()] + (d.getFullYear() === n.getFullYear() ? "" : " " + d.getFullYear());
}

/** At most this many devices are named one by one. */
const NAMED_DEVICES = 3;

/**
 * What Delete for good asks, once, a line for each thing a person should know: what goes, from where and when, and that
 * it cannot be undone; that what the tutor was asked about the note goes and the explainers made from it stay
 * (lara-server purge-derived.ts); that ink not synced yet goes too, naming each device not heard from since the note was
 * deleted, or saying that the Mac could not tell (devices null); and that all of it is kept on the Mac for 30 days
 * (lara-server CONTRACT.md, "Deleted for good": every copy is gone about 33 days on; the log ro keeps on a device is
 * ro's own, and Lära cannot clear it).
 */
export function purgeWords(
  item: { readonly kind: "note"; readonly strokes: number; readonly removed: number } | { readonly kind: "project" },
  o: { readonly devices: readonly OtherDevice[] | null; readonly now: number },
): string[] {
  const goes = " Lära on your Mac now, and your other devices when they next sync.";
  const copy = "Your Mac keeps a safety copy for 30 days." + (o.devices === null || o.devices.length > 0 ? " ro's own record on a paired device keeps it longer." : "");
  if (item.kind === "project") return ["This project leaves" + goes + " Its notes stay, in Notes. This cannot be undone.", copy];
  const n = Math.max(0, Math.floor(item.strokes));
  const what = n === 0 ? "This note leaves" : "This note and its " + (n === 1 ? "one stroke" : n.toLocaleString("en-US") + " strokes") + " leave";
  const behind = (o.devices ?? []).filter((d) => d.seen === null || d.seen < item.removed);
  const named = behind.slice(0, NAMED_DEVICES).map((d) => d.label + (d.seen === null ? " has not synced yet." : " has not synced since " + sinceWords(d.seen, o.now) + "."));
  const rest = behind.length - named.length;
  if (rest > 0) named.push(rest === 1 ? "One more device has not synced either." : rest + " more devices have not synced either.");
  if (o.devices === null) named.push("Lära could not check your other devices.");
  return [what + goes + " This cannot be undone.", "What you asked the tutor about it goes too. Explainers made from it stay.", ["Ink written on another device and not synced yet goes too.", ...named].join(" "), copy];
}

/** Why Delete for good did not happen, in plain words, from the answer's status and error code. */
export function purgeFailWords(status: number | null, error: string | null): string {
  if (status === null) return "Lära on your Mac did not answer, so this may not be deleted yet. Look again when it is back.";
  if (status === 404) return "That is not in Recently deleted any more.";
  if (error === "page-live" || error === "project-live") return "That is not deleted any more, so it was kept.";
  if (error === "page-purged" || error === "project-purged") return "That was deleted for good already.";
  return "Nothing was deleted for good. Try again.";
}

/** How many rows Recently deleted shows at first, and how many more each "Show more" adds. */
export const BIN_PAGE = 50;

/** The rows of Recently deleted shown now: the first limit, and how many wait behind "Show more". */
export function binSlice<T>(items: readonly T[], limit: number): { readonly shown: T[]; readonly more: number } {
  const n = Math.max(0, Math.min(items.length, limit));
  return { shown: items.slice(0, n), more: items.length - n };
}

/** The "Show more" button's words: the next page's size, or what is left when that is fewer. */
export const showMoreWords = (more: number): string => "Show " + Math.min(more, BIN_PAGE) + " more";

// ---- search --------------------------------------------------------------------------------------

/** Letters and digits, case and accents set aside, as the server's word search reads them. */
export function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== "");
}

/** Whether every word of the query starts a word of the title. */
export function titleMatches(title: string, query: string): boolean {
  const q = wordsOf(query);
  if (q.length === 0) return false;
  const t = wordsOf(title);
  return q.every((w) => t.some((x) => x.startsWith(w)));
}

export interface Found {
  readonly note: Note;
  /** What the converted text said around the words, when the text matched. */
  readonly snippet: string | null;
  readonly by: "title" | "text" | "both";
}

/**
 * Titles and the server's hits in converted text, joined: one row per note, every note whose title
 * matches first (in the chosen order), then the notes only the text matched, best hit first. A hit
 * on a page that is not a note any more is left out.
 */
export function searchNotes(notes: readonly Note[], query: string, hits: readonly SearchHit[], sort: SortBy): Found[] {
  const byId = new Map(notes.map((n) => [n.id, n] as const));
  const snippet = new Map<string, string>();
  for (const h of [...hits].sort((a, b) => b.score - a.score)) if (byId.has(h.page) && !snippet.has(h.page)) snippet.set(h.page, h.snippet);
  const titled = notes.filter((n) => titleMatches(n.title, query)).sort(compareNotes(sort));
  const out: Found[] = titled.map((n) => ({ note: n, snippet: snippet.get(n.id) ?? null, by: snippet.has(n.id) ? "both" : "title" }));
  const seen = new Set(titled.map((n) => n.id));
  for (const [page, text] of snippet) if (!seen.has(page)) out.push({ note: byId.get(page)!, snippet: text, by: "text" });
  return out;
}

export const foundWords = (n: number, query: string): string => (n === 0 ? "No note has \u201c" + query.trim() + "\u201d in its name or its converted text." : n === 1 ? "1 note found." : n + " notes found.");

// ---- moving through the grid ---------------------------------------------------------------------

/** The tile the focus goes to after a key: arrows by one and by a row, Home and End; null for any other key. */
export function gridMove(index: number, key: string, columns: number, count: number): number | null {
  if (count === 0) return null;
  const cols = Math.max(1, columns);
  const clamp = (i: number): number => Math.min(count - 1, Math.max(0, i));
  switch (key) {
    case "ArrowLeft":
      return clamp(index - 1);
    case "ArrowRight":
      return clamp(index + 1);
    case "ArrowUp":
      return index - cols >= 0 ? index - cols : index;
    case "ArrowDown":
      // On the row above a short last row, down goes to the last tile; on the last row it stays.
      return Math.floor(index / cols) < Math.floor((count - 1) / cols) ? Math.min(index + cols, count - 1) : index;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

// ---- choosing several ----------------------------------------------------------------------------

export function toggled(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Only the chosen notes still shown: a note moved or deleted meanwhile drops out. */
export const stillShown = (selected: ReadonlySet<string>, shown: readonly Note[]): Set<string> => new Set(shown.map((n) => n.id).filter((id) => selected.has(id)));

export const chosenWords = (n: number): string => (n === 0 ? "Choose notes" : n === 1 ? "1 note chosen" : n + " notes chosen");

// ---- projects as the Library lists them ----------------------------------------------------------

/** The projects in the side list: live and not archived, in their order, Notes first; and the archived ones apart. */
export function sideProjects(s: ProjectsState | null): { readonly live: readonly Project[]; readonly archived: readonly Project[] } {
  if (s === null) return { live: [], archived: [] };
  const live = s.view.projects.filter((p) => p.archived !== true);
  const notes = live.filter((p) => p.id === DEFAULT_PROJECT);
  return { live: [...notes, ...live.filter((p) => p.id !== DEFAULT_PROJECT)], archived: s.view.projects.filter((p) => p.archived === true) };
}

/** The project a view names; "all" is All notes. A project not live any more is All notes. */
export function placeOf(asked: string | null, s: ProjectsState | null): string {
  if (asked === null || asked === ALL) return ALL;
  if (s === null) return asked === DEFAULT_PROJECT ? DEFAULT_PROJECT : ALL;
  return s.view.byId.has(asked) ? asked : ALL;
}

/** The name of a view: "All notes", or the project's. */
export const placeName = (place: string, s: ProjectsState | null): string => (place === ALL ? "All notes" : s === null ? "Notes" : projectById(s, place).name);
