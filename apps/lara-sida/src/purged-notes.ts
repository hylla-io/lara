/**
 * A note deleted for good on the Mac (lara-delat purge.ts), on this device: all the device kept of it for itself goes,
 * and when something written here had never reached the Mac, the device says so once, in one plain line, instead of
 * losing it in silence.
 *
 * What goes: in a browser the note's ink, unsent changes, cursor and view (canvas-idb.ts); on every device its paper, its
 * turn, its preview's signature, its waiting conversions, "the page last opened", and what was kept per section (how it
 * shows, its hand, its words as first read). Those last are kept by section id alone, so the notebook also keeps which of
 * them are the page's (sectionsKey). Inside ro the ink is the board's, which turns it into stubs itself (log-board.ts);
 * the log ro keeps is ro's own, and no page can take from it.
 *
 * Nothing here touches another note. Plain logic over what is given, so the tests run it with fakes.
 */
import { AS_READ_KEY, HAND_CHOICE_KEY } from "./canvas-hand.ts";
import { SHOW_KEY } from "./canvas-regions.ts";
import type { DeviceStore } from "./canvas-store.ts";
import type { DeviceKeep, KvLike, StorageLike } from "./device-keep.ts";
import { LEAN_WAITING_KEY } from "./device-convert.ts";
import { sigKey } from "./library-thumbs.ts";
import { viewKey } from "./log-ink.ts";
import { turnStoreKey } from "./notebook-turn.ts";
import { LAST_PAGE_KEY } from "./page-safety.ts";
import { paperKey } from "./paper.ts";
import { isPageId } from "./wire.ts";

/** Where this device keeps which notes it has cleared, and what it still has to say was lost. */
export const PURGED_KEY = "lara.purged";
/** The sections asked to convert while the Mac was away (ink-page.ts), on this device. */
export const WAITING_KEY = "lara.convert.waiting";
/** Changes an older page kept unsent in localStorage (ink-page.ts moves them to the device's store). */
export const unsentKey = (page: string): string => "lara-unsent:" + page;
/** The page's sections that have something of their own under the by-section keys. */
export const sectionsKey = (page: string): string => "lara-sections:" + page;
const BY_SECTION: readonly string[] = [SHOW_KEY, HAND_CHOICE_KEY, AS_READ_KEY];

/** A note deleted for good with writing on this device the Mac never had. */
export interface LostHere {
  readonly page: string;
  readonly title: string | null;
}

interface Memo {
  readonly cleared: readonly string[];
  readonly lost: readonly LostHere[];
}

const isId = (v: unknown): v is string => typeof v === "string" && isPageId(v);

export function parseMemo(text: string | null): Memo {
  let v: unknown = null;
  try {
    v = JSON.parse(text ?? "null");
  } catch {
    v = null;
  }
  const o = typeof v === "object" && v !== null ? (v as { cleared?: unknown; lost?: unknown }) : {};
  return {
    cleared: Array.isArray(o.cleared) ? o.cleared.filter(isId) : [],
    lost: Array.isArray(o.lost)
      ? o.lost.flatMap((x): LostHere[] => (typeof x === "object" && x !== null && isId((x as LostHere).page) ? [{ page: (x as LostHere).page, title: typeof (x as LostHere).title === "string" ? (x as LostHere).title : null }] : []))
      : [],
  };
}

/** What is said once: which note went, and that the writing here went with it. */
export function lostWords(lost: LostHere, device: string): string {
  const name = lost.title === null || lost.title.trim() === "" ? "A note" : "“" + lost.title.trim() + "”";
  return name + " was deleted for good on your Mac. What you wrote on it on " + device + " had not reached the Mac, so it is gone too.";
}

/** The same on the note itself, opened by its link: its banner names it already. */
export const lostHereWords = (device: string): string => "It cannot be brought back. What you wrote here on " + device + " had not reached the Mac, so it is gone too.";

const json = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? "null") as unknown;
  } catch {
    return null;
  }
};

/** The keys of these pages out of localStorage, and their parts of the keys shared by every page. */
export function forgetLocal(local: StorageLike, pages: readonly string[]): void {
  const gone = new Set(pages);
  const drop = (key: string): void => {
    if (local.getItem(key) !== null) local.removeItem(key);
  };
  const sections = new Set<string>();
  for (const p of gone) {
    const ids = json(local.getItem(sectionsKey(p)));
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === "string") sections.add(id);
    for (const key of [sectionsKey(p), paperKey(p), turnStoreKey(p), sigKey(p), unsentKey(p)]) drop(key);
  }
  if (sections.size > 0) {
    for (const key of BY_SECTION) {
      const kept = json(local.getItem(key));
      if (typeof kept !== "object" || kept === null || Array.isArray(kept)) continue;
      const entries = Object.entries(kept);
      const left = entries.filter(([id]) => !sections.has(id));
      if (left.length === entries.length) continue;
      if (left.length === 0) local.removeItem(key);
      else local.setItem(key, JSON.stringify(Object.fromEntries(left)));
    }
  }
  for (const key of [WAITING_KEY, LEAN_WAITING_KEY]) {
    const list = json(local.getItem(key));
    if (!Array.isArray(list)) continue;
    const left = list.filter((w) => !(typeof w === "object" && w !== null && gone.has((w as { page?: string }).page ?? "")));
    if (left.length === list.length) continue;
    if (left.length === 0) local.removeItem(key);
    else local.setItem(key, JSON.stringify(left));
  }
}

export interface PurgedNotesDeps {
  readonly local: () => StorageLike | null;
  readonly keep: DeviceKeep;
  /** The host's kv inside ro, else null. */
  readonly kv: () => KvLike | null;
  /** The browser's own ink store; null inside ro, where the board holds the ink. */
  readonly store: () => Promise<DeviceStore | null>;
  /** Inside ro: what the board saw go that the Mac never had (LogBoard.takeLost). */
  readonly lost: () => readonly LostHere[];
}

export interface PurgedNotes {
  /** Clears these notes, deleted for good (GET /api/pages purged); titles: names the page still knows. Resolves what is still to be said. */
  take(purged: readonly string[], titles?: ReadonlyMap<string, string>): Promise<readonly LostHere[]>;
  /** The lines were read (or this page's was, on the page itself): not said again. */
  said(page?: string): Promise<void>;
}

export function createPurgedNotes(deps: PurgedNotesDeps): PurgedNotes {
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = turn.then(run, run);
    turn = next.catch(() => undefined);
    return next;
  };
  // load() answers with what it first read: the value now is get()'s.
  const kept = async (key: string): Promise<string | null> => (await deps.keep.load(key), deps.keep.get(key));
  const save = async (memo: Memo): Promise<void> => void (await deps.keep.set(PURGED_KEY, memo.cleared.length === 0 && memo.lost.length === 0 ? null : JSON.stringify({ v: 1, ...memo })));
  return {
    take: (purged, titles) =>
      inTurn(async () => {
        const fromBoard = deps.lost();
        const memo = parseMemo(await kept(PURGED_KEY));
        if (purged.length === 0) return memo.lost;
        const cleared = new Set(memo.cleared);
        const fresh = purged.filter((p) => !cleared.has(p));
        const lost = new Map(memo.lost.map((l) => [l.page, l]));
        // A board read again from ro's log sees the same writes go again: said the first time only.
        for (const l of fromBoard) if (!cleared.has(l.page)) lost.set(l.page, l);
        const store = await deps.store();
        // Every time: a page left open may have kept a stroke since.
        if (store !== null) for (const l of await store.forgetPages(purged).catch(() => [])) if (!lost.has(l.page)) lost.set(l.page, { page: l.page, title: titles?.get(l.page) ?? null });
        try {
          const local = deps.local();
          if (local !== null) forgetLocal(local, purged);
        } catch {
          // No localStorage to read: nothing of the note is kept there.
        }
        const kv = deps.kv();
        if (kv !== null) for (const p of fresh) await kv.delete(viewKey(p)).catch(() => false);
        const last = await kept(LAST_PAGE_KEY);
        if (last !== null && purged.includes(last)) await deps.keep.set(LAST_PAGE_KEY, null);
        const next: Memo = { cleared: [...new Set([...memo.cleared, ...purged])], lost: [...lost.values()] };
        if (JSON.stringify(next) !== JSON.stringify({ cleared: memo.cleared, lost: memo.lost })) await save(next);
        return next.lost;
      }),
    said: (page) =>
      inTurn(async () => {
        const memo = parseMemo(await kept(PURGED_KEY));
        await save({ ...memo, lost: page === undefined ? [] : memo.lost.filter((l) => l.page !== page) });
      }),
  };
}
