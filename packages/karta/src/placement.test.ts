import { describe, expect, test } from "bun:test";
import { calculus } from "./calculus-fixture.ts";
import { checkGraph } from "./check.ts";
import { placement } from "./placement.ts";

const place = (answers: { problem: string; correct: boolean }[], g = calculus()) => {
  const r = placement(g, answers);
  if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
  return r.value;
};
const estimate = (p: ReturnType<typeof place>, id: string): number => p.estimates.find((e) => e.conceptId === id)!.mastered;

describe("placement", () => {
  test("the calculus fixture is a valid graph", () => expect(checkGraph(calculus())).toEqual([]));

  test("with no answers nothing is known", () => {
    const p = place([]);
    expect(p.estimates.every((e) => e.mastered === 0.5)).toBe(true);
    expect(p.mastered).toEqual([]);
  });

  test("a right answer on an advanced concept implies its prerequisites, less at each edge", () => {
    const p = place([{ problem: "calc/p-chain", correct: true }]);
    expect(p.mastered).toEqual(["calc/function", "calc/limit", "calc/derivative", "calc/chain-rule"]);
    expect(estimate(p, "calc/chain-rule")).toBeCloseTo(0.95, 6);
    // The best path wins: prereq 0.9 * 0.85 beats encompasses 0.9 * 0.8.
    expect(estimate(p, "calc/derivative")).toBeCloseTo(0.5 + (0.9 * 0.85) / 2, 6);
    expect(estimate(p, "calc/function")).toBeCloseTo(0.5 + (0.9 * 0.85 ** 3) / 2, 6);
    expect(estimate(p, "calc/integral")).toBe(0.5);
  });

  test("a wrong answer puts doubt upward, not downward", () => {
    const p = place([{ problem: "calc/p-limit", correct: false }]);
    expect(estimate(p, "calc/limit")).toBeCloseTo(0.1, 6);
    expect(estimate(p, "calc/derivative")).toBeCloseTo(0.5 - (0.8 * 0.85) / 2, 6);
    expect(estimate(p, "calc/ftc")).toBeCloseTo(0.5 - (0.8 * 0.85 ** 2) / 2, 6);
    expect(estimate(p, "calc/function")).toBe(0.5);
    expect(p.mastered).toEqual([]);
  });

  test("a wrong answer on a problem of two concepts shares its doubt between them", () => {
    const p = place([{ problem: "calc/p-ftc", correct: false }]);
    expect(estimate(p, "calc/ftc")).toBeCloseTo(0.3, 6);
    expect(estimate(p, "calc/integral")).toBeCloseTo(0.3, 6);
  });

  test("support and doubt meet: a right answer above and a wrong one below", () => {
    const p = place([{ problem: "calc/p-chain", correct: true }, { problem: "calc/p-limit", correct: false }]);
    expect(estimate(p, "calc/limit")).toBeCloseTo(0.5 + (0.9 * 0.85 ** 2 - 0.8) / 2, 6);
    expect(p.mastered).not.toContain("calc/limit");
  });

  test("the next probe is the most informative unanswered problem, the same whatever the problem order", () => {
    expect(place([]).nextProbe).toBe("calc/p-limit");
    const after = place([{ problem: "calc/p-chain", correct: true }]);
    expect(after.nextProbe).toBe("calc/p-ftc");
    const shuffled = calculus();
    shuffled.problems.reverse();
    expect(place([{ problem: "calc/p-chain", correct: true }], shuffled)).toEqual(after);
  });

  test("no probe is left once every problem is answered", () => {
    const all = calculus().problems.map((p) => ({ problem: p.id, correct: true }));
    expect(place(all).nextProbe).toBeNull();
  });

  test("refuses an answer to an unknown problem", () => {
    const r = placement(calculus(), [{ problem: "calc/nope", correct: true }]);
    expect(r.ok ? [] : r.faults.map((f) => f.code)).toEqual(["dangling-id"]);
  });
});
