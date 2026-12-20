import { expect, test } from "bun:test";
import { keepPlan, type KeptSection } from "./ink-keep.ts";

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
