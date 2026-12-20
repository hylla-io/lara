/**
 * The course the tutorials show: lara-server's small built course (its tracks, units and games), with a real first
 * lesson in place of the test fixture's placeholder words. Limits: the gist, a short and a deep part that say what a
 * limit is, a problem whose hints fit it, and a proof to practise. For the tutorials only.
 */
import type { Graph } from "../packages/karta/src/index.ts";
import { builtCourse, courseGraph } from "../apps/lara-server/src/course-fixture.ts";

type Concept = Graph["concepts"][number];
type Problem = Graph["problems"][number];

const SOURCE = { id: "calc", title: "Calculus, first steps", authors: ["Lära"], licence: "public-domain", redistributable: true } as Graph["sources"][number];

/** What each idea says, from its gist to its deep part. */
const IDEAS: Readonly<Record<string, Pick<Concept, "one_line" | "short" | "deep">>> = {
  "c/function": {
    one_line: "A rule that gives one output for each input.",
    short: "We write f(x) for the output at x. With f(x) = 2x, the input 3 gives 6.",
    deep: [
      { kind: "text", text: "A function pairs each input with exactly one output. Two inputs may share an output; one input never has two." },
      { kind: "math", latex: "f(x) = 2x, \\quad f(3) = 6" },
    ],
  },
  "c/limit": {
    one_line: "The value a function comes close to as its input comes close to a point.",
    short: "As x comes close to 3, 2x comes close to 6. We write it as the limit of 2x as x goes to 3, and it is 6.",
    deep: [
      { kind: "text", text: "Try inputs near 3: at 2.9, 2.99 and 2.999, the outputs are 5.8, 5.98 and 5.998. They head for 6." },
      { kind: "math", latex: "\\lim_{x \\to 3} 2x = 6" },
      { kind: "text", text: "Near is made exact: to keep 2x within any gap ε of 6, keep x within ε/2 of 3." },
      { kind: "math", latex: "|2x - 6| = 2\\,|x - 3| < \\varepsilon \\quad \\text{when} \\quad |x - 3| < \\varepsilon / 2" },
    ],
  },
  "c/derivative": {
    one_line: "How fast a function changes at a point.",
    short: "The derivative of x squared is 2x: at x = 3 the curve climbs 6 for each step to the right.",
    deep: [
      { kind: "text", text: "It is the limit of the slope between two points as they come together." },
      { kind: "math", latex: "f'(x) = \\lim_{h \\to 0} \\frac{f(x + h) - f(x)}{h}" },
    ],
  },
};

const PROOF: Problem = {
  id: "p/proof-1",
  statement: [{ kind: "text", text: "Show that the square of every real number is at least zero." }],
  concepts: ["c/function"],
  difficulty: 2,
  answer: { kind: "proof", value: [{ kind: "text", text: "If x ≥ 0, then x · x ≥ 0. If x < 0, then x · x is a product of two negatives, so it is positive." }], check: { method: "person" } },
  hints: [[{ kind: "text", text: "Take two cases: x ≥ 0, and x < 0." }]],
  solution: [],
} as Problem;

/** The course folder's files, by name. */
export function tutorialCourse(): Map<string, string> {
  const files = builtCourse().files;
  const graph = courseGraph();
  graph.sources = [SOURCE];
  graph.concepts = graph.concepts.map((c) => ({ ...c, ...(IDEAS[c.id] ?? {}) }));
  graph.problems = graph.problems.map((p) =>
    p.id === "p/limit-1"
      ? ({ ...p, hints: [[{ kind: "text", text: "Try x = 2.9, then x = 2.99." }], [{ kind: "text", text: "2x comes close to 2 · 3." }]], solution: [{ kind: "text", text: "As x comes close to 3, 2x comes close to 2 · 3 = 6." }] } as Problem)
      : p,
  );
  graph.problems = [...graph.problems, PROOF];
  files.set("course-graph.json", JSON.stringify(graph, null, 2) + "\n");
  return files;
}
