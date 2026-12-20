/**
 * The notebook's pages, folded from the change log: a page is made by a "page.create" entry and
 * renamed by "page.rename", both from device "mac-page" when the page asks. A page that only
 * strokes name (synced before any create) is listed too, titled by its id. The list is built
 * from the log's index; only the create and rename entries are read from the file.
 */
import { cursorAt, type Entry, foldPages as foldPagesShared, isPageId, KIND_PAGE_CREATE, KIND_PAGE_REMOVE, KIND_PAGE_RENAME, type Json, type PageSummary, titleHeads } from "lara-delat";
import type { ChangeLog, IndexRow } from "./changelog.ts";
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
  /** Takes a page out of the list for good (page.remove); false when no listed page has the id. Its entries stay in the log. */
  remove(id: string): Promise<boolean>;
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
  const list = async (): Promise<PageSummary[]> => {
    const titled = (await log.select(isTitled)).map((x) => x.entry);
    return foldPages({ rows: log.rows(), titled });
  };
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
      await log.appendLocal((turn) => [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind: KIND_PAGE_REMOVE, payload: { v: 1, page: id, meta: { seen: cursorAt(turn.head) } } as Json }]);
      return true;
    },
    async ensureFirst() {
      if (log.rows().some((r) => r.page === FIRST_PAGE)) return;
      await write(KIND_PAGE_CREATE, FIRST_PAGE, "Page 1", (has) => !has("page:" + FIRST_PAGE));
    },
  };
}
