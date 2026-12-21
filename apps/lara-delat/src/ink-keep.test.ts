import { expect, test } from "bun:test";
import { keepPlan, type KeptSection, keptSince } from "./ink-keep.ts";

const DAY = 86_400_000;
const MB = 1_000_000;
const k = (region: string, converted: number, mb: number, pinned = false, page = "p1"): KeptSection => ({ page, region, converted, bytes: mb * MB, pinned });

test("the time rule: ink kept longer than the kept days goes; pinned ink never does", () => {
  const now = 100 * DAY;
  const p = keepPlan([k("old", 60 * DAY, 1), k("new", 90 * DAY, 1), k("pinned", 0, 1, true)], { original: "30d", cap: "none" }, now);
  expect(p.due).toEqual([{ page: "p1", region: "old", why: "time", days: 30 }]);
  expect(p.keptBytes).toBe(2 * MB);
  expect(p.pinnedBytes).toBe(1 * MB);
  expect(p.next).toEqual({ at: 120 * DAY, page: "p1", region: "new" });
});

test("the size rule: over the cap the oldest unpinned ink goes first, until the rest fits", () => {
  const now = 10 * DAY;
  const kept = [k("c", 3 * DAY, 30), k("a", 1 * DAY, 30), k("pin", 0, 30, true), k("b", 2 * DAY, 30)];
  const p = keepPlan(kept, { original: "forever", cap: 50 }, now);
  // 120 MB kept, cap 50: a (oldest unpinned) then b then c go; the pinned 30 MB stays and counts.
  expect(p.due.map((d) => [d.region, d.why])).toEqual([["a", "size"], ["b", "size"], ["c", "size"]]);
  expect(p.due[0]!.days).toBe(9);
  expect(p.keptBytes).toBe(30 * MB);
  expect(p.next).toBeNull();
  // Under the cap nothing goes.
  expect(keepPlan(kept, { original: "forever", cap: 200 }, now).due).toEqual([]);
  // No limit and forever: nothing ever goes.
  expect(keepPlan(kept, { original: "forever", cap: "none" }, now)).toMatchObject({ due: [], keptBytes: 120 * MB, next: null });
});

test("both rules: the time rule first, then the size rule on what is left; the same pick in any order", () => {
  const now = 400 * DAY;
  const kept = [k("x", 10 * DAY, 100, false, "p2"), k("y", 390 * DAY, 150), k("z", 380 * DAY, 100), k("w", 380 * DAY, 100, false, "p0")];
  const p = keepPlan(kept, { original: "1y", cap: 200 }, now);
  expect(p.due).toEqual([
    { page: "p2", region: "x", why: "time", days: 365 },
    { page: "p0", region: "w", why: "size", days: 20 },
    { page: "p1", region: "z", why: "size", days: 20 },
  ]);
  expect(keepPlan([...kept].reverse(), { original: "1y", cap: 200 }, now)).toEqual(p);
  expect(p.next).toEqual({ at: 390 * DAY + 365 * DAY, page: "p1", region: "y" });
});

test("the kept time starts at the latest of the first conversion, a convert again, and the page's last restore", () => {
  expect(keptSince({ converted: 5 * DAY })).toBe(5 * DAY);
  expect(keptSince({ converted: 5 * DAY, reconverted: 9 * DAY })).toBe(9 * DAY);
  expect(keptSince({ converted: 5 * DAY, restored: 45 * DAY })).toBe(45 * DAY);
  expect(keptSince({ converted: 5 * DAY, reconverted: 50 * DAY, restored: 45 * DAY })).toBe(50 * DAY);
  // A restore before the conversion (an older remove and restore) changes nothing.
  expect(keptSince({ converted: 5 * DAY, restored: 1 * DAY })).toBe(5 * DAY);
});

test("a page restored on day 45 gives its kept ink the full 30 days again: nothing is due until day 75", () => {
  const since = keptSince({ converted: 0, restored: 45 * DAY });
  const kept = [{ ...k("late", 0, 1), since }];
  const rules = { original: "30d" as const, cap: "none" as const };
  expect(keepPlan(kept, rules, 45 * DAY).due).toEqual([]);
  expect(keepPlan(kept, rules, 75 * DAY - 1).due).toEqual([]);
  expect(keepPlan(kept, rules, 45 * DAY).next).toEqual({ at: 75 * DAY, page: "p1", region: "late" });
  expect(keepPlan(kept, rules, 75 * DAY).due).toEqual([{ page: "p1", region: "late", why: "time", days: 30 }]);
  // Without the restore the same ink was due on day 30.
  expect(keepPlan([k("late", 0, 1)], rules, 45 * DAY).due.map((d) => d.region)).toEqual(["late"]);
});

test("the size rule takes the ink whose kept time started first: a restored page's ink is not the first to go", () => {
  const kept = [{ ...k("restored", 0, 30), since: 50 * DAY }, k("older", 10 * DAY, 30)];
  const p = keepPlan(kept, { original: "forever", cap: 50 }, 60 * DAY);
  expect(p.due).toEqual([{ page: "p1", region: "older", why: "size", days: 50 }]);
});

const erased = (region: string, at: number, mb: number, ids: string[] = [region + "-s"]): KeptSection => ({ page: "p1", region, converted: at, since: at, bytes: mb * MB, pinned: false, erased: ids });

test("erased ink: the same time rule, from when it was erased, and it is said apart from the sections", () => {
  const now = 100 * DAY;
  const p = keepPlan([erased("h-old", 60 * DAY, 2, ["a", "b"]), erased("h-new", 90 * DAY, 1), k("sec", 90 * DAY, 3)], { original: "30d", cap: "none" }, now);
  expect(p.due).toEqual([{ page: "p1", region: "h-old", why: "time", days: 30, erased: ["a", "b"] }]);
  expect([p.keptBytes, p.sections, p.erasedBytes, p.erasedStrokes]).toEqual([4 * MB, 1, 1 * MB, 1]);
  expect(p.next).toEqual({ at: 120 * DAY, page: "p1", region: "h-new" });
});

test("erased ink is kept at least a day whatever the setting, by the time rule and the size rule", () => {
  const now = 100 * DAY;
  const young = erased("young", now - DAY + 1, 100);
  const day = erased("day", now - DAY, 1);
  // Do not keep it: what was erased a day ago goes; what was erased since stays, and is the next to go.
  const p = keepPlan([young, day], { original: "0d", cap: "none" }, now);
  expect(p.due.map((d) => d.region)).toEqual(["day"]);
  expect(p.next).toEqual({ at: now + 1, page: "p1", region: "young" });
  // Far over the cap, the young one still stays, and the older kept ink goes first.
  const q = keepPlan([young, k("sec", 50 * DAY, 10)], { original: "forever", cap: 50 }, now);
  expect(q.due.map((d) => [d.region, d.why])).toEqual([["sec", "size"]]);
  expect(q.keptBytes).toBe(100 * MB);
});

test("over the cap, erased ink and kept ink go together, oldest first", () => {
  const now = 100 * DAY;
  const p = keepPlan([k("s1", 10 * DAY, 30), erased("e1", 5 * DAY, 30), erased("e2", 20 * DAY, 30)], { original: "forever", cap: 50 }, now);
  expect(p.due.map((d) => d.region)).toEqual(["e1", "s1"]);
  expect(p.due[0]!.erased).toEqual(["e1-s"]);
  expect([p.keptBytes, p.erasedStrokes, p.sections]).toEqual([30 * MB, 1, 0]);
});
