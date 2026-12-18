import { describe, expect, test } from "bun:test";
import { checkGraph, type Graph, unmerge } from "karta";
import { fakeModel, ModelError } from "uttag";
import { stopOnce } from "./cli.test-support.ts";
import { decisionId, joinCandidates, wordOverlapScorer } from "./library-candidates.ts";
import { joinLibrary, joinPlan, readVerdicts } from "./library-join.ts";
import { mergeLibrary } from "./library-merge.ts";
import { libraryReport } from "./library-report.ts";
import { addBook, emptyLibrary, type Library, loadLibrary, overrule } from "./library.ts";
import { algebraAnswers, algebraBook, fixtureScorer, judge, topologyAnswers, topologyBook, yesJudge } from "./library.test-support.ts";
import { memoryStore } from "./state.ts";
import { runWholeBook } from "./whole-book.ts";

async function graphs(): Promise<[Graph, Graph]> {
  const a = await runWholeBook({ book: algebraBook, model: fakeModel(algebraAnswers), stateDir: "alg", store: memoryStore() });
  const t = await runWholeBook({ book: topologyBook, model: fakeModel(topologyAnswers), stateDir: "top", store: memoryStore() });
  expect(a.refused).toEqual([]);
  expect(t.refused).toEqual([]);
  return [a.graph, t.graph];
}

async function twoBooks(): Promise<Library> {
  const [a, t] = await graphs();
  return addBook(addBook(emptyLibrary(), a), t);
}

const refsOf = (lib: Library, title: string, book: string) => lib.books.find((b) => b.source.id === book)!.graph.concepts.find((c) => c.title === title)!.id;

describe("library", () => {
  test("a book is added once, with one source, and its id may be replaced only on request", async () => {
    const [a] = await graphs();
    const lib = addBook(emptyLibrary(), a);
    expect(() => addBook(lib, a)).toThrow("already");
    expect(addBook(lib, a, { replace: true }).books).toHaveLength(1);
    expect(() => addBook(lib, { ...a, sources: [] })).toThrow();
  });

  test("candidates come from names, aliases and the injected definition scorer, only across books", async () => {
    const lib = await twoBooks();
    const pairs = joinCandidates(lib, { scorer: fixtureScorer }).map((c) => [c.a.concept, c.b.concept]);
    expect(pairs).toContainEqual(["alg/normal", "top/normal"]);
    expect(pairs).toContainEqual(["alg/equivalence-relation", "top/gluing-rule"]);
    expect(pairs).toContainEqual(["alg/homomorphism", "top/morphism"]);
    expect(pairs).toContainEqual(["alg/map", "top/continuous-map"]);
    expect(pairs.every(([a, b]) => a!.startsWith("alg/") && b!.startsWith("top/"))).toBe(true);
    expect(wordOverlapScorer("open set closed", "closed open set")).toBe(1);
    expect(wordOverlapScorer("the a of", "the a of")).toBe(0);
  });

  test("the join judges in small batches, holds a join under other names for a person, and the merged graph keeps each book's name, definition and place, and the notation", async () => {
    const store = memoryStore();
    const model = fakeModel(Array.from({ length: 10 }, () => judge));
    const { library, answered } = await joinLibrary({ library: await twoBooks(), dir: "lib", store, model, scorer: fixtureScorer, batchSize: 2 });
    expect(answered).toBe(2);
    expect(model.requests).toHaveLength(2);
    expect(model.requests.every((r) => r.json?.name === "library_join")).toBe(true);
    expect((await loadLibrary(store, "lib")).decisions).toHaveLength(4);

    // "Equivalence relation" and "Gluing rule": the model says same, but the names differ, so it waits.
    const eqId = decisionId({ book: "alg", concept: "alg/equivalence-relation" }, { book: "top", concept: "top/gluing-rule" });
    const eqDecision = library.decisions.find((d) => d.id === eqId)!;
    expect(eqDecision.verdict).toBe("same");
    expect(eqDecision.held).toContain("the names differ");
    expect(mergeLibrary(library).concepts.some((c) => c.books.length === 2)).toBe(false);

    const merged = mergeLibrary(overrule(library, { decision: eqId, verdict: "same", reason: "Both are equivalence relations.", by: "A Reader" }));
    expect(checkGraph(merged.graph)).toEqual([]);
    const eq = merged.concepts.find((c) => c.books.length === 2)!;
    expect(eq.books.map((b) => [b.book, b.name, b.one_line.slice(0, 20)])).toEqual([
      ["alg", "Equivalence relation", "A reflexive, symmetr"],
      ["top", "Gluing rule", "A rule x ≡ y that is"],
    ]);
    expect(eq.books.map((b) => b.where)).toEqual([
      [{ source: "alg", chapter: "Chapter 1. Relations", section: "1.1 Equivalence relations", pages: { from: 1, to: 1 } }],
      [{ source: "top", chapter: "Chapter 2. Gluing", section: "2.1 Identifying points", pages: { from: 2, to: 2 } }],
    ]);
    expect(eq.notation.map((n) => n.note)).toEqual(["~ and [a] in the algebra notes; ≡ and x̄ in the topology notes."]);
    expect(merged.graph.edges).toContainEqual({ from: "top/morphism", to: "alg/homomorphism", kind: "encompasses", label: "generalises", assertedBy: [{ by: "agent", id: "lara-bok" }] });
    expect(merged.graph.edges).toContainEqual({ from: "alg/map", to: "top/continuous-map", kind: "encompasses", label: "generalises", assertedBy: [{ by: "agent", id: "lara-bok" }] });
  });

  test('"normal" in group theory and in topology stay apart, even when a careless judge calls them the same', async () => {
    for (const j of [judge, yesJudge]) {
      const { library } = await joinLibrary({
        library: await twoBooks(), dir: "lib", store: memoryStore(), model: fakeModel(Array.from({ length: 10 }, () => j)), scorer: fixtureScorer,
      });
      const merged = mergeLibrary(library);
      expect(merged.graph.concepts.filter((c) => c.title === "Normal").map((c) => c.id)).toEqual(["alg/normal", "top/normal"]);
      expect(merged.graph.merges.some((m) => m.members.some((c) => c.title === "Normal"))).toBe(false);
      const d = library.decisions.find((x) => x.id === decisionId({ book: "alg", concept: "alg/normal" }, { book: "top", concept: "top/normal" }))!;
      if (j === judge) expect(d.verdict).toBe("different");
      else {
        expect(d.verdict).toBe("same");
        expect(d.held).toContain("a person must accept");
        expect(libraryReport(library, merged)).toContain(`- ${d.id}: "Normal" in Algebra Notes`);
      }
    }
  });

  test("every merge is a decision a person can overrule, and clearing the ruling restores the model's verdict", async () => {
    const { library } = await joinLibrary({ library: await twoBooks(), dir: "lib", store: memoryStore(), model: fakeModel(Array.from({ length: 10 }, () => judge)), scorer: fixtureScorer });
    const eqId = decisionId({ book: "alg", concept: "alg/equivalence-relation" }, { book: "top", concept: "top/gluing-rule" });
    // The model's "same" is held (the names differ), so only a person's ruling joins the pair.
    expect(mergeLibrary(library).graph.concepts.some((c) => c.id === "top/gluing-rule")).toBe(true);
    const accepted = overrule(library, { decision: eqId, verdict: "same", reason: "Both are equivalence relations.", by: "A Reader" });
    expect(mergeLibrary(accepted).graph.concepts.some((c) => c.id === "top/gluing-rule")).toBe(false);

    const apart = overrule(accepted, { decision: eqId, verdict: "different", reason: "Gluing is a construction, not a relation.", by: "A Reader" });
    const m = mergeLibrary(apart);
    expect(m.graph.concepts.some((c) => c.id === "top/gluing-rule")).toBe(true);
    expect(m.graph.merges).toEqual([]);
    expect(libraryReport(apart, m)).toContain("(ruled by A Reader)");

    const back = mergeLibrary(overrule(apart, { decision: eqId, clear: true }));
    expect(back.graph).toEqual(mergeLibrary(library).graph);
    // karta keeps the merge record, so the join can be undone in the graph itself too.
    const undone = unmerge(mergeLibrary(accepted).graph, "alg/equivalence-relation");
    expect(undone.ok).toBe(true);

    const normalId = decisionId({ book: "alg", concept: "alg/normal" }, { book: "top", concept: "top/normal" });
    const joined = mergeLibrary(overrule(library, { decision: normalId, verdict: "same", reason: "test", by: "A Reader" }));
    expect(joined.graph.merges.find((x) => x.canonical === "alg/normal")!.pairs[0]!.assertedBy).toEqual({ by: "person", id: "A Reader" });
    expect(() => overrule(library, { decision: "d-none", verdict: "same", reason: "x", by: "y" })).toThrow("no decision");
  });

  test("a join stopped after an answer came back resumes from the call log without paying again", async () => {
    const lib = await twoBooks();
    const inner = memoryStore();
    const first = fakeModel(Array.from({ length: 10 }, () => judge));
    const stopping = stopOnce(inner, (p) => p === "lib/library.json");
    await expect(joinLibrary({ library: lib, dir: "lib", store: stopping, model: first, scorer: fixtureScorer, batchSize: 2 })).rejects.toThrow("stopped");
    expect(first.requests).toHaveLength(1);

    const second = fakeModel(Array.from({ length: 10 }, () => judge));
    const { library, answered } = await joinLibrary({ library: lib, dir: "lib", store: inner, model: second, scorer: fixtureScorer, batchSize: 2 });
    expect(answered).toBe(2);
    expect(second.requests).toHaveLength(1);
    expect(library.decisions).toHaveLength(4);

    const third = fakeModel([]);
    const again = await joinLibrary({ library, dir: "lib", store: inner, model: third, scorer: fixtureScorer, batchSize: 2 });
    expect(again.answered).toBe(0);
    expect(third.requests).toHaveLength(0);
  });

  test("a batch whose call failed after sending is not asked again unless retryLost is set", async () => {
    const lib = await twoBooks();
    const store = memoryStore();
    const failing = fakeModel([new ModelError({ kind: "unreachable", message: "could not reach" })]);
    await expect(joinLibrary({ library: lib, dir: "lib", store, model: failing, scorer: fixtureScorer, batchSize: 2 })).rejects.toThrow("could not reach");
    const told: number[] = [];
    const next = fakeModel(Array.from({ length: 10 }, () => judge));
    const r = await joinLibrary({ library: lib, dir: "lib", store, model: next, scorer: fixtureScorer, batchSize: 2, onLost: async (l) => { told.push(l.length); } });
    expect(told).toEqual([1]);
    expect(r.skipped).toBe(1);
    expect(next.requests).toHaveLength(1);
    const retry = fakeModel(Array.from({ length: 10 }, () => judge));
    const r2 = await joinLibrary({ library: r.library, dir: "lib", store, model: retry, scorer: fixtureScorer, batchSize: 2, retryLost: true });
    expect(retry.requests).toHaveLength(1);
    expect(r2.library.decisions).toHaveLength(4);
  });

  test("an answer that misses a pair or a general side is refused, and twice refused leaves the pairs undecided", async () => {
    expect(readVerdicts({ verdicts: [] }, 1)).toEqual({ ok: false, faults: ["pair p1 is answered 0 times; answer it exactly once"] });
    const r = readVerdicts({ verdicts: [{ pair: "p1", verdict: "one-generalises-the-other", general: null, reason: " ", notation: null }] }, 1);
    expect(r.ok === false && r.faults).toEqual(["pair p1: say which side is general, A or B", "pair p1: give a reason"]);
    const bad = { text: "{}", json: { verdicts: [] } };
    const { library } = await joinLibrary({ library: await twoBooks(), dir: "lib", store: memoryStore(), model: fakeModel(Array.from({ length: 2 }, () => bad)), scorer: fixtureScorer, batchSize: 10 });
    expect(library.decisions.every((d) => d.verdict === "undecided")).toBe(true);
    expect(mergeLibrary(library).applied).toEqual([]);
  });

  test("a decision whose definitions changed is stale: left out of the graph and asked again", async () => {
    const { library } = await joinLibrary({ library: await twoBooks(), dir: "lib", store: memoryStore(), model: fakeModel(Array.from({ length: 10 }, () => judge)), scorer: fixtureScorer });
    const top = library.books[1]!.graph;
    const changed = { ...top, concepts: top.concepts.map((c) => (c.title === "Gluing rule" ? { ...c, one_line: "A rule for gluing points that is reflexive." } : c)) };
    const next = addBook(library, changed, { replace: true });
    const m = mergeLibrary(next);
    expect(m.stale).toEqual([decisionId({ book: "alg", concept: refsOf(next, "Equivalence relation", "alg") }, { book: "top", concept: "top/gluing-rule" })]);
    expect(joinPlan(next, { scorer: fixtureScorer }).flatMap((b) => b.pairs.map((p) => p.b.concept))).toEqual(["top/gluing-rule"]);
  });
});
