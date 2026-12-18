// A small made-up graph for the tutor's tests. Not part of the public surface.
import { type Concept, emptyGraph, type Graph, type Problem } from "karta";

function concept(id: string, title: string, one_line: string, chapter: string): Concept {
  return {
    id, title, kind: "definition", one_line, short: `A short note on ${title}.`, deep: [],
    spans: [{ source: "trig", chapter, section: `${chapter}.1`, pages: { from: 10, to: 12 } }], evidence: "source",
  };
}

/** Angles -> unit circle -> sine and cosine -> Pythagorean identity; one problem with three hints. */
export function trigGraph(): Graph {
  const g = emptyGraph();
  g.sources = [{ id: "trig", title: "A Made-up Trigonometry", authors: ["N. Body"], licence: "owned-private", redistributable: false }];
  g.concepts = [
    concept("trig/angle", "angle", "How far one ray turns from another.", "1"),
    concept("trig/unit-circle", "unit circle", "The circle of radius one about the origin.", "2"),
    concept("trig/sine-cosine", "sine and cosine", "The coordinates of a point on the unit circle.", "3"),
    concept("trig/pythagorean-identity", "Pythagorean identity", "Sine squared plus cosine squared is one.", "4"),
  ];
  const by = [{ by: "agent" as const, id: "test" }];
  g.edges = [
    { from: "trig/angle", to: "trig/unit-circle", kind: "prereq", assertedBy: by },
    { from: "trig/unit-circle", to: "trig/sine-cosine", kind: "prereq", assertedBy: by },
    { from: "trig/sine-cosine", to: "trig/pythagorean-identity", kind: "prereq", assertedBy: by },
  ];
  const p: Problem = {
    id: "trig/p-cos", statement: [{ kind: "text", text: "Given sin t = 3/5 with t in the first quadrant, find cos t." }],
    concepts: ["trig/pythagorean-identity"], difficulty: 2,
    answer: { kind: "number", value: 0.8, check: { method: "tolerance", absolute: 1e-9 } },
    hints: [
      [{ kind: "text", text: "Which identity joins sine and cosine?" }],
      [{ kind: "math", latex: "\\cos^2 t = 1 - \\sin^2 t" }],
      [{ kind: "text", text: "Put in 3/5, then take the positive root." }],
    ],
    solution: [{ kind: "text", text: "cos t = 4/5." }],
    span: { source: "trig", chapter: "4" },
  };
  g.problems = [p];
  return g;
}
