import { expect, test } from "bun:test";
import type { PageInfo } from "./api.ts";
import { agoWords, chooseStart, deletedPageWords, erasedWords, nextPageAfterDelete, parseErased, parsePagesAnswer, recentlyDeletedPages, startPage } from "./page-safety.ts";

const page = (id: string, updated: number): PageInfo => ({ id, title: "", created: updated, updated, strokes: 0 });
const DAY = 24 * 60 * 60 * 1000;

test("the next page after a delete is never a page deleted or waiting to be deleted", () => {
  const pages = [page("p1", 30), page("b", 20), page("c", 10)];
  // The bug: p1 deleted, then b within the Undo time; the next page was b.
  expect(nextPageAfterDelete(pages, new Set(["p1", "b"]))).toEqual({ open: "c" });
  expect(nextPageAfterDelete(pages, new Set(["p1"]))).toEqual({ open: "b" });
  expect(nextPageAfterDelete(pages, new Set(["p1", "b", "c"]))).toEqual({ make: true });
  expect(nextPageAfterDelete([], new Set())).toEqual({ make: true });
});

test("the start page: the link's, else the last opened if live, else the most recently changed live page, else a new one", () => {
  const live = [page("a", 10), page("b", 40)];
  expect(startPage({ asked: "gone", live, lastOpened: "a" })).toEqual({ open: "gone" });
  expect(startPage({ asked: null, live, lastOpened: "a" })).toEqual({ open: "a" });
  // Last opened was deleted: never opened again by default.
  expect(startPage({ asked: null, live, lastOpened: "p1" })).toEqual({ open: "b" });
  expect(startPage({ asked: null, live: [], lastOpened: "p1" })).toEqual({ make: true });
  expect(startPage({ asked: "Bad Id!", live, lastOpened: null })).toEqual({ open: "b" });
});

test("chooseStart asks for nothing when the link names a page, makes one when none is live, and keeps the last when the list cannot be read", async () => {
  let asked = 0;
  const deps = (live: PageInfo[] | null, last: string | null) => ({
    pages: async () => {
      asked += 1;
      return live === null ? null : { live };
    },
    lastOpened: async () => last,
    make: async () => "fresh",
  });
  expect(await chooseStart({ asked: "x", ...deps([], null) })).toBe("x");
  expect(asked).toBe(0);
  expect(await chooseStart({ asked: null, ...deps([], "p1") })).toBe("fresh");
  expect(await chooseStart({ asked: null, ...deps([page("q", 1)], "p1") })).toBe("q");
  expect(await chooseStart({ asked: null, ...deps(null, "k") })).toBe("k");
});

test("GET /api/pages reads { pages, removed }; an older answer has none removed", () => {
  const got = parsePagesAnswer({ pages: [{ id: "a", title: "A", created: 1, updated: 2, strokes: 3 }], removed: [{ id: "b", title: "B", created: 1, updated: 2, strokes: 5, removed: 9 }, { id: "Bad!" }] });
  expect(got.pages.map((p) => p.id)).toEqual(["a"]);
  expect(got.removed).toEqual([{ id: "b", title: "B", created: 1, updated: 2, strokes: 5, removed: 9 }]);
  expect(parsePagesAnswer({ pages: [] }).removed).toEqual([]);
});

test("Recently deleted keeps 30 days, latest first, and says when and how long", () => {
  const now = 100 * DAY;
  const removed = [
    { ...page("old", 1), removed: now - 31 * DAY },
    { ...page("a", 1), removed: now - 2 * DAY },
    { ...page("b", 1), removed: now - 3 * 60_000 },
  ];
  expect(recentlyDeletedPages(removed, now).map((p) => p.id)).toEqual(["b", "a"]);
  expect(deletedPageWords(removed[2]!, now)).toBe("Deleted 3 minutes ago; kept 30 more days");
  expect(deletedPageWords(removed[1]!, now)).toBe("Deleted 2 days ago; kept 28 more days");
});

test("erased ink reads newest first and says how much and when", () => {
  const now = 1_000_000_000;
  const list = parseErased({ erased: [{ id: "h1", time: now - 3 * 60_000, ids: ["a", "b"] }, { id: "h2", time: now - 5_000, ids: ["c"] }, { id: "h3", time: 1, ids: [] }, "x"] });
  expect(list.map((g) => g.id)).toEqual(["h2", "h1"]);
  expect(list.map((g) => erasedWords(g, now))).toEqual(["1 stroke, just now", "2 strokes, 3 minutes ago"]);
  expect([agoWords(now - 3_600_000, now), agoWords(now - 2 * DAY, now), agoWords(now - DAY, now)]).toEqual(["1 hour ago", "2 days ago", "yesterday"]);
});
