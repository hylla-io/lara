// A small calculus graph shared by the explain, placement and plan tests. Not part of the public surface.
import { concept, edge, source } from "./test-fixture.ts";
import { emptyGraph, type Graph, type Problem } from "./types.ts";

function problem(id: string, concepts: string[], difficulty: number): Problem {
  return {
    id, statement: [{ kind: "text", text: `Problem ${id}.` }], concepts, difficulty,
    answer: { kind: "free", value: "See the solution.", check: { method: "person" } }, hints: [], solution: [],
    span: { source: "calc", chapter: "1" },
  };
}

/**
 * Book "calc": function -> limit -> continuity, limit -> derivative -> chain rule,
 * limit -> integral, derivative and integral -> ftc. The chain rule encompasses the
 * derivative (0.8); ftc encompasses the integral (no weight).
 */
export function calculus(): Graph {
  const g = emptyGraph();
  g.sources = [source("calc")];
  const names = ["function", "limit", "continuity", "derivative", "chain-rule", "integral", "ftc"];
  g.concepts = names.map((t) => concept(`calc/${t}`, "calc", { title: t.replace("-", " ") }));
  g.edges = [
    edge("calc/function", "prereq", "calc/limit"),
    edge("calc/limit", "prereq", "calc/continuity"),
    edge("calc/limit", "prereq", "calc/derivative"),
    edge("calc/derivative", "prereq", "calc/chain-rule"),
    edge("calc/limit", "prereq", "calc/integral"),
    edge("calc/derivative", "prereq", "calc/ftc"),
    edge("calc/integral", "prereq", "calc/ftc"),
    edge("calc/chain-rule", "encompasses", "calc/derivative", { weight: 0.8 }),
    edge("calc/ftc", "encompasses", "calc/integral"),
  ];
  g.problems = [
    problem("calc/p-limit", ["calc/limit"], 1),
    problem("calc/p-deriv-hard", ["calc/derivative"], 4),
    problem("calc/p-deriv", ["calc/derivative"], 2),
    problem("calc/p-chain", ["calc/chain-rule"], 3),
    problem("calc/p-integral", ["calc/integral"], 2),
    problem("calc/p-ftc", ["calc/ftc", "calc/integral"], 4),
  ];
  return g;
}

/** A second book that names the derivative differently. */
export function secondCalculus(): Graph {
  const g = emptyGraph();
  g.sources = [source("an", { licence: "cc-by", redistributable: true })];
  g.concepts = [concept("an/differential-quotient", "an", { title: "differential quotient" })];
  return g;
}
