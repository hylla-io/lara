/**
 * The notebook's pages, folded from the change log: a page is made by a "page.create" entry and
 * renamed by "page.rename", both from device "mac-page" when the page asks. A page that only
 * strokes name (synced before any create) is listed too, titled by its id. The list is built
 * from the log's index; only the create and rename entries are read from the file.
 */
import { cursorAt, type Entry, foldPages as foldPagesShared, isPageId, KIND_PAGE_CREATE, KIND_PAGE_REMOVE, KIND_PAGE_RENAME, type Json, type PageSummary, titleHeads } from "lara-delat";
import { ERASED_DAYS, type ErasedGroup, erasedGroups, foldPageList, isPageMark, isPagePurged, isTitledKind, KIND_PAGE_PURGE, KIND_PAGE_RESTORE, pageLives, pageOwner, PagePurgedError, type PageList, removeUpto } from "lara-delat";
import type { ChangeLog, IndexRow } from "./changelog.ts";
import { formatMark } from "./format-mark.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export const FIRST_PAGE = "p1";
export const DEFAULT_TITLE = "Untitled";
export const MAX_TITLE = 200;

export type { PageSummary };

/** A request the page store refuses; the server answers 400 with the message. */
export class PageInputError extends Error {
  override name = "PageInputError";
}

export interface PageStore {
  /** Newest first, by when each page was made. */
  list(): Promise<PageSummary[]>;
  create(options: { title?: string }): Promise<PageSummary>;
  /** Null when no page has the id. */
  rename(options: { id: string; title: string }): Promise<PageSummary | null>;
  /** Takes a page out of the list (page.remove, with the writes it has seen); false when no listed page has the id. Its entries stay in the log. */
  remove(id: string): Promise<boolean>;
  /** The live pages, the removed ones (for Recently deleted), and the ids of those deleted for good. */
  listAll(): Promise<PageList>;
  /** Brings a removed page back (page.restore); false when no removed page has the id. Throws PagePurgedError for one deleted for good. */
  restore(id: string): Promise<boolean>;
  /**
   * Deletes a removed page for good (page.purge, lara-delat purge.ts): "live" when the page is not deleted (only a
   * deleted one can be), "unknown" when no page has the id; throws PagePurgedError for one deleted for good already.
   * Decided in the log's write turn: a restore, or a device's write that keeps the page, landing just before it wins.
   */
  purge(id: string): Promise<"purged" | "live" | "unknown">;
  /** The hides of a page from the last ERASED_DAYS still standing, newest first (Erased ink). */
  erased(id: string): Promise<ErasedGroup[]>;
  /** Shows hidden strokes of a live page again (stroke.show); the number named. */
  showStrokes(id: string, ids: readonly string[]): Promise<number>;
  /** Makes page p1 when the log names no p1 yet. */
  ensureFirst(): Promise<void>;
}

/** A title as the person typed it, trimmed; refused when too long or holding control characters. */
export function checkTitle(value: unknown): string {
  if (typeof value !== "string") throw new PageInputError("title must be text");
  const title = value.trim();
  if (title.length > MAX_TITLE) throw new PageInputError("a title is at most " + MAX_TITLE + " characters");
  for (let i = 0; i < title.length; i++) {
    const c = title.charCodeAt(i);
    if (c < 32 || c === 127) throw new PageInputError("a title has no control characters");
  }
  return title;
}

/** Folds index rows and the page entries into summaries (lara-delat's foldPages; an index row is a page row). Pure. */
export const foldPages: (options: { rows: readonly IndexRow[]; titled: readonly Entry[] }) => PageSummary[] = foldPagesShared;

export function createPageStore(options: { log: ChangeLog; now: () => number; newId: () => string }): PageStore {
  const { log } = options;
  const isTitled = (row: IndexRow): boolean => row.page !== null && (row.kind === KIND_PAGE_CREATE || row.kind === KIND_PAGE_RENAME);
  // Titles, and the removes and restores that decide a page's life (page-life.ts).
  const isFolded = (row: IndexRow): boolean => row.page !== null && isTitledKind(row.kind);
  const listAll = async (): Promise<PageList> => {
    const titled = (await log.select(isFolded)).map((x) => x.entry);
    return foldPageList({ rows: log.rows(), titled });
  };
  const list = async (): Promise<PageSummary[]> => (await listAll()).pages;
  const one = async (id: string): Promise<PageSummary> => {
    const found = (await list()).find((p) => p.id === id);
    if (!found) throw new Error("the page just written is not in the log");
    return found;
  };
  const write = (kind: string, page: string, title: string, when: (has: (target: string) => boolean) => boolean = () => true, base?: readonly string[]) =>
    log.appendLocal((turn) =>
      when(turn.has)
        ? [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind, payload: { v: 1, page, title, ...(base !== undefined ? { base: [...base] } : {}), meta: { seen: cursorAt(turn.head) } } as Json }]
        : [],
    );
  return {
    list,
    async create({ title }) {
      const t = title === undefined ? DEFAULT_TITLE : checkTitle(title) || DEFAULT_TITLE;
      const id = options.newId().toLowerCase();
      if (!isPageId(id)) throw new Error("the new page id is not a page id");
      await write(KIND_PAGE_CREATE, id, t);
      return one(id);
    },
    async rename({ id, title }) {
      if (!isPageId(id)) return null;
      const t = checkTitle(title);
      if (t === "") throw new PageInputError("a title is at least one character");
      if (!log.rows().some((r) => r.page === id)) return null;
      // The names the Mac holds are all replaced: a rename here has seen every one (board.ts keepVersion).
      const heads = titleHeads((await log.select(isTitled)).map((x) => x.entry), id);
      await write(KIND_PAGE_RENAME, id, t, undefined, heads);
      return one(id);
    },
    async remove(id) {
      if (!isPageId(id) || !(await list()).some((p) => p.id === id)) return false;
      // upto: the writes on the page this remove has seen; a write another device makes unseen keeps the page.
      await log.appendLocal((turn) => [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind: KIND_PAGE_REMOVE, payload: { v: 1, page: id, upto: removeUpto(log.rows(), id), meta: { seen: cursorAt(turn.head) } } as Json }]);
      return true;
    },
    listAll,
    async restore(id) {
      if (!isPageId(id)) return false;
      // A late restore, from a device that was away, never brings back a page deleted for good.
      if (isPagePurged(log.rows(), id)) throw new PagePurgedError(id);
      if (!(await listAll()).removed.some((p) => p.id === id)) return false;
      await log.appendLocal((turn) => [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind: KIND_PAGE_RESTORE, payload: { v: 1, page: id, meta: { seen: cursorAt(turn.head) } } as Json }]);
      return true;
    },
    async purge(id) {
      if (!isPageId(id)) return "unknown";
      for (;;) {
        // The page's removes and restores are read from the file first (for their upto); whether it is still removed is
        // decided in the write turn, over the rows as they are then. One that landed in between is read, and it is asked again.
        const marks = (await log.select((r) => r.page === id && isPageMark(r.kind))).map((x) => x.entry);
        const read = new Set(marks.map((e) => e.id));
        let done = null as "purged" | "live" | "unknown" | "already" | null;
        await log.appendLocal((turn) => {
          if (turn.ownerPurged(pageOwner(id))) return (done = "already"), [];
          const rows = log.rows().filter((r) => r.page === id);
          if (rows.length === 0) return (done = "unknown"), [];
          if (rows.some((r) => isPageMark(r.kind) && !read.has(r.id))) return [];
          if (pageLives(rows, marks).get(id)?.removed !== true) return (done = "live"), [];
          done = "purged";
          // Only the Mac writes it (sync.ts refuses one a device pushes); the log reads the page as stubs from now on.
          return [...formatMark(turn, options), { id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind: KIND_PAGE_PURGE, payload: { v: 1, page: id, upto: removeUpto(rows, id), meta: { seen: cursorAt(turn.head) } } as Json }];
        });
        if (done === "already") throw new PagePurgedError(id);
        if (done !== null) return done;
      }
    },
    async erased(id) {
      if (!isPageId(id)) return [];
      return erasedGroups(log.rows(), id, options.now() - ERASED_DAYS * 24 * 60 * 60 * 1000);
    },
    async showStrokes(id, ids) {
      if (!isPageId(id)) throw new PageInputError("page must be a page id");
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 10_000 || !ids.every((x) => typeof x === "string" && x.length >= 1 && x.length <= 128)) throw new PageInputError("ids must be 1 to 10000 stroke ids");
      await log.appendLocal((turn) => [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind: "stroke.show", payload: { v: 1, page: id, ids: [...ids], meta: { seen: cursorAt(turn.head) } } as Json }]);
      return ids.length;
    },
    async ensureFirst() {
      if (log.rows().some((r) => r.page === FIRST_PAGE)) return;
      await write(KIND_PAGE_CREATE, FIRST_PAGE, "Page 1", (has) => !has("page:" + FIRST_PAGE));
    },
  };
}
