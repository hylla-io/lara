import { expect, test } from "bun:test";
import { notReachedText, parsePlan, planBody, planDayTitle, planItemText, planRequest } from "./plan-data.ts";

test("the plan request, or what to fix first", () => {
  expect(planRequest({ goal: [], minutes: "30", days: "7" })).toEqual({ problem: "Pick at least one concept to reach." });
  expect(planRequest({ goal: ["a"], minutes: "0", days: "7" })).toHaveProperty("problem");
  expect(planRequest({ goal: ["a"], minutes: "30", days: "1.5" })).toHaveProperty("problem");
  expect(planRequest({ goal: ["a"], minutes: "30", days: "400" })).toHaveProperty("problem");
  const r = planRequest({ goal: ["a", "b"], minutes: "45", days: "7" });
  expect(r).toEqual({ goal: ["a", "b"], minutesPerDay: 45, days: 7 });
  if ("goal" in r) expect(JSON.parse(planBody(r))).toEqual({ goal: ["a", "b"], minutesPerDay: 45, days: 7 });
});

test("karta's plan read back as days of sessions in words", () => {
  const plan = parsePlan({
    plan: {
      days: [
        { day: 0, at: 0, minutes: 36, problemCount: 3, items: [{ kind: "new", conceptId: "lim", problems: ["p1", "p2"], minutes: 24 }, { kind: "review", conceptId: "sets", problems: [], minutes: 2 }, { kind: "other", conceptId: "x" }] },
        { day: "two" },
      ],
      notReached: ["deriv", 3],
    },
  })!;
  expect(plan.days.length).toBe(1);
  expect(plan.days[0]!.items.length).toBe(2);
  const title = (id: string): string => ({ lim: "Limits", sets: "Sets", deriv: "Derivative" })[id] ?? id;
  expect(planDayTitle(plan.days[0]!)).toBe("Day 1: 36 minutes");
  expect(planItemText(plan.days[0]!.items[0]!, title)).toBe("Learn Limits, 2 problems, 24 minutes");
  expect(planItemText(plan.days[0]!.items[1]!, title)).toBe("Review Sets, 2 minutes");
  expect(notReachedText(plan, title)).toBe("Not reached in these days: Derivative. Add days or minutes to reach them.");
  expect(parsePlan({ error: "bad-plan" })).toBeUndefined();
});
