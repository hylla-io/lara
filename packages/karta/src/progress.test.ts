import { describe, expect, test } from "bun:test";
import { calculus } from "./calculus-fixture.ts";
import { fsrs45Scheduler } from "./fsrs.ts";
import type { ReviewEvent } from "./mastery.ts";
import { gradeOf, recordAttempt, standings } from "./progress.ts";

const T0 = Date.UTC(2026, 0, 1);

const record = (attempt: Parameters<typeof recordAttempt>[2], histories = new Map<string, ReviewEvent[]>()) => {
  const r = recordAttempt(calculus(), histories, attempt);
  if (!r.ok) throw new Error(r.faults[0]!.message);
  return r.value;
};

describe("gradeOf", () => {
  const cases: [string, Parameters<typeof gradeOf>[0], number, number][] = [
    ["wrong is again", { problem: "x", correct: false, at: 0 }, 2, 1],
    ["right after the solution is again", { problem: "x", correct: true, at: 0, sawSolution: true }, 2, 1],
    ["right after a hint is hard", { problem: "x", correct: true, at: 0, hintsUsed: 1 }, 2, 2],
    ["right unaided is good", { problem: "x", correct: true, at: 0 }, 2, 3],
    ["right unaided and slow is good", { problem: "x", correct: true, at: 0, seconds: 200 }, 2, 3],
    ["right unaided and quick is easy", { problem: "x", correct: true, at: 0, seconds: 100 }, 2, 4],
  ];
  for (const [name, attempt, difficulty, grade] of cases) test(name, () => expect(gradeOf(attempt, difficulty)).toBe(grade as never));
});

describe("recordAttempt", () => {
  test("a right answer reviews the problem's concept and flows credit to what it encompasses", () => {
    const r = record({ problem: "calc/p-chain", correct: true, at: T0 });
    expect(r.grade).toBe(3);
    expect(r.events.map((e) => [e.conceptId, e.event.credit])).toEqual([["calc/chain-rule", 1], ["calc/derivative", 0.8]]);
  });

  test("a wrong answer shares one again among the problem's concepts and nothing flows", () => {
    const r = record({ problem: "calc/p-ftc", correct: false, at: T0 });
    expect(r.events).toEqual([
      { conceptId: "calc/ftc", event: { at: T0, grade: 1, credit: 0.5 } },
      { conceptId: "calc/integral", event: { at: T0, grade: 1, credit: 0.5 } },
    ]);
  });

  test("a concept reached directly and by flow keeps the direct credit", () => {
    const r = record({ problem: "calc/p-ftc", correct: true, at: T0 });
    expect(r.events.find((e) => e.conceptId === "calc/integral")!.event.credit).toBe(1);
  });

  test("the input histories are not changed", () => {
    const before = new Map<string, ReviewEvent[]>([["calc/chain-rule", [{ at: T0 - 1, grade: 3, credit: 1 }]]]);
    const r = record({ problem: "calc/p-chain", correct: true, at: T0 }, before);
    expect(before.get("calc/chain-rule")!.length).toBe(1);
    expect(r.histories.get("calc/chain-rule")!.length).toBe(2);
  });

  test("an unknown problem is refused", () => {
    const r = recordAttempt(calculus(), new Map(), { problem: "nope", correct: true, at: T0 });
    expect(r.ok).toBe(false);
  });
});

describe("standings", () => {
  test("gives each reviewed concept its strength now", () => {
    const r = record({ problem: "calc/p-chain", correct: true, at: T0 });
    const s = standings({ histories: r.histories, scheduler: fsrs45Scheduler(), now: T0 });
    expect(Object.keys(s).sort()).toEqual(["calc/chain-rule", "calc/derivative"]);
    expect(s["calc/chain-rule"]!.strength).toBe(1);
  });
});
