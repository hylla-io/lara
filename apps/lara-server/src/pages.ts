/**
 * The notebook's pages, folded from the change log: a page is made by a "page.create" entry and
 * renamed by "page.rename", both from device "mac-page" when the page asks. A page that only
 * strokes name (synced before any create) is listed too, titled by its id. The list is built
 * from the log's index; only the create and rename entries are read from the file.
 */
import { cursorAt, type Entry, isPageId, KIND_PAGE_CREATE, KIND_PAGE_RENAME, type Json } from "lara-delat";
import type { ChangeLog, IndexRow } from "./changelog.ts";
import { MAC_PAGE_DEVICE } from "./store.ts";

export const FIRST_PAGE = "p1";
export const DEFAULT_TITLE = "Untitled";
export const MAX_TITLE = 200;

export interface PageSummary {
  readonly id: string;
  readonly title: string;
  /** Epoch milliseconds. */
  readonly created: number;
  readonly updated: number;
  /** Visible strokes. */
  readonly strokes: number;
}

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

interface Fold {
  created: number;
  updated: number;
  title: string | null;
  added: Set<string>;
  hidden: Set<string>;
}

/** Folds index rows and the page entries into summaries. Pure. */
export function foldPages(options: { rows: readonly IndexRow[]; titled: readonly Entry[] }): PageSummary[] {
  const byPage = new Map<string, Fold>();
  const fold = (page: string, time: number): Fold => {
    let f = byPage.get(page);
    if (!f) byPage.set(page, (f = { created: time, updated: time, title: null, added: new Set(), hidden: new Set() }));
    return f;
  };
  const titles = new Map<string, string>();
  for (const e of options.titled) titles.set(e.id, (e.payload as { title: string }).title);
  for (const row of options.rows) {
    if (row.page === null) continue;
    const f = fold(row.page, row.time);
    f.created = Math.min(f.created, row.time);
    f.updated = Math.max(f.updated, row.time);
    const prefix = "stroke:" + row.page + "/";
    const ids = row.targets.filter((t) => t.startsWith(prefix));
    if (row.kind === "stroke.add") for (const t of ids) f.added.add(t);
    else if (row.kind === "stroke.hide") for (const t of ids) f.hidden.add(t);
    else if (row.kind === "stroke.show") for (const t of ids) f.hidden.delete(t);
    else if (row.kind === KIND_PAGE_CREATE || row.kind === KIND_PAGE_RENAME) {
      const title = titles.get(row.id);
      if (title !== undefined) f.title = title;
    }
  }
  const out: PageSummary[] = [];
  for (const [id, f] of byPage) {
    let strokes = 0;
    for (const t of f.added) if (!f.hidden.has(t)) strokes += 1;
    out.push({ id, title: f.title ?? id, created: f.created, updated: f.updated, strokes });
  }
  return out.sort((a, b) => b.created - a.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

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
  const write = (kind: string, page: string, title: string, when: (has: (target: string) => boolean) => boolean = () => true) =>
    log.appendLocal((turn) =>
      when(turn.has)
        ? [{ id: options.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: options.now(), kind, payload: { v: 1, page, title, meta: { seen: cursorAt(turn.head) } } as Json }]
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
      await write(KIND_PAGE_RENAME, id, t);
      return one(id);
    },
    async ensureFirst() {
      if (log.rows().some((r) => r.page === FIRST_PAGE)) return;
      await write(KIND_PAGE_CREATE, FIRST_PAGE, "Page 1", (has) => !has("page:" + FIRST_PAGE));
    },
  };
}
