// End to end with the fake model: two fixture books that share three concepts under other names.
import { describe, expect, test } from "bun:test";
import { checkGraph, type ConceptVector, type Graph } from "karta";
import { fakeModel, type Request } from "uttag";
import type { WindowAnswer } from "./answer.ts";
import { joinBooks } from "./cross.ts";
import { runBook } from "./job.ts";
import { answerStep, calcBook, goodAnswers } from "./sample.test-support.ts";
import { memoryStore } from "./state.ts";
import type { Book } from "./types.ts";

const motionText = await Bun.file(new URL("../fixtures/change-and-motion.md", import.meta.url)).text();

/** Not redistributable, so every answer below also passes the copied-run check. */
const motionBook: Book = {
  source: { id: "motion", title: "Change and Motion", authors: ["Test Fixture"], licence: "owned-private", redistributable: false },
  text: motionText,
};

const motionAnswers: WindowAnswer[] = [
  {
    concepts: [{ title: "Limiting value", kind: "definition", one_line: "The number g(t) settles near as t nears c.", short: "Only the approach matters, not g at c." }],
    links: [],
    problems: [],
  },
  {
    concepts: [{ title: "Unbroken function", kind: "definition", one_line: "g has a value at c equal to its limiting value there.", short: "Drawn with no gap or jump." }],
    links: [{ from: "Limiting value", kind: "prereq", to: "Unbroken function", sentence: "Being unbroken is defined through the limiting value." }],
    problems: [],
  },
  {
    concepts: [
      { title: "Instantaneous rate", kind: "definition", one_line: "The limiting value of average rates as the step goes to 0.", short: "Average speeds over shrinking stretches." },
      { title: "Velocity", kind: "example", one_line: "The instantaneous rate of distance.", short: "A falling stone at t = 2 moves 20 m/s." },
    ],
    links: [
      { from: "Limiting value", kind: "prereq", to: "Instantaneous rate", sentence: "The rate is a limiting value of averages." },
      { from: "Velocity", kind: "example-of", to: "Instantaneous rate", sentence: "Velocity is one such rate." },
    ],
    problems: [{ statement: "A stone falls 5t^2 metres; find its speed at t = 2.", concepts: ["Velocity"], difficulty: 2, answer: "20 m/s", answer_where: "right after the exercise" }],
  },
];

const SAME = [["calc/limit", "motion/limiting-value"], ["calc/derivative", "motion/instantaneous-rate"], ["calc/continuity", "motion/unbroken-function"]];

/** Hand-made embeddings: each shared pair on one axis, every other concept on its own. */
function vectors(graph: Graph): ConceptVector[] {
  const axis = new Map<string, number>();
  SAME.forEach(([a, b], i) => {
    axis.set(a!, i);
    axis.set(b!, i);
  });
  let next = SAME.length;
  for (const c of graph.concepts) if (!axis.has(c.id)) axis.set(c.id, next++);
  return graph.concepts.map((c) => ({ conceptId: c.id, model: "fake-embed", vector: Array.from({ length: next }, (_, i) => (i === axis.get(c.id) ? 1 : 0)) }));
}

/** Says yes only when both concepts named in the prompt are one of the shared pairs. */
function judge(request: Request) {
  const part = request.messages[0]!.parts[0]!;
  const prompt = part.type === "text" ? part.text : "";
  const titles = [...prompt.matchAll(/^Concept [AB]: (.+) \(/gmu)].map((m) => m[1]!);
  const pairs = [["Limit", "Limiting value"], ["Derivative", "Instantaneous rate"], ["Continuity", "Unbroken function"]];
  const yes = pairs.some(([a, b]) => titles.includes(a!) && titles.includes(b!));
  const verdict = yes ? "yes" : "no";
  return { text: JSON.stringify({ verdict }), json: { verdict }, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
}

describe("two books end to end", () => {
  test("both are read, the three shared concepts are proposed and joined, and the joined graph keeps both books' spans", async () => {
    const calc = await runBook({ book: calcBook(), model: fakeModel(goodAnswers.map(answerStep)), stateDir: "calc", store: memoryStore() });
    const motion = await runBook({ book: motionBook, model: fakeModel(motionAnswers.map(answerStep)), stateDir: "motion", store: memoryStore() });
    expect(motion.refused).toEqual([]);
    expect(motion.graph.concepts.map((c) => c.id)).toEqual(["motion/limiting-value", "motion/unbroken-function", "motion/instantaneous-rate", "motion/velocity"]);

    const both: Graph = { ...calc.graph, concepts: [...calc.graph.concepts, ...motion.graph.concepts] };
    const judgeModel = fakeModel(Array.from({ length: 50 }, () => judge));
    const { graph, decisions } = await joinBooks({ books: [calc.graph, motion.graph], model: judgeModel, propose: { vectors: vectors(both) } });

    expect(decisions.filter((d) => d.outcome === "joined").map((d) => [d.a, d.b]).sort()).toEqual([...SAME].sort());
    expect(decisions.filter((d) => d.outcome !== "joined" && d.outcome !== "apart")).toEqual([]);
    expect(checkGraph(graph)).toEqual([]);
    expect(graph.sources.map((s) => s.id)).toEqual(["calc", "motion"]);

    const spansOf = (g: Graph): string[] => g.concepts.flatMap((c) => c.spans.map((s) => JSON.stringify(s))).sort();
    const kept = new Set(spansOf(graph));
    for (const s of [...spansOf(calc.graph), ...spansOf(motion.graph)]) expect(kept.has(s)).toBe(true);
    for (const [a] of SAME) {
      const joined = graph.concepts.find((c) => c.id === a)!;
      expect(new Set(joined.spans.map((s) => s.source))).toEqual(new Set(["calc", "motion"]));
    }
    expect(graph.problems).toHaveLength(4);
  });
});
