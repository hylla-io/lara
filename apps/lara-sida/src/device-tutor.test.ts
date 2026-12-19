import { expect, test } from "bun:test";
import { newTutorState } from "lara-larare/core";
import { fitState, unavailableLines, whereOf } from "./device-tutor.ts";

test("what the tutor is told it cannot see, with the place's name when the page knows it", () => {
  const free = unavailableLines(null);
  expect(free.join(" ")).toContain("the course map");
  expect(free.join(" ")).toContain("notes about him");
  expect(unavailableLines({ kind: "concept", id: "c/slope", title: "Slope" }).at(-1)).toBe('He asked at the concept "Slope" (id c/slope) of his course; its text is on the Mac and not here.');
  expect(unavailableLines({ kind: "problem", id: "p1", title: null }).at(-1)).toBe("He asked at the problem id p1 of his course; its text is on the Mac and not here.");
});

test("the place as the tutor's where", () => {
  expect(whereOf(null)).toBeUndefined();
  expect(whereOf({ kind: "problem", id: "p1" })).toEqual({ kind: "problem", problemId: "p1" });
  expect(whereOf({ kind: "unit", id: "u1", title: "Limits" })).toEqual({ kind: "unit", unitId: "u1", title: "Limits", conceptIds: [] });
});

test("the kept conversation is cut from its oldest turns to fit kv", () => {
  const s = newTutorState("me");
  const turn = (i: number) => ({ at: i, question: "q" + i + " " + "x".repeat(2000), blocks: [{ kind: "text" as const, text: "a" }], problemId: null, hintLevel: 0 as const, gaveAnswer: false, askedForSolution: false });
  const big = { ...s, turns: Array.from({ length: 40 }, (_, i) => turn(i)) };
  const fitted = fitState(big, 20_000);
  expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(20_000);
  expect(fitted.turns.at(-1)!.at).toBe(39);
  expect(fitted.turns[0]!.at).toBeGreaterThan(0);
});
