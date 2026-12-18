// Small hand-made graphs shared by the tests. Not part of the public surface.
import { type Concept, type Edge, type EdgeKind, emptyGraph, type Graph, type Source } from "./types.ts";

export function source(id: string, over: Partial<Source> = {}): Source {
  return { id, title: `Book ${id}`, authors: ["A. Author"], licence: "owned-private", redistributable: false, ...over };
}

export function concept(id: string, src: string, over: Partial<Concept> = {}): Concept {
  return {
    id, title: id.split("/").pop() ?? id, kind: "definition", one_line: `What ${id} is.`, short: "More about it.",
    deep: [{ kind: "text", text: "Detail." }], spans: [{ source: src, chapter: "1", pages: { from: 1, to: 2 } }],
    evidence: "source", ...over,
  };
}

export function edge(from: string, kind: EdgeKind, to: string, over: Partial<Edge> = {}): Edge {
  return { from, to, kind, assertedBy: [{ by: "agent", id: "extractor" }], ...over };
}

/** One book "lin": vectors -> span -> basis -> dimension, plus a linear map that encompasses span. */
export function linearAlgebra(): Graph {
  const g = emptyGraph();
  g.sources = [source("lin")];
  g.concepts = ["vector", "span", "basis", "dimension", "linear-map"].map((t) => concept(`lin/${t}`, "lin", { title: t.replace("-", " ") }));
  g.edges = [
    edge("lin/vector", "prereq", "lin/span"),
    edge("lin/span", "prereq", "lin/basis"),
    edge("lin/basis", "prereq", "lin/dimension"),
    edge("lin/vector", "prereq", "lin/linear-map"),
    edge("lin/linear-map", "encompasses", "lin/span", { weight: 0.6 }),
    edge("lin/span", "encompasses", "lin/vector"),
  ];
  g.problems = [
    {
      id: "lin/p1", statement: [{ kind: "math", latex: "\\dim \\mathbb{R}^3" }], concepts: ["lin/dimension"], difficulty: 1,
      answer: { kind: "number", value: 3, check: { method: "tolerance", absolute: 0 } },
      hints: [[{ kind: "text", text: "Count a basis." }]], solution: [{ kind: "text", text: "Three." }],
      span: { source: "lin", chapter: "2" },
    },
  ];
  g.scenes = [{ id: "scene/span-plane", title: "Span as a plane" }];
  g.lessons = [
    { id: "lin/lesson-1", title: "Span and basis", one_line: "From span to basis.", steps: [
      { kind: "concept", concept: "lin/span" }, { kind: "scene", scene: "scene/span-plane" },
      { kind: "concept", concept: "lin/basis" }, { kind: "problem", problem: "lin/p1" },
    ] },
  ];
  g.tours = [{ id: "lin/tour", title: "First walk", one_line: "The core path.", steps: ["lin/vector", "lin/span"] }];
  return g;
}
