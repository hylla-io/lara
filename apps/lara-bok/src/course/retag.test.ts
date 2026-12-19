// The second tagging pass and the topics: candidates, logged replay, merge, karta's checks, the topic groups. Fake models only.
import { describe, expect, test } from "bun:test";
import { checkGraph, type Concept, emptyGraph, type Graph, sourceMayShare, type Source } from "karta";
import type { Request } from "uttag";
import { memoryStore } from "../state.ts";
import { answering, json, numberedTitles } from "./course.test-support.ts";
import { topicGroups } from "./curriculum.ts";
import { ingestProblemSets, type ProblemSet } from "./problem-sets.ts";
import { DEFAULT_RETAG_BATCH, NONE_FIT_TWICE, retagLayout, retagProblemSets, untiedAfterFirstPass } from "./retag.ts";
import { routeConcepts, TOPIC_HELD_REASON } from "./routing.ts";
import { graphLogKey } from "./set-aside.ts";
import { isTopicNode, topicId, TOPICS, TOPICS_SOURCE, topicLayout, withTopics } from "./topics.ts";
import { LEARNER_TRACKS } from "./curriculum.ts";

const proof: Source = { id: "proof", title: "A Book of Proof", authors: ["Test"], licence: "public-domain", redistributable: true };
const concept = (slug: string, title: string, one_line: string): Concept => ({
  id: "proof/" + slug, title, kind: "definition", one_line, short: "", deep: [], spans: [{ source: "proof", chapter: "Chapter 1", section: "1.1" }], evidence: "source",
});
const BOOK: Concept[] = [
  concept("pigeonhole", "Pigeonhole Principle", "More objects than boxes puts two objects in one box."),
  concept("graph", "Graph", "Points (vertices) joined by lines (edges)."),
  concept("well-ordering", "Well-ordering principle", "Every non-empty set of natural numbers has a least element."),
  concept("function", "Function", "A rule giving each input exactly one output."),
  concept("eigenvalue", "Eigenvalue", "A scalar by which a matrix stretches one of its vectors."),
];
const bookGraph = (): Graph => ({ ...emptyGraph(), sources: [proof], concepts: BOOK.map((c) => ({ ...c })) });
const puzzles: ProblemSet = {
  source: { id: "old-puzzles", title: "Old Puzzles", authors: ["Test"], licence: "public-domain", redistributable: true }, collection: "Old Puzzles", kind: "puzzle", file: "../sets/old.md",
  items: [
    { number: "1", statement: "Place the numbers 1 to 9 in a square so that every row, column and diagonal adds to 15." },
    { number: "2", statement: "A farmer must ferry a wolf, a goat and a cabbage over a river in a boat that holds one of them." },
    { number: "3", statement: "Prove that every eigenvalue of this matrix is real." },
    { number: "4", statement: "How old is the captain if the ship is ninety feet long?" },
  ],
};

/** A first pass that ties only the eigenvalue problem; every other problem is left untied. */
function firstPass(asked: string[] = []) {
  return answering("fake-sonnet", (r: Request) => {
    const t = (r.messages[0]!.parts[0] as { text: string }).text;
    asked.push(t);
    const numbers = numberedTitles(t);
    const refs = [...t.matchAll(/^Problem (p\d+) \(([^)]+)\):\n<<<\n([^]*?)\n>>>/gmu)].map((m) => ({ ref: m[1]!, text: m[3]! }));
    return json({ problems: refs.map((x) => ({ ref: x.ref, difficulty: 2, concepts: /eigenvalue/u.test(x.text) && numbers.has("Eigenvalue") ? [numbers.get("Eigenvalue")!] : [] })) });
  });
}

/** A second-pass tagger: the magic square to its topic, the river to its topic, the captain to nothing. */
function secondPass(asked: string[] = []) {
  return answering("fake-sonnet", (r: Request) => {
    const t = (r.messages[0]!.parts[0] as { text: string }).text;
    asked.push(t);
    const numbers = numberedTitles(t);
    const refs = [...t.matchAll(/^Problem (p\d+) \(([^)]+)\):\n<<<\n([^]*?)\n>>>/gmu)].map((m) => ({ ref: m[1]!, text: m[3]! }));
    const pick = (text: string): number[] => (/square/u.test(text) ? [numbers.get("Magic square")!] : /river/u.test(text) ? [numbers.get("River-crossing puzzle")!, 999] : []);
    return json({ problems: refs.map((x) => ({ ref: x.ref, difficulty: 2, concepts: pick(x.text) })) });
  });
}

async function afterFirstPass(store = memoryStore()) {
  const first = await ingestProblemSets({ graph: bookGraph(), sets: [puzzles], model: firstPass(), store, calls: "c/jobs/sets-calls.jsonl" });
  return { first, store };
}

describe("the topics", () => {
  test("each topic's gist, title and short fit karta's limits, its slug is unique, and its needs name a topic of the list", () => {
    expect(TOPICS.length).toBeGreaterThanOrEqual(40);
    expect(TOPICS.length).toBeLessThanOrEqual(65);
    expect(new Set(TOPICS.map((t) => t.slug)).size).toBe(TOPICS.length);
    const slugs = new Set(TOPICS.map((t) => t.slug));
    for (const t of TOPICS) for (const n of t.needs ?? []) if (typeof n === "string") expect(slugs.has(n.slice("topic:".length))).toBe(true);
  });

  test("a book concept that already is the idea is used, with no node; the others become nodes of their own source, linked to what they build on", () => {
    const lay = topicLayout(bookGraph());
    expect(lay.resolved.get("pigeonhole-principle")).toBe("proof/pigeonhole");
    expect(lay.resolved.get("graph")).toBe("proof/graph");
    expect(lay.mapped.map((m) => m.slug).sort()).toEqual(["graph", "pigeonhole-principle"]);
    expect(lay.nodes.some((c) => c.id === topicId("pigeonhole-principle"))).toBe(false);
    expect(lay.resolved.get("invariant")).toBe(topicId("invariant"));
    // Book concepts and other topics it builds on: the extremal principle needs well-ordering; graph colouring needs the book's graph.
    expect(lay.edges).toContainEqual({ from: "proof/well-ordering", to: topicId("extremal-principle"), kind: "prereq", assertedBy: [{ by: "source", id: TOPICS_SOURCE.id }] });
    expect(lay.edges.some((e) => e.from === "proof/graph" && e.to === topicId("graph-colouring"))).toBe(true);
    expect(lay.edges.some((e) => e.from === topicId("ratio-and-proportion") && e.to === topicId("percentages"))).toBe(true);
    expect(lay.nodes.length + lay.mapped.length).toBe(TOPICS.length);
  });

  test("a title alone does not map when the gist must agree: a graph of a function is not a graph of vertices", () => {
    const g = bookGraph();
    g.concepts = g.concepts.map((c) => (c.id === "proof/graph" ? { ...c, one_line: "The set of points (x, f(x)) in the plane." } : c));
    expect(topicLayout(g).resolved.get("graph")).toBe(topicId("graph"));
  });

  test("the graph with the topics passes karta's checker; the topic source may be shared; topic nodes are held from every teaching track", () => {
    const g = withTopics(bookGraph(), topicLayout(bookGraph()));
    expect(checkGraph(g)).toEqual([]);
    expect(sourceMayShare(TOPICS_SOURCE)).toBe(true);
    expect(g.concepts.filter(isTopicNode).every((c) => c.redistributable === true && c.spans[0]!.chapter !== undefined && c.spans[0]!.section !== undefined)).toBe(true);
    const routed = routeConcepts(g, LEARNER_TRACKS, new Map([["proof", "proof-writing"]]));
    for (const c of g.concepts.filter(isTopicNode)) {
      expect(routed.track.has(c.id)).toBe(false);
      expect(routed.held).toContainEqual({ concept: c.id, reason: TOPIC_HELD_REASON });
    }
    expect(routed.track.get("proof/pigeonhole")).toBe("proof-writing");
    // The curriculum's and games' log keys do not change when the course gains the topics, so their calls replay.
    expect(graphLogKey("units-v2", g)).toBe(graphLogKey("units-v2", bookGraph()));
  });
});

describe("the second tagging pass", () => {
  test("only problems the first pass left untied are asked; every batch offers the whole topic list, then the books' concepts found", async () => {
    const { first } = await afterFirstPass();
    const untied = untiedAfterFirstPass(first.graph, first.placed);
    expect(untied.map((u) => u.item.number)).toEqual(["1", "2", "4"]);
    const lay = retagLayout(first.graph, [puzzles], untied);
    expect(lay.asked).toBe(3);
    expect(lay.batches).toHaveLength(Math.ceil(3 / DEFAULT_RETAG_BATCH));
    const b = lay.batches[0]!;
    expect(b.topics).toBe(TOPICS.length);
    expect(b.candidates.slice(0, b.topics)).toEqual(TOPICS.map((t) => lay.topics.resolved.get(t.slug)!));
    expect(b.message).toContain("Topics:\n1. ");
    expect(b.message).toContain("Magic square");
    expect(b.message).not.toContain("eigenvalue of this matrix");
    for (const id of b.candidates) expect(lay.graph.concepts.some((c) => c.id === id)).toBe(true);
  });

  test("ties merge into the untied problems only; an unknown number is dropped; the topic nodes join the graph; karta checks it", async () => {
    const { first, store } = await afterFirstPass();
    const r = await retagProblemSets({ graph: first.graph, sets: [puzzles], placed: first.placed, model: secondPass(), store, calls: "c/jobs/retag-calls.jsonl" });
    const of = (n: string) => r.graph.problems.find((p) => p.id === first.placed.find((x) => x.item.number === n)!.id)!;
    expect(of("1").concepts).toEqual([topicId("magic-square")]);
    expect(of("2").concepts).toEqual([topicId("river-crossing")]);
    expect(of("3").concepts).toEqual(["proof/eigenvalue"]);
    expect(of("4").concepts).toEqual([]);
    expect(r.tied).toBe(2);
    expect(r.untagged).toEqual([{ source: "old-puzzles", name: "Old Puzzles, problem 4", why: NONE_FIT_TWICE }]);
    expect(r.graph.sources.map((s) => s.id)).toContain(TOPICS_SOURCE.id);
    expect(checkGraph(r.graph)).toEqual([]);
  });

  test("a second run replays the pass from its own log at no call, and the first pass's log is left as it was", async () => {
    const { first, store } = await afterFirstPass();
    const firstLog = await store.read("c/jobs/sets-calls.jsonl");
    const asked: string[] = [];
    const once = await retagProblemSets({ graph: first.graph, sets: [puzzles], placed: first.placed, model: secondPass(asked), store, calls: "c/jobs/retag-calls.jsonl" });
    expect(asked).toHaveLength(1);
    expect(await store.read("c/jobs/sets-calls.jsonl")).toBe(firstLog);
    // The whole of both passes again: the first replays its log, the second its own.
    const replayFirst = firstPass();
    const again = await ingestProblemSets({ graph: bookGraph(), sets: [puzzles], model: replayFirst, store, calls: "c/jobs/sets-calls.jsonl" });
    const replaySecond = secondPass();
    const twice = await retagProblemSets({ graph: again.graph, sets: [puzzles], placed: again.placed, model: replaySecond, store, calls: "c/jobs/retag-calls.jsonl" });
    expect(replayFirst.requests).toHaveLength(0);
    expect(replaySecond.requests).toHaveLength(0);
    expect(twice.graph).toEqual(once.graph);
    expect(await store.read("c/jobs/sets-calls.jsonl")).toBe(firstLog);
  });

  test("a batch refused twice is held, and its problems stay untied", async () => {
    const { first, store } = await afterFirstPass();
    const refusing = answering("fake-sonnet", () => json({ problems: [] }));
    const r = await retagProblemSets({ graph: first.graph, sets: [puzzles], placed: first.placed, model: refusing, store, calls: "c/jobs/retag-calls.jsonl" });
    expect(refusing.requests).toHaveLength(2);
    expect(r.held).toHaveLength(1);
    expect(r.held[0]!.what).toStartWith("second pass, Old Puzzles: ");
    expect(r.tied).toBe(0);
    expect(r.untagged.every((u) => u.why.includes("refused twice"))).toBe(true);
    expect(checkGraph(r.graph)).toEqual([]);
  });
});

describe("the topic groups of a fun track", () => {
  test("a listed topic groups from one problem, another concept from three; most problems first; the rest are topicless", () => {
    const p = (id: string, concepts: string[]) => ({ id, concepts } as Graph["problems"][number]);
    const g = topicGroups([p("a", ["t/magic", "b/x"]), p("b", ["b/x"]), p("c", ["b/x", "b/y"]), p("d", ["b/y"]), p("e", [])], new Set(["t/magic"]));
    expect(g.topics).toEqual([{ concept: "b/x", problems: ["a", "b", "c"], topic: false }, { concept: "t/magic", problems: ["a"], topic: true }]);
    expect(g.topicless).toEqual(["d", "e"]);
  });
});
