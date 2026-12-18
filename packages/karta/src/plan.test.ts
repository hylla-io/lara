import { describe, expect, test } from "bun:test";
import { calculus } from "./calculus-fixture.ts";
import { type ReviewEvent, simpleScheduler } from "./mastery.ts";
import { plan, type PlanInput } from "./plan.ts";

const DAY = 86_400_000;
const START = 1_000 * DAY;
const base: PlanInput = { goal: ["calc/ftc"], mastered: ["calc/function"], minutesPerDay: 60, days: 3, start: START };
const run = (input: PlanInput) => {
  const r = plan(calculus(), input);
  if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
  return r.value;
};
const show = (p: ReturnType<typeof run>) => p.days.map((d) => d.items.map((i) => `${i.kind}:${i.conceptId.slice(5)}`));

describe("plan", () => {
  test("new concepts come in study order toward the goal, within each day's minutes", () => {
    const p = run(base);
    expect(show(p)).toEqual([["new:limit", "new:derivative"], ["new:integral", "new:ftc"], []]);
    expect(p.days.map((d) => [d.minutes, d.problemCount])).toEqual([[42, 3], [42, 3], [0, 0]]);
    expect(p.days[0]!.items[1]!.problems).toEqual(["calc/p-deriv", "calc/p-deriv-hard"]);
    expect(p.days[1]!.at).toBe(START + DAY);
    expect(p.notReached).toEqual([]);
  });

  test("reviews due from the scheduler are interleaved, and come first in the budget", () => {
    const p = run({ ...base, reviews: { scheduler: simpleScheduler(), histories: new Map() } });
    expect(show(p)).toEqual([
      ["new:limit", "new:derivative"],
      ["review:limit", "new:integral", "review:derivative", "new:ftc"],
      ["review:integral", "review:ftc"],
    ]);
    expect(p.days[1]!.problemCount).toBe(5);
  });

  test("a review of a mastered concept falls due from its history", () => {
    const histories = new Map<string, readonly ReviewEvent[]>([["calc/function", [{ at: START - 2 * DAY, grade: 3, credit: 1 }]]]);
    const p = run({ ...base, days: 1, reviews: { scheduler: simpleScheduler(), histories } });
    expect(show(p)[0]).toEqual(["review:function", "new:limit", "new:derivative"]);
    expect(p.days[0]!.items[0]!.problems).toEqual([]);
    expect(histories.get("calc/function")).toHaveLength(1);
  });

  test("what does not fit is named", () => {
    expect(run({ ...base, days: 1 }).notReached).toEqual(["calc/integral", "calc/ftc"]);
  });

  test("the same input gives the same plan", () => {
    const input = { ...base, reviews: { scheduler: simpleScheduler(), histories: new Map() } };
    expect(run(input)).toEqual(run(input));
  });

  test("refuses an unknown goal, no days, and a day too short for one item", () => {
    const codes = (input: PlanInput) => {
      const r = plan(calculus(), input);
      return r.ok ? [] : r.faults.map((f) => `${f.code}:${f.id}`);
    };
    expect(codes({ ...base, goal: ["calc/nope"] })).toEqual(["dangling-id:calc/nope"]);
    expect(codes({ ...base, days: 0 })).toEqual(["bad-plan:days"]);
    expect(codes({ ...base, minutesPerDay: 20 })).toEqual(["bad-plan:minutesPerDay"]);
  });
});
