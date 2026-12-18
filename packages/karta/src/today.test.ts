import { describe, expect, test } from "bun:test";
import { calculus } from "./calculus-fixture.ts";
import { fsrs45Scheduler } from "./fsrs.ts";
import type { ReviewEvent } from "./mastery.ts";
import { DEFAULT_TODAY_COSTS, today, type TodayInput } from "./today.ts";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const sched = fsrs45Scheduler();

const run = (over: Partial<TodayInput>) => {
  const r = today(calculus(), { tracks: [], histories: new Map(), scheduler: sched, now: T0, minutes: 60, ...over });
  if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
  return r.value;
};
const label = (i: { kind: string; conceptId?: string; problemId?: string }) => `${i.kind}:${i.conceptId ?? i.problemId}`;

describe("today", () => {
  test("with nothing learned, a course track offers concepts in study order within the budget", () => {
    const t = run({ tracks: [{ id: "calc", title: "Calculus", goal: ["calc/derivative"] }], minutes: 50 });
    expect(t.items.map(label)).toEqual(["new:calc/function", "new:calc/limit"]);
    expect(t.minutes).toBe(48);
  });

  test("due reviews come first, weakest first, capped at the review share", () => {
    const old = (days: number): ReviewEvent[] => [{ at: T0 - days * DAY, grade: 3, credit: 1 }];
    const histories = new Map([["calc/function", old(30)], ["calc/limit", old(10)], ["calc/derivative", old(5)], ["calc/integral", old(20)]]);
    const t = run({ histories, minutes: 40, tracks: [{ id: "calc", title: "Calculus", goal: ["calc/ftc"] }] });
    // 40 minutes, half for reviews: two reviews of 8, the weakest (longest ago) first; then the one new concept left.
    expect(t.items.map(label)).toEqual(["review:calc/function", "review:calc/integral", "new:calc/ftc"]);
    expect(t.reviewsLeft).toBe(2);
  });

  test("minutes left after new work go to the remaining reviews", () => {
    const histories = new Map([["calc/function", [{ at: T0 - 30 * DAY, grade: 3 as const, credit: 1 }]], ["calc/limit", [{ at: T0 - 30 * DAY, grade: 3 as const, credit: 1 }]]]);
    const t = run({ histories, minutes: 16, tracks: [] });
    expect(t.items.map((i) => i.kind)).toEqual(["review", "review"]);
    expect(t.reviewsLeft).toBe(0);
  });

  test("new work is shared among tracks by weight; a shared concept is taken once", () => {
    const g = calculus();
    const t = today(g, {
      tracks: [
        { id: "a", title: "Derivatives", goal: ["calc/derivative"], weight: 2 },
        { id: "b", title: "Integrals", goal: ["calc/integral"] },
        { id: "p", title: "Puzzles", puzzles: ["calc/p-limit", "calc/p-deriv"] },
      ],
      histories: new Map(), scheduler: sched, now: T0, minutes: 120,
    });
    if (!t.ok) throw new Error("refused");
    expect(t.value.items.map(label)).toEqual([
      "new:calc/function", "new:calc/limit", "puzzle:calc/p-limit", "new:calc/derivative", "puzzle:calc/p-deriv",
    ]);
  });

  test("known and solved items are skipped", () => {
    const t = run({
      tracks: [{ id: "c", title: "C", goal: ["calc/limit"] }, { id: "p", title: "P", puzzles: ["calc/p-limit", "calc/p-deriv"] }],
      known: ["calc/function"], solved: ["calc/p-limit"], minutes: 100,
    });
    expect(t.items.map(label)).toEqual(["new:calc/limit", "puzzle:calc/p-deriv"]);
  });

  test("a track whose next item does not fit is done for the day", () => {
    const t = run({ tracks: [{ id: "c", title: "C", goal: ["calc/limit"] }], minutes: DEFAULT_TODAY_COSTS.newConcept - 1 });
    expect(t.items).toEqual([]);
  });

  test("dangling ids and bad weights are refused", () => {
    const r = today(calculus(), {
      tracks: [{ id: "x", title: "X", goal: ["nope"], puzzles: ["nope-p"], weight: 0 }], histories: new Map(), scheduler: sched, now: T0, minutes: 30,
    });
    expect(r.ok ? [] : r.faults.map((f) => f.code)).toEqual(["dangling-id", "dangling-id", "bad-track"]);
  });
});
