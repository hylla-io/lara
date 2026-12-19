// The problem-set tagger: shortlists by word overlap, bounded calls, numbers-only answers, resume and plan counts. Fake models only.
import { describe, expect, test } from "bun:test";
import { type Concept, emptyGraph, type Graph, type Source } from "karta";
import { fakeModel, type Request } from "uttag";
import { memoryStore } from "../state.ts";
import { setsCount } from "./counts.ts";
import { answering, json, numberedTitles } from "./course.test-support.ts";
import { coursePlan, tagCallBound } from "./plan.ts";
import { DEFAULT_TAG_BATCH, ingestProblemSets, NONE_FIT, type ProblemSet, readTags, SETS_LOG_KEY, tagLayout, UNSCORED } from "./problem-sets.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { BATCH_FOUND, BROAD_CONCEPTS, conceptIndex, familyCandidates, familyIndex, scoreProblem, setWeights, stem, terms } from "./shortlist.ts";

const book: Source = { id: "nt", title: "Elementary Number Theory and Proofs", authors: ["Test"], licence: "public-domain", redistributable: true };
const concept = (slug: string, title: string, one_line: string, aliases?: string[]): Concept => ({
  id: "nt/" + slug, title, ...(aliases ? { aliases } : {}), kind: "definition", one_line, short: "", deep: [], spans: [{ source: "nt", chapter: "C", section: "S" }], evidence: "source",
});
const CONCEPTS: Concept[] = [
  concept("prime", "Prime number", "A whole number above 1 whose only divisors are 1 and itself."),
  concept("binomial", "Binomial coefficient", "The number of ways to choose k things from n.", ["n choose k"]),
  concept("modular", "Modular arithmetic", "Arithmetic of remainders after division by a fixed modulus."),
  concept("eigen", "Eigenvalue", "A scalar by which a matrix stretches one of its vectors."),
  concept("symmetric", "Symmetric matrix", "A square matrix equal to its transpose."),
  concept("triangle-ineq", "Triangle inequality", "In a triangle each side is shorter than the other two together."),
  concept("polynomial", "Polynomial", "A sum of powers of a variable times coefficients."),
  concept("derivative", "Derivative", "The rate of change of a function at a point."),
  concept("fibonacci", "Fibonacci numbers", "Each term is the sum of the two terms before it."),
  concept("gcd", "Greatest common divisor", "The largest whole number dividing two given numbers."),
  concept("induction", "Mathematical induction", "Prove a base case, then each step from n to n plus one."),
  concept("pigeonhole", "Pigeonhole principle", "More objects than boxes puts two objects in one box."),
  concept("laplace", "Laplace transform", "An integral transform turning differential equations into algebra."),
];
const graphOf = (concepts: Concept[]): Graph => ({ ...emptyGraph(), sources: [book], concepts });
const olympiad: Source = { id: "olymp", title: "Test Olympiad", authors: ["Test"], licence: "unknown", redistributable: false };
const PROBLEMS = [
  "Find all primes p such that p squared plus 2 is also prime.",
  "Show that the binomial coefficient of 2n over n is even for every n at least 1.",
  "Find the remainder when 2 to the power 100 is divided by 7.",
  "Prove that every eigenvalue of a real symmetric matrix is real.",
  "Let a, b, c be the sides of a triangle. Prove an inequality between a + b and c.",
  "Find every polynomial P with P(x squared) = P(x) squared.",
  "Prove that consecutive Fibonacci numbers have greatest common divisor 1.",
  "A frog sits on a lily pad and jumps.",
  "Prove that the product of any four consecutive whole numbers plus one is a square.",
];
const setOf = (statements: readonly string[], source = olympiad): ProblemSet => ({
  source, collection: "Test Olympiad", kind: "olympiad", link: "https://example.org/olympiad", file: "../sets/olymp.md",
  items: statements.map((statement, i) => ({ year: 2001, number: String(i + 1), statement })),
});
const top = (problem: string, set: ProblemSet, graph: Graph, k = 5): string[] => {
  const index = conceptIndex(graph);
  return scoreProblem(index, problem, setWeights(set.items.map((i) => i.statement)), set.kind, k).map((s) => s.id);
};

/** A careful tagger: for each problem, the shortlist numbers whose title shares a stemmed word with it. */
function carefulTagger(asked: string[] = []) {
  return answering("fake-sonnet", (r: Request) => {
    const first = r.messages[0]!.parts[0]!;
    const task = first.type === "text" ? first.text : "";
    asked.push(task);
    const numbers = numberedTitles(task);
    const problems = [...task.matchAll(/^Problem (p\d+) \([^)]+\):\n<<<\n([^]*?)\n>>>/gmu)].map((m) => ({ ref: m[1]!, text: m[2]! }));
    return json({
      problems: problems.map((p) => ({
        ref: p.ref, difficulty: 3,
        concepts: [...numbers].filter(([title]) => [...terms(title)].some((t) => terms(p.text).has(t))).map(([, n]) => n),
      })),
    });
  });
}

describe("the shortlist", () => {
  test("stems join the forms of a word, and stop words are left out", () => {
    expect(stem("divisibility")).toBe(stem("divisible"));
    expect(stem("triangles")).toBe(stem("triangle"));
    expect(stem("primes")).toBe("prim");
    expect(stem("inductive")).toBe(stem("induction"));
    expect([...terms("Prove that the primes are infinite")]).toEqual(["prim", "infinit"]);
  });

  test("each hand-made problem finds its concept among its best five", () => {
    const g = graphOf(CONCEPTS);
    const set = setOf(PROBLEMS);
    expect(top(PROBLEMS[0]!, set, g)[0]).toBe("nt/prime");
    expect(top(PROBLEMS[1]!, set, g)[0]).toBe("nt/binomial");
    expect(top(PROBLEMS[2]!, set, g)).toContain("nt/modular");
    expect(top(PROBLEMS[3]!, set, g).slice(0, 2).sort()).toEqual(["nt/eigen", "nt/symmetric"]);
    expect(top(PROBLEMS[4]!, set, g)[0]).toBe("nt/triangle-ineq");
    expect(top(PROBLEMS[5]!, set, g)[0]).toBe("nt/polynomial");
    expect(top(PROBLEMS[6]!, set, g).slice(0, 2).sort()).toEqual(["nt/fibonacci", "nt/gcd"]);
    expect(top(PROBLEMS[7]!, set, g)).toEqual([]);
    // A word in no concept's title or gist finds nothing: the frog is not forced onto a concept.
  });

  test("a word in many concept titles weighs less than a rare one, and an example less than a definition", () => {
    const set = setOf(PROBLEMS);
    const w = setWeights(set.items.map((i) => i.statement));
    const many = [...Array(6).keys()].map((i) => concept("prime-" + i, "Prime fact " + i, "Something about primes."));
    const of = (cs: Concept[]) => scoreProblem(conceptIndex(graphOf(cs)), PROBLEMS[0]!, w, "olympiad", 50).find((s) => s.id === "nt/prime")!.score;
    expect(of([...CONCEPTS, ...many])).toBeLessThan(of(CONCEPTS));
    const example = { ...CONCEPTS[0]!, id: "nt/prime-example", kind: "example" as const };
    const scored = scoreProblem(conceptIndex(graphOf([...CONCEPTS, example])), PROBLEMS[0]!, w, "olympiad", 50);
    expect(scored.find((s) => s.id === "nt/prime-example")!.score).toBeLessThan(scored.find((s) => s.id === "nt/prime")!.score);
  });

  test("the broad concepts the graph holds are in every batch's shortlist", () => {
    const layout = tagLayout(graphOf(CONCEPTS), [setOf(PROBLEMS)], { batchSize: 3 });
    const broad = ["nt/induction", "nt/modular", "nt/pigeonhole", "nt/prime", "nt/triangle-ineq"];
    expect(conceptIndex(graphOf(CONCEPTS)).broad.sort()).toEqual(broad);
    for (const b of layout.batches) for (const id of broad) expect(b.candidates).toContain(id);
  });
});

describe("bounded calls", () => {
  test("a large library and long statements: every call stays under the bound and about 6,000 tokens", () => {
    const words = "alpha beta gamma delta sigma omega theta kappa lambda zeta".split(" ");
    const many = [...Array(5000).keys()].map((i) => concept("c" + i, words[i % 10]! + " " + words[(i * 7) % 10]! + " structure " + i,
      "A long description of " + words[(i * 3) % 10]! + " and " + words[(i * 5) % 10]! + " ".repeat(5) + "x".repeat(300)));
    const long = [...Array(40).keys()].map((i) => words[i % 10]! + " " + words[(i + 3) % 10]! + " problem. " + "word ".repeat(2000));
    const layout = tagLayout(graphOf([...CONCEPTS, ...many]), [setOf(long)]);
    expect(layout.batches).toHaveLength(Math.ceil(40 / DEFAULT_TAG_BATCH));
    const bound = tagCallBound(GRAPH_BUILDER_SYSTEM.length);
    expect(bound).toBeLessThanOrEqual(6000);
    for (const b of layout.batches) {
      expect(b.candidates.length).toBeLessThanOrEqual(BATCH_FOUND + BROAD_CONCEPTS.length);
      expect(b.inputTokens).toBeLessThanOrEqual(bound);
      expect(b.message.length).toBeLessThan(24_000);
    }
  });
});

describe("topic families (candidates for problems the word overlap found none for)", () => {
  test("a problem's topic words offer each family's most general concepts; a family the graph lacks offers none", () => {
    const g = graphOf([...CONCEPTS, concept("congruence", "Congruence modulo n", "Two integers with the same remainder."), concept("divides", "Divides", "a divides b when b is a multiple of a.")]);
    const fam = familyIndex(g);
    expect(fam.get("primes")).toEqual(["nt/prime"]);
    expect(fam.has("graphs")).toBe(false);
    expect(familyCandidates(fam, "Show that 7 divides n^7 - n, and find the remainder of 2^100 on division by 7.")).toEqual(["nt/divides", "nt/gcd", "nt/modular", "nt/congruence"]);
    expect(familyCandidates(fam, "A frog sits on a lily pad.")).toEqual([]);
  });
});

describe("numbers-only answers", () => {
  test("refs are checked; numbers off the list are dropped, not refused; ids in place of numbers are refused", () => {
    expect(readTags({ problems: [{ ref: "p1", concepts: [2, 0, 9, 2], difficulty: 2 }, { ref: "p2", concepts: [], difficulty: 1 }] }, 2, 3))
      .toEqual({ ok: true, value: { tags: [{ ref: "p1", concepts: [2], difficulty: 2 }, { ref: "p2", concepts: [], difficulty: 1 }], dropped: 3 } });
    const missing = readTags({ problems: [{ ref: "p1", concepts: [1], difficulty: 2 }, { ref: "p1", concepts: [1], difficulty: 2 }, { ref: "p7", concepts: [], difficulty: 2 }] }, 2, 3);
    expect(missing.ok ? [] : missing.faults).toEqual([
      "problem p1 is answered 2 times; answer it exactly once", "problem p2 is answered 0 times; answer it exactly once", "ref p7 is not one of the problems asked",
    ]);
    expect(readTags({ problems: [{ ref: "p1", concepts: ["nt/prime"], difficulty: 2 }] }, 1, 3).ok).toBe(false);
  });
});

describe("ingesting a set", () => {
  test("unscored problems are not asked; a problem whose numbers are all unknown is untagged; text of a protected source is not stored", async () => {
    const store = memoryStore();
    const model = answering("fake-sonnet", (r) => {
      const first = r.messages[0]!.parts[0]!;
      const task = first.type === "text" ? first.text : "";
      const numbers = numberedTitles(task);
      const refs = [...task.matchAll(/^Problem (p\d+) \(Test Olympiad 2001, problem (\d+)\)/gmu)].map((m) => ({ ref: m[1]!, n: m[2]! }));
      return json({ problems: refs.map((x) => ({ ref: x.ref, difficulty: 2, concepts: x.n === "1" ? [numbers.get("Prime number")!] : [999] })) });
    });
    const set = setOf([PROBLEMS[0]!, PROBLEMS[7]!, PROBLEMS[1]!]);
    const r = await ingestProblemSets({ graph: graphOf(CONCEPTS), sets: [set], model, store, calls: "j/sets.jsonl" });
    expect(model.requests).toHaveLength(1);
    const message = model.requests[0]!.messages[0]!.parts[0]!;
    expect(message.type === "text" && message.text).not.toContain("frog");
    expect(r.untagged).toEqual([
      { source: "olymp", name: "Test Olympiad 2001, problem 2", why: UNSCORED },
      { source: "olymp", name: "Test Olympiad 2001, problem 3", why: NONE_FIT },
    ]);
    // Every problem is in the graph: an untagged one with no concept, the middle difficulty, and a pointer to its text in the set's file.
    expect(r.graph.problems.map((p) => [p.id, p.concepts, p.difficulty])).toEqual([["olymp/2001-problem-1", ["nt/prime"], 2], ["olymp/2001-problem-2", [], 3], ["olymp/2001-problem-3", [], 3]]);
    expect(r.graph.problems[1]!.statement).toEqual([{ kind: "text", text: "Test Olympiad 2001, problem 2." }]);
    expect(r.graph.problems[1]!.local).toEqual({ set: "olymp", key: "2001#2", file: "../sets/olymp.md", line: 1 });
    expect(JSON.stringify(r.graph)).not.toContain("primes p such");
    expect([...store.files.values()].join("")).not.toContain("primes p such");
  });

  test("every problem of a set is added, even two whose numbers differ only in case", async () => {
    const set: ProblemSet = { ...setOf([PROBLEMS[0]!, PROBLEMS[1]!]), items: [{ number: "A1", statement: PROBLEMS[0]! }, { number: "a1", statement: PROBLEMS[1]! }] };
    const r = await ingestProblemSets({ graph: graphOf(CONCEPTS), sets: [set], model: carefulTagger(), store: memoryStore(), calls: "j/sets.jsonl" });
    expect(r.graph.problems.map((p) => [p.id, p.local?.key])).toEqual([["olymp/problem-a1", "#A1"], ["olymp/problem-a1-2", "#a1"]]);
    expect(r.added[0]!.problems).toHaveLength(2);
  });

  test("a second run asks nothing; a grown library asks only the batches whose shortlist changed; the log key names no graph", async () => {
    const store = memoryStore();
    const sets = [setOf(PROBLEMS)];
    const asked: string[] = [];
    const first = await ingestProblemSets({ graph: graphOf(CONCEPTS), sets, model: carefulTagger(asked), store, calls: "j/sets.jsonl", batchSize: 3 });
    const batches = tagLayout(graphOf(CONCEPTS), sets, { batchSize: 3 }).batches;
    expect(asked).toHaveLength(batches.length);
    expect(store.files.get("j/sets.jsonl")).toContain('"key":"' + SETS_LOG_KEY + '"');
    const none = fakeModel([]);
    const again = await ingestProblemSets({ graph: graphOf(CONCEPTS), sets, model: none, store, calls: "j/sets.jsonl", batchSize: 3 });
    expect(none.requests).toHaveLength(0);
    expect(again.graph).toEqual(first.graph);
    // A new book whose concepts no problem names: nothing is asked again.
    const unrelated = [...CONCEPTS, { ...concept("heat", "Heat equation", "A differential equation of diffusion."), spans: [{ source: "pde", chapter: "C", section: "S" }] }];
    const pde: Source = { ...book, id: "pde", title: "Partial differential equations" };
    const grown = (cs: Concept[]): Graph => ({ ...graphOf(cs), sources: [book, pde] });
    const still = await ingestProblemSets({ graph: grown(unrelated), sets, model: none, store, calls: "j/sets.jsonl", batchSize: 3 });
    expect(none.requests).toHaveLength(0);
    expect(still.graph.problems).toEqual(first.graph.problems);
    // A new concept one problem names: only that problem's batch is asked again.
    const related = [...unrelated, { ...concept("frog", "Frog jumps", "A frog jumps between lily pads."), spans: [{ source: "pde", chapter: "C", section: "S" }] }];
    const more: string[] = [];
    const after = await ingestProblemSets({ graph: grown(related), sets, model: carefulTagger(more), store, calls: "j/sets.jsonl", batchSize: 3 });
    expect(more).toHaveLength(1);
    expect(more[0]).toContain("Frog jumps");
    expect(after.untagged.map((u) => u.name)).not.toContain("Test Olympiad 2001, problem 8");
  });
});

describe("the plan of the sets stage", () => {
  test("counts the run's own batches with their real tokens, and none once the call log answers them", async () => {
    const store = memoryStore();
    const sets = [setOf(PROBLEMS)];
    const g = graphOf(CONCEPTS);
    const course = { books: [], sets };
    const before = await setsCount(store, "j/sets.jsonl", g, sets, "a test graph");
    const layout = tagLayout(g, sets);
    expect(before.sets).toEqual([{
      collection: "Test Olympiad", problems: PROBLEMS.length, unscored: layout.unscored.length, batches: layout.batches.length, answered: 0,
      all: layout.batches.map((b) => b.inputTokens), left: layout.batches.map((b) => b.inputTokens),
    }]);
    const line = coursePlan(course, { sets: before }).find((c) => c.stage === "sets")!;
    expect(line.calls).toBe(layout.batches.length);
    expect(line.inputTokens).toBeLessThanOrEqual(tagCallBound(GRAPH_BUILDER_SYSTEM.length));
    expect(line.what).toContain("counted from a test graph");
    expect(line.what).toContain("1 problem shares no telling word with any concept and is listed untagged, not asked");
    await ingestProblemSets({ graph: g, sets, model: carefulTagger(), store, calls: "j/sets.jsonl" });
    const after = await setsCount(store, "j/sets.jsonl", g, sets, "a test graph");
    expect(after.sets[0]!.answered).toBe(layout.batches.length);
    expect(coursePlan(course, { sets: after }).find((c) => c.stage === "sets")!.calls).toBe(0);
    // Without the joined graph, a set is bounded by rule and says it guesses.
    const guessed = coursePlan(course).find((c) => c.stage === "sets")!;
    expect(guessed.calls).toBe(Math.ceil(PROBLEMS.length / DEFAULT_TAG_BATCH));
    expect(guessed.worstInputTokens).toBeLessThanOrEqual(tagCallBound(GRAPH_BUILDER_SYSTEM.length) + 700);
    expect(guessed.guess).toContain("bounded by rule");
  });
});
