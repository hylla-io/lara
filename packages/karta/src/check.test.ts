import { describe, expect, test } from "bun:test";
import { assertGraph, checkGraph, GraphFaults } from "./check.ts";
import { concept, edge, linearAlgebra } from "./test-fixture.ts";
import type { Graph } from "./types.ts";

describe("checkGraph", () => {
  test("a sound graph has no fault", () => {
    expect(checkGraph(linearAlgebra())).toEqual([]);
  });

  test("a source under this repository's own licence, apache-2.0, may be marked redistributable", () => {
    const g = linearAlgebra();
    g.sources[0] = { ...g.sources[0]!, licence: "apache-2.0", redistributable: true };
    expect(checkGraph(g)).toEqual([]);
  });

  const cases: { name: string; breakIt: (g: Graph) => void; code: string; message: string }[] = [
    { name: "dangling edge end", breakIt: (g) => g.edges.push(edge("lin/vector", "uses", "lin/nope")), code: "dangling-id",
      message: 'edge lin/vector -uses-> lin/nope: to names "lin/nope", which does not exist' },
    { name: "duplicate id across kinds", breakIt: (g) => { g.scenes.push({ id: "lin/span", title: "x" }); }, code: "duplicate-id",
      message: 'id "lin/span" is used twice (concept and scene)' },
    { name: "wrong kind referenced", breakIt: (g) => { g.tours[0]!.steps.push("lin/p1"); }, code: "wrong-kind",
      message: 'lin/tour: step 3 names "lin/p1", a problem, where a concept is needed' },
    { name: "span with unknown source", breakIt: (g) => { g.concepts[0]!.spans.push({ source: "ghost" }); }, code: "dangling-id",
      message: 'lin/vector: a span names "ghost", which does not exist' },
    { name: "prereq cycle", breakIt: (g) => g.edges.push(edge("lin/dimension", "prereq", "lin/span")), code: "prereq-cycle",
      message: "prereq edges form a cycle: lin/basis -> lin/dimension -> lin/span -> lin/basis" },
    { name: "self edge", breakIt: (g) => g.edges.push(edge("lin/span", "prereq", "lin/span")), code: "self-edge",
      message: "edge lin/span -prereq-> lin/span: an edge from a concept to itself" },
    { name: "duplicate edge", breakIt: (g) => g.edges.push(edge("lin/vector", "prereq", "lin/span")), code: "duplicate-edge",
      message: "edge lin/vector -prereq-> lin/span: the same edge is given twice" },
    { name: "title too long", breakIt: (g) => { g.concepts[0]!.title = "one two three four five six seven"; }, code: "too-long",
      message: "lin/vector: the title has 7 words, at most 6" },
    { name: "one_line too long", breakIt: (g) => { g.concepts[0]!.one_line = "x".repeat(91); }, code: "too-long",
      message: "lin/vector: one_line has 91 characters, at most 90" },
    { name: "short too long", breakIt: (g) => { g.concepts[0]!.short = "w ".repeat(46); }, code: "too-long",
      message: "lin/vector: short has 46 words, at most 45" },
    { name: "label too long", breakIt: (g) => { g.edges[0]!.label = "a b c d e f g h i"; }, code: "too-long",
      message: "edge lin/vector -prereq-> lin/span: the label has 9 words, at most 8" },
    { name: "problem with no concept", breakIt: (g) => { g.problems[0]!.concepts = []; }, code: "problem-without-concept",
      message: "lin/p1: the problem exercises no concept" },
    { name: "redistributable text from a private book", breakIt: (g) => { g.concepts[1]!.redistributable = true; }, code: "not-redistributable",
      message: 'lin/span: text is marked redistributable, but source "lin" (owned-private) forbids it' },
    { name: "redistributable problem from a private book", breakIt: (g) => { g.problems[0]!.redistributable = true; }, code: "not-redistributable",
      message: 'lin/p1: text is marked redistributable, but source "lin" (owned-private) forbids it' },
    { name: "source marked shareable against its licence", breakIt: (g) => { g.sources[0]!.redistributable = true; }, code: "licence-conflict",
      message: 'lin: the source is marked redistributable, but its licence "owned-private" forbids it' },
    { name: "difficulty out of range", breakIt: (g) => { g.problems[0]!.difficulty = 7; }, code: "bad-difficulty",
      message: "lin/p1: difficulty 7 is not an integer from 1 to 5" },
    { name: "missing scene", breakIt: (g) => { g.lessons[0]!.steps.push({ kind: "scene", scene: "scene/none" }); }, code: "dangling-id",
      message: 'lin/lesson-1: step 5 names "scene/none", which does not exist' },
    { name: "bad weight", breakIt: (g) => { g.edges[4]!.weight = 1.5; }, code: "bad-weight",
      message: "edge lin/linear-map -encompasses-> lin/span: weight 1.5 is not in (0, 1]" },
    { name: "source evidence with no span", breakIt: (g) => { g.concepts[0]!.spans = []; }, code: "evidence-without-span",
      message: 'lin/vector: evidence is "source" but the concept has no span' },
    { name: "choice answer names a missing option", breakIt: (g) => {
        g.problems[0]!.answer = { kind: "choice", value: ["z"], options: [{ id: "a", blocks: [] }], check: { method: "exact-set" } };
      }, code: "bad-answer", message: 'lin/p1: the answer names option "z", which is not offered' },
    { name: "page range backwards", breakIt: (g) => { g.concepts[0]!.spans[0]!.pages = { from: 5, to: 2 }; }, code: "bad-pages",
      message: "lin/vector: page range 5-2 is not a valid range" },
  ];
  for (const c of cases) {
    test(`finds: ${c.name}`, () => {
      const g = linearAlgebra();
      c.breakIt(g);
      const faults = checkGraph(g);
      expect(faults.map((f) => ({ code: f.code, message: f.message }))).toContainEqual({ code: c.code, message: c.message });
    });
  }

  test("redistributable text from a cc-by source is accepted", () => {
    const g = linearAlgebra();
    g.sources[0] = { ...g.sources[0]!, licence: "cc-by", redistributable: true };
    g.concepts[1]!.redistributable = true;
    expect(checkGraph(g)).toEqual([]);
  });

  test("a quote from a private book inside a shareable concept is refused", () => {
    const g = linearAlgebra();
    g.sources.push({ id: "open", title: "Open", authors: [], licence: "public-domain", redistributable: true });
    g.concepts.push(concept("open/x", "open", { redistributable: true, deep: [{ kind: "quote", text: "q", span: { source: "lin" } }] }));
    expect(checkGraph(g).map((f) => f.code)).toEqual(["not-redistributable"]);
  });

  test("an encompasses cycle is refused too", () => {
    const g = linearAlgebra();
    g.edges.push(edge("lin/vector", "encompasses", "lin/linear-map"));
    expect(checkGraph(g).map((f) => f.message)).toEqual([
      "encompasses edges form a cycle: lin/linear-map -> lin/span -> lin/vector -> lin/linear-map",
    ]);
  });

  test("limits are data", () => {
    const g = linearAlgebra();
    const faults = checkGraph(g, { limits: { titleWords: 1, oneLineChars: 90, shortWords: 45, labelWords: 8 } });
    expect(faults.map((f) => f.id)).toEqual(["lin/linear-map", "lin/lesson-1", "lin/tour", "scene/span-plane"]);
  });

  test("a problem of a problem set, which points to its text in a local file, may wait untied; any other problem may not", () => {
    const g = linearAlgebra();
    g.problems[0]!.concepts = [];
    g.problems[0]!.local = { set: "lin", key: "#1", file: "../sets/lin.md", line: 3 };
    expect(checkGraph(g)).toEqual([]);
    delete g.problems[0]!.local;
    expect(checkGraph(g).map((f) => f.code)).toEqual(["problem-without-concept"]);
  });

  test("assertGraph throws every fault in one plain message", () => {
    const g = linearAlgebra();
    g.problems[0]!.concepts = [];
    g.edges.push(edge("lin/a", "uses", "lin/vector"));
    try {
      assertGraph(g);
      throw new Error("expected a throw");
    } catch (e) {
      expect(e).toBeInstanceOf(GraphFaults);
      expect((e as GraphFaults).faults).toHaveLength(2);
      expect((e as Error).message).toContain("lin/p1: the problem exercises no concept");
    }
  });
});

describe("checkGraph: a table's rows", () => {
  const withTable = (header: string[], rows: string[][]): Graph => {
    const g = linearAlgebra();
    g.problems[0]!.statement = [{ kind: "table", header, rows }];
    return g;
  };
  test("with a header, every row has its width; with none (the book printed none), the rows agree with each other", () => {
    expect(checkGraph(withTable(["a", "b"], [["1", "2"]]))).toEqual([]);
    expect(checkGraph(withTable(["a", "b"], [["1"]])).map((f) => f.code)).toEqual(["bad-table"]);
    expect(checkGraph(withTable([], [["1", "2", "3"], ["4", "5", "6"]]))).toEqual([]);
    expect(checkGraph(withTable([], [["1", "2", "3"], ["4", "5"]])).map((f) => f.message)).toEqual([withTable([], []).problems[0]!.id + ": a table row has 2 cells, the first row has 3"]);
  });
});
