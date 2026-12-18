import { describe, expect, test } from "bun:test";
import { FSRS45_WEIGHTS, fsrs45Scheduler, fsrsFirst, fsrsInterval, fsrsNext, fsrsReplay, fsrsRetrievability } from "./fsrs.ts";
import type { Grade } from "./mastery.ts";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

describe("FSRS-4.5 formulas", () => {
  test("recall is 0.9 exactly after one stability, and 1 at once", () => {
    expect(fsrsRetrievability(5, 5)).toBeCloseTo(0.9, 12);
    expect(fsrsRetrievability(0, 5)).toBe(1);
    expect(fsrsRetrievability(1, 0)).toBe(0);
  });

  test("the interval at retention 0.9 is the stability; a higher retention is shorter", () => {
    expect(fsrsInterval(7)).toBeCloseTo(7, 9);
    expect(fsrsInterval(7, 0.95)).toBeLessThan(7);
    expect(fsrsInterval(7, 0.8)).toBeGreaterThan(7);
  });

  test("the first review takes stability w[grade-1] and difficulty w4 - (grade-3) w5", () => {
    const grades: Grade[] = [1, 2, 3, 4];
    for (const g of grades) {
      const c = fsrsFirst(g, T0);
      expect(c.stability).toBe(FSRS45_WEIGHTS[g - 1]!);
      expect(c.difficulty).toBeCloseTo(Math.min(10, Math.max(1, 5.1618 - (g - 3) * 1.2298)), 9);
    }
    expect(fsrsFirst(1, T0).lapses).toBe(1);
  });

  test("a good review at the due date follows the success formula by hand", () => {
    const first = fsrsFirst(3, T0);
    const next = fsrsNext(first, 3, T0 + first.stability * DAY);
    const s = 3.7145;
    const d = 5.1618;
    const expected = s * (Math.exp(1.6474) * (11 - d) * s ** -0.1367 * (Math.exp(1.0461 * 0.1) - 1) + 1);
    expect(next.stability).toBeCloseTo(expected, 9);
    expect(next.difficulty).toBeCloseTo(d, 9);
    expect(next.reviews).toBe(2);
  });

  test("easy grows stability more than good, good more than hard; again lowers it and raises difficulty", () => {
    const first = fsrsFirst(3, T0);
    const at = T0 + 4 * DAY;
    const [again, hard, good, easy] = ([1, 2, 3, 4] as Grade[]).map((g) => fsrsNext(first, g, at));
    expect(easy!.stability).toBeGreaterThan(good!.stability);
    expect(good!.stability).toBeGreaterThan(hard!.stability);
    expect(hard!.stability).toBeGreaterThan(first.stability);
    expect(again!.stability).toBeLessThan(first.stability);
    expect(again!.difficulty).toBeGreaterThan(first.difficulty);
    expect(again!.lapses).toBe(1);
  });

  test("a later success grows stability more: recall was harder", () => {
    const first = fsrsFirst(3, T0);
    expect(fsrsNext(first, 3, T0 + 10 * DAY).stability).toBeGreaterThan(fsrsNext(first, 3, T0 + 2 * DAY).stability);
  });
});

describe("fsrs45Scheduler", () => {
  const sched = fsrs45Scheduler();

  test("no history: due now, no strength", () => {
    expect(sched.state({ history: [], now: T0 })).toEqual({ due: T0, strength: 0, stability: 0, reviews: 0 });
  });

  test("one good review is due after w2 days at retention 0.9", () => {
    const s = sched.state({ history: [{ at: T0, grade: 3, credit: 1 }], now: T0 + DAY });
    expect(s.due).toBeCloseTo(T0 + 3.7145 * DAY, 0);
    expect(s.strength).toBeLessThan(1);
    expect(s.strength).toBeGreaterThan(0.9);
  });

  test("the order of events does not matter; events with no credit are skipped", () => {
    const a = { at: T0, grade: 3 as Grade, credit: 1 };
    const b = { at: T0 + 3 * DAY, grade: 4 as Grade, credit: 1 };
    const z = { at: T0 + DAY, grade: 1 as Grade, credit: 0 };
    expect(sched.state({ history: [b, z, a], now: T0 + 9 * DAY })).toEqual(sched.state({ history: [a, b], now: T0 + 9 * DAY }));
  });

  test("partial credit moves stability part of the way", () => {
    const first = { at: T0, grade: 3 as Grade, credit: 1 };
    const full = fsrsReplay([first, { at: T0 + 4 * DAY, grade: 3, credit: 1 }])!;
    const half = fsrsReplay([first, { at: T0 + 4 * DAY, grade: 3, credit: 0.5 }])!;
    expect(half.stability).toBeCloseTo(3.7145 + 0.5 * (full.stability - 3.7145), 9);
  });

  test("refuses too few weights", () => {
    expect(() => fsrs45Scheduler({ weights: [1, 2, 3] })).toThrow("17 weights");
  });
});
