import { describe, expect, test } from "bun:test";
import { calculus } from "./calculus-fixture.ts";
import { concept, edge, source } from "./test-fixture.ts";
import { trackPlacement } from "./track-placement.ts";
import { emptyGraph, type Graph } from "./types.ts";

/** A line of eight concepts c0 -> c1 -> ... -> c7, each with one problem p0 ... p7. */
function line(n = 8): Graph {
  const g = emptyGraph();
  g.sources = [source("b")];
  g.concepts = Array.from({ length: n }, (_, i) => concept(`c${i}`, "b"));
  g.edges = Array.from({ length: n - 1 }, (_, i) => edge(`c${i}`, "prereq", `c${i + 1}`));
  g.problems = g.concepts.map((c, i) => ({
    id: `p${i}`, statement: [{ kind: "text", text: "Q." }], concepts: [c.id], difficulty: 2,
    answer: { kind: "free", value: "A.", check: { method: "person" } }, hints: [], solution: [],
  }));
  return g;
}

const place = (g: Graph, input: Parameters<typeof trackPlacement>[1]) => {
  const r = trackPlacement(g, input);
  if (!r.ok) throw new Error(r.faults[0]!.message);
  return r.value;
};

/** Runs the check against a learner who knows the first `knows` concepts. */
function simulate(g: Graph, knows: number) {
  const answers: { problem: string; correct: boolean }[] = [];
  for (;;) {
    const p = place(g, { goal: ["c7"], answers });
    if (p.done) return { p, asked: answers.length };
    answers.push({ problem: p.nextProbe!.problem, correct: Number(p.nextProbe!.conceptId.slice(1)) < knows });
  }
}

describe("trackPlacement", () => {
  test("the first probe is the middle of the line", () => {
    expect(place(line(), { goal: ["c7"], answers: [] }).nextProbe).toEqual({ problem: "p4", conceptId: "c4" });
  });

  test("finds every start of an 8-line in at most 4 questions", () => {
    for (let knows = 0; knows <= 8; knows++) {
      const { p, asked } = simulate(line(), knows);
      expect(asked).toBeLessThanOrEqual(4);
      expect(p.start).toBe(knows === 8 ? null : `c${knows}`);
      expect(p.known.length).toBe(knows);
    }
  });

  test("stops at maxQuestions with the best start so far", () => {
    const p = place(line(), { goal: ["c7"], answers: [{ problem: "p4", correct: true }], maxQuestions: 1 });
    expect(p.done).toBe(true);
    expect(p.start).toBe("c5");
  });

  test("a concept with no problem is skipped for the nearest one that has one", () => {
    const g = line();
    g.problems = g.problems.filter((p) => p.id !== "p4");
    expect(place(g, { goal: ["c7"], answers: [] }).nextProbe).toEqual({ problem: "p3", conceptId: "c3" });
  });

  test("picks the problem nearest the target difficulty, on the calculus graph", () => {
    const p = place(calculus(), { goal: ["calc/chain-rule"], answers: [] });
    expect(p.order).toEqual(["calc/function", "calc/limit", "calc/derivative", "calc/chain-rule"]);
    expect(p.nextProbe).toEqual({ problem: "calc/p-deriv", conceptId: "calc/derivative" });
  });

  test("an answer outside the track is refused", () => {
    expect(trackPlacement(line(), { goal: ["c2"], answers: [{ problem: "p6", correct: true }] }).ok).toBe(false);
  });
});
