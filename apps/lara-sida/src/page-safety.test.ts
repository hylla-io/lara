import { expect, test } from "bun:test";
import type { PageInfo } from "./api.ts";
import { agoWords, deletedAgoWords, deletedPages, erasedWords, nextPageAfterDelete, parseErased, parsePagesAnswer, startPage } from "./page-safety.ts";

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

test("GET /api/pages reads { pages, removed }; an older answer has none removed", () => {
  const got = parsePagesAnswer({ pages: [{ id: "a", title: "A", created: 1, updated: 2, strokes: 3 }], removed: [{ id: "b", title: "B", created: 1, updated: 2, strokes: 5, removed: 9 }, { id: "Bad!" }] });
  expect(got.pages.map((p) => p.id)).toEqual(["a"]);
  expect(got.removed).toEqual([{ id: "b", title: "B", created: 1, updated: 2, strokes: 5, removed: 9 }]);
  expect(parsePagesAnswer({ pages: [] }).removed).toEqual([]);
});

test("Recently deleted lists every deleted page, however old, latest first: the server keeps them all", () => {
  const now = 1000 * DAY;
  const removed = [
    { ...page("old", 1), removed: now - 31 * DAY },
    { ...page("a", 1), removed: now - 2 * DAY },
    { ...page("ancient", 1), removed: now - 900 * DAY },
    { ...page("b", 1), removed: now - 3 * 60_000 },
  ];
  expect(deletedPages(removed).map((p) => p.id)).toEqual(["b", "a", "old", "ancient"]);
});

test("a deleted row says when it was deleted, never when it goes", () => {
  const now = 1000 * DAY;
  const said = [0, 3 * 60_000, DAY, 13 * DAY, 14 * DAY, 21 * DAY, 59 * DAY, 60 * DAY, 200 * DAY, 365 * DAY, 800 * DAY].map((ago) => deletedAgoWords(now - ago, now));
  expect(said).toEqual([
    "Deleted just now",
    "Deleted 3 minutes ago",
    "Deleted yesterday",
    "Deleted 13 days ago",
    "Deleted 2 weeks ago",
    "Deleted 3 weeks ago",
    "Deleted 8 weeks ago",
    "Deleted 2 months ago",
    "Deleted 6 months ago",
    "Deleted 1 year ago",
    "Deleted 2 years ago",
  ]);
  // A clock behind the delete reads as just now.
  expect(deletedAgoWords(now + DAY, now)).toBe("Deleted just now");
  for (const w of said) expect(w).not.toMatch(/goes|kept|more day/i);
});

test("erased ink reads newest first and says how much and when", () => {
  const now = 1_000_000_000;
  const list = parseErased({ erased: [{ id: "h1", time: now - 3 * 60_000, ids: ["a", "b"] }, { id: "h2", time: now - 5_000, ids: ["c"] }, { id: "h3", time: 1, ids: [] }, "x"] });
  expect(list.map((g) => g.id)).toEqual(["h2", "h1"]);
  expect(list.map((g) => erasedWords(g, now))).toEqual(["1 stroke, just now", "2 strokes, 3 minutes ago"]);
  expect([agoWords(now - 3_600_000, now), agoWords(now - 2 * DAY, now), agoWords(now - DAY, now)]).toEqual(["1 hour ago", "2 days ago", "yesterday"]);
});

test("erased ink: rows that would read the same are one row, with all their strokes", async () => {
  const { erasedRows, erasedWords } = await import("./page-safety.ts");
  const now = Date.UTC(2026, 11, 20, 12, 0, 0);
  const rows = erasedRows([{ id: "a", time: now - 5_000, ids: ["s1"] }, { id: "b", time: now - 9_000, ids: ["s2"] }, { id: "c", time: now - 3 * 3_600_000, ids: ["s3", "s4"] }], now);
  expect(rows.map((r) => erasedWords(r, now))).toEqual(["2 strokes, just now", "2 strokes, " + erasedWords({ id: "c", time: now - 3 * 3_600_000, ids: ["x"] }, now).split(", ")[1]]);
  expect(rows[0]!.ids).toEqual(["s1", "s2"]);
  expect(new Set(rows.map((r) => erasedWords(r, now))).size).toBe(rows.length);
});
