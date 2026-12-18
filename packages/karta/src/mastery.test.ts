import { describe, expect, test } from "bun:test";
import { frontier } from "./ops.ts";
import {
  creditFlow, DEFAULT_CREDIT_POLICY, type FsrsLike, fsrsScheduler, type Grade, masteredSet, type ReviewEvent, reviewEvents,
  simpleScheduler,
} from "./mastery.ts";
import { linearAlgebra } from "./test-fixture.ts";

const DAY = 86_400_000;
const T0 = 1_700_000_000_000;

describe("simple scheduler (placeholder)", () => {
  const s = simpleScheduler();
  test("no history: due now, no strength", () => {
    expect(s.state({ history: [], now: T0 })).toEqual({ due: T0, strength: 0, stability: 0, reviews: 0 });
  });
  test("good reviews grow the interval; strength is the target at the due time", () => {
    const h: ReviewEvent[] = [{ at: T0, grade: 3, credit: 1 }];
    const one = s.state({ history: h, now: T0 + DAY });
    expect(one.stability).toBe(1);
    expect(one.due).toBe(T0 + DAY);
    expect(one.strength).toBeCloseTo(0.9, 10);
    const two = s.state({ history: [...h, { at: T0 + DAY, grade: 3, credit: 1 }], now: T0 + DAY });
    expect(two.stability).toBe(2.5);
    expect(two.strength).toBe(1);
  });
  test("a lapse shrinks stability; partial credit moves it less", () => {
    const base: ReviewEvent[] = [{ at: T0, grade: 3, credit: 1 }, { at: T0 + DAY, grade: 3, credit: 1 }];
    const lapse = s.state({ history: [...base, { at: T0 + 3 * DAY, grade: 1, credit: 1 }], now: T0 + 3 * DAY });
    expect(lapse.stability).toBeCloseTo(0.75, 10);
    const partial = s.state({ history: [...base, { at: T0 + 3 * DAY, grade: 3, credit: 0.5 }], now: T0 + 3 * DAY });
    expect(partial.stability).toBeCloseTo(2.5 * 1.75, 10);
  });
  test("history order does not matter", () => {
    const h: ReviewEvent[] = [{ at: T0 + DAY, grade: 4, credit: 1 }, { at: T0, grade: 3, credit: 1 }];
    expect(s.state({ history: h, now: T0 })).toEqual(s.state({ history: [...h].reverse(), now: T0 }));
  });
});

describe("FSRS seam", () => {
  test("replays the history through the adapter", () => {
    const calls: string[] = [];
    const fake: FsrsLike<{ reps: number; last: number }> = {
      name: "fake-fsrs",
      newCard: (at) => ({ reps: 0, last: at }),
      review: ({ card, grade, at, credit }) => {
        calls.push(`${grade}@${credit}`);
        return { reps: card.reps + 1, last: at };
      },
      due: (card) => card.last + card.reps * DAY,
      stability: (card) => card.reps,
      retrievability: (_card, _now) => 0.5,
    };
    const s = fsrsScheduler(fake);
    const st = s.state({ history: [{ at: T0 + DAY, grade: 4, credit: 1 }, { at: T0, grade: 3, credit: 0.5 }], now: T0 + DAY });
    expect(calls).toEqual(["3@0.5", "4@1"]);
    expect(st).toEqual({ due: T0 + 3 * DAY, strength: 0.5, stability: 2, reviews: 2 });
    expect(s.name).toBe("fake-fsrs");
  });
});

describe("credit along encompasses edges", () => {
  test("flows with edge weights, then the policy fraction, and stops at the floor", () => {
    const g = linearAlgebra();
    expect(creditFlow(g, { reviewed: "lin/linear-map", grade: 3 })).toEqual([
      { conceptId: "lin/span", credit: 0.6, path: ["lin/linear-map", "lin/span"] },
      { conceptId: "lin/vector", credit: 0.3, path: ["lin/linear-map", "lin/span", "lin/vector"] },
    ]);
    expect(creditFlow(g, { reviewed: "lin/linear-map", grade: 3, policy: { ...DEFAULT_CREDIT_POLICY, minCredit: 0.5 } })).toEqual([
      { conceptId: "lin/span", credit: 0.6, path: ["lin/linear-map", "lin/span"] },
    ]);
    expect(creditFlow(g, { reviewed: "lin/linear-map", grade: 3, policy: { ...DEFAULT_CREDIT_POLICY, maxDepth: 1 } })).toHaveLength(1);
  });
  test("a failed review gives no credit by default", () => {
    for (const grade of [1, 2] as Grade[]) expect(creditFlow(linearAlgebra(), { reviewed: "lin/linear-map", grade })).toEqual([]);
  });
  test("one review makes a direct event and partial ones", () => {
    expect(reviewEvents(linearAlgebra(), { reviewed: "lin/span", grade: 4, at: T0 })).toEqual([
      { conceptId: "lin/span", event: { at: T0, grade: 4, credit: 1 } },
      { conceptId: "lin/vector", event: { at: T0, grade: 4, credit: 0.5 } },
    ]);
  });
  test("mastery feeds the frontier", () => {
    const histories = new Map<string, ReviewEvent[]>([
      ["lin/vector", [{ at: T0, grade: 3, credit: 1 }]],
      ["lin/span", [{ at: T0 - 30 * DAY, grade: 3, credit: 1 }]],
    ]);
    const mastered = masteredSet({ histories, scheduler: simpleScheduler(), now: T0 + DAY / 2 });
    expect([...mastered]).toEqual(["lin/vector"]);
    expect(frontier(linearAlgebra(), mastered)).toEqual(["lin/span", "lin/linear-map"]);
  });
});
