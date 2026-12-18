/**
 * A small karta graph for the study tests: a, then b and c after a, then d after b; c
 * encompasses a, so a good review of c gives a partial credit to a.
 */
import { type Concept, emptyGraph, type Graph } from "karta";

const concept = (id: string): Concept => ({
  id,
  title: "Concept " + id,
  kind: "definition",
  one_line: "What " + id + " is.",
  short: "More about " + id + ".",
  deep: [{ kind: "text", text: "Detail." }],
  spans: [{ source: "book", chapter: "1" }],
  evidence: "source",
});

const by = [{ by: "agent" as const, id: "test" }];

export function smallGraph(): Graph {
  const g = emptyGraph();
  g.sources = [{ id: "book", title: "Book", authors: ["A. Author"], licence: "owned-private", redistributable: false }];
  g.concepts = ["a", "b", "c", "d"].map(concept);
  g.edges = [
    { from: "a", to: "b", kind: "prereq", assertedBy: by },
    { from: "a", to: "c", kind: "prereq", assertedBy: by },
    { from: "b", to: "d", kind: "prereq", assertedBy: by },
    { from: "c", to: "a", kind: "encompasses", weight: 0.5, assertedBy: by },
  ];
  return g;
}

/** The small graph with three problems on concept a: a number, an expression and a proof. */
export function graphWithProblems(): Graph {
  const g = smallGraph();
  const base = { concepts: ["a"], difficulty: 1, statement: [{ kind: "text" as const, text: "Find it." }] };
  g.problems = [
    {
      ...base,
      id: "p-num",
      answer: { kind: "number", value: 42, check: { method: "tolerance", absolute: 0.5 } },
      hints: [[{ kind: "text", text: "HINT-ZERO" }], [{ kind: "text", text: "HINT-ONE" }]],
      solution: [{ kind: "text", text: "SOLUTION-NUM" }],
    },
    {
      ...base,
      id: "p-expr",
      answer: { kind: "expr", value: "SECRET-EXPR", check: { method: "symbolic-equal" } },
      hints: [],
      solution: [{ kind: "math", latex: "SOLUTION-EXPR" }],
    },
    {
      ...base,
      id: "p-choice",
      answer: { kind: "choice", value: ["o2"], options: [{ id: "o1", blocks: [{ kind: "text", text: "one" }] }, { id: "o2", blocks: [{ kind: "text", text: "two" }] }], check: { method: "exact-set" } },
      hints: [],
      solution: [],
    },
    {
      ...base,
      id: "p-proof",
      answer: { kind: "proof", value: [{ kind: "text", text: "SECRET-PROOF" }], check: { method: "person" } },
      hints: [],
      solution: [],
    },
  ];
  return g;
}

/** A graph whose prerequisites form a cycle, which karta's checker refuses. */
export function cyclicGraph(): Graph {
  const g = smallGraph();
  g.edges = [...g.edges, { from: "d", to: "a", kind: "prereq", assertedBy: by }];
  return g;
}
