import { describe, expect, test } from "bun:test";
import { checkGraph } from "./check.ts";
import { parseGraph, toJson } from "./json.ts";
import { joinSameAs, merge, union, unmerge } from "./merge.ts";
import { concept, edge, linearAlgebra, source } from "./test-fixture.ts";
import { emptyGraph, type Graph } from "./types.ts";

/** A second book that names two of the same ideas differently. */
function otherBook(): Graph {
  const g = emptyGraph();
  g.sources = [source("str", { licence: "cc-by", redistributable: true })];
  g.concepts = [
    concept("str/linear-span", "str", { title: "linear span", aliases: ["span of vectors"] }),
    concept("str/hamel-basis", "str", { title: "Hamel basis" }),
    concept("str/rank", "str", { title: "rank" }),
  ];
  g.edges = [
    edge("str/linear-span", "prereq", "str/hamel-basis", { assertedBy: [{ by: "source", id: "str" }] }),
    edge("str/hamel-basis", "prereq", "str/rank"),
  ];
  g.problems = [{
    id: "str/p1", statement: [{ kind: "text", text: "Find a basis." }], concepts: ["str/hamel-basis"], difficulty: 2,
    answer: { kind: "free", value: "Any two independent vectors.", check: { method: "person" } }, hints: [], solution: [],
    span: { source: "str", chapter: "4" },
  }];
  g.tours = [{ id: "str/tour", title: "Bases", one_line: "Span then basis.", steps: ["str/linear-span", "str/hamel-basis"] }];
  return g;
}

const by = { by: "person" as const, id: "reader" };
const pairs = [
  { a: "lin/span", b: "str/linear-span", assertedBy: by },
  { a: "str/hamel-basis", b: "lin/basis", assertedBy: { by: "agent" as const, id: "mapper" } },
];

describe("cross-book merge", () => {
  test("joins same-as concepts into one canonical concept that keeps everything", () => {
    const r = merge({ a: linearAlgebra(), b: otherBook(), sameAs: pairs });
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    const g = r.value;
    expect(checkGraph(g)).toEqual([]);
    const span = g.concepts.find((c) => c.id === "lin/span")!;
    expect(span.aliases).toEqual(["linear span", "span of vectors"]);
    expect(span.spans.map((s) => s.source)).toEqual(["lin", "str"]);
    expect(span.mergedFrom).toEqual(["lin/span", "str/linear-span"]);
    expect(g.concepts.map((c) => c.id)).not.toContain("str/linear-span");
    expect(g.edges).toContainEqual(edge("lin/basis", "prereq", "str/rank"));
    expect(g.problems.find((p) => p.id === "str/p1")!.concepts).toEqual(["lin/basis"]);
    expect(g.tours.find((t) => t.id === "str/tour")!.steps).toEqual(["lin/span", "lin/basis"]);
    expect(parseGraph(toJson(g))).toEqual({ ok: true, value: g });
    const record = g.merges.find((m) => m.canonical === "lin/basis")!;
    expect(record.pairs[0]!.assertedBy).toEqual({ by: "agent", id: "mapper" });
  });

  test("unmerge gives back exactly the graph before the join", () => {
    const before = union(linearAlgebra(), otherBook());
    if (!before.ok) throw new Error("union failed");
    const joined = joinSameAs(before.value, pairs);
    if (!joined.ok) throw new Error("join failed");
    let g = joined.value;
    for (const canonical of ["lin/basis", "lin/span"]) {
      const r = unmerge(g, canonical);
      if (!r.ok) throw new Error(r.faults[0]!.message);
      g = r.value;
    }
    const order = (x: Graph) => ({ ...x, edges: [...x.edges].sort((p, q) => JSON.stringify(p).localeCompare(JSON.stringify(q))) });
    expect(order(g).concepts).toEqual(order(before.value).concepts);
    expect(order(g)).toEqual(order(before.value));
  });

  test("chained pairs make one group", () => {
    const g = union(linearAlgebra(), otherBook());
    if (!g.ok) throw new Error("union failed");
    const r = joinSameAs(g.value, [
      { a: "lin/dimension", b: "str/rank", assertedBy: by },
      { a: "str/rank", b: "lin/linear-map", assertedBy: by },
    ]);
    if (!r.ok) throw new Error("join failed");
    expect(r.value.merges).toHaveLength(1);
    expect(r.value.merges[0]!.members.map((m) => m.id)).toEqual(["lin/dimension", "lin/linear-map", "str/rank"]);
  });

  test("an unmerge is refused while a later join holds the concept", () => {
    const g = union(linearAlgebra(), otherBook());
    if (!g.ok) throw new Error("union failed");
    const first = joinSameAs(g.value, [pairs[0]!]);
    if (!first.ok) throw new Error("join failed");
    // lin/span ~ str/rank would now be refused as a prereq cycle (span -> hamel-basis -> rank),
    // so the later join holds lin/span through a pair that makes no cycle.
    const second = joinSameAs(first.value, [{ a: "lin/vector", b: "lin/span", assertedBy: by }]);
    if (!second.ok) throw new Error(second.faults.map((f) => f.message).join("; "));
    const r = unmerge(second.value, "lin/span");
    expect(r.ok ? [] : r.faults.map((f) => f.code)).toEqual(["merge-held"]);
  });

  test("faults: unknown pair ids, unknown merge, differing items in union", () => {
    const a = linearAlgebra();
    const j = joinSameAs(a, [{ a: "lin/span", b: "nope", assertedBy: by }]);
    expect(j.ok ? [] : j.faults.map((f) => f.message)).toEqual(['same-as pair lin/span ~ nope: "nope" is not a concept']);
    const u = unmerge(a, "lin/span");
    expect(u.ok ? [] : u.faults.map((f) => f.code)).toEqual(["no-merge"]);
    const b = linearAlgebra();
    b.concepts[0]!.short = "Different.";
    const un = union(a, b);
    expect(un.ok ? [] : un.faults.map((f) => f.message)).toEqual(["lin/vector: both graphs hold a concept with this id, and they differ"]);
  });
});

describe("merge results always pass the check", () => {
  test("the review's case: a join that would make a prereq cycle is refused, naming the cycle", () => {
    const g = linearAlgebra();
    expect(checkGraph(g)).toEqual([]);
    const r = joinSameAs(g, [{ a: "lin/vector", b: "lin/basis", assertedBy: by }]);
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.faults.map((f) => [f.code, f.message])).toEqual([
        ["prereq-cycle", "joining lin/vector ~ lin/basis would make a prereq cycle: lin/span -> lin/vector -> lin/span"],
      ]);
  });

  test("a union that would make a cycle is refused", () => {
    const a = linearAlgebra();
    const b = linearAlgebra();
    b.edges.push(edge("lin/dimension", "prereq", "lin/vector"));
    a.edges = [];
    const r = union(a, b);
    expect(r.ok ? [] : r.faults.map((f) => f.code)).toEqual(["prereq-cycle"]);
    if (!r.ok) expect(r.faults[0]!.message).toStartWith("putting these two graphs together would make a prereq cycle: ");
  });

  test("the review's case: union folds edges that differ only in who asserted them, keeping every asserter", () => {
    const a = linearAlgebra();
    const b = linearAlgebra();
    b.edges[0] = edge("lin/vector", "prereq", "lin/span", { assertedBy: [{ by: "source", id: "lin" }] });
    const r = union(a, b);
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    expect(checkGraph(r.value)).toEqual([]);
    const folded = r.value.edges.filter((e) => e.from === "lin/vector" && e.to === "lin/span" && e.kind === "prereq");
    expect(folded).toEqual([edge("lin/vector", "prereq", "lin/span", { assertedBy: [{ by: "agent", id: "extractor" }, { by: "source", id: "lin" }] })]);
    expect(r.value.edges).toHaveLength(a.edges.length);
  });

  test("a join that folds edges keeps every asserter, the smallest weight and the first label", () => {
    const g = emptyGraph();
    g.sources = [source("s")];
    g.concepts = ["a", "b", "x"].map((t) => concept(`s/${t}`, "s"));
    g.edges = [
      edge("s/a", "encompasses", "s/x", { weight: 0.8, assertedBy: [{ by: "agent", id: "one" }] }),
      edge("s/b", "encompasses", "s/x", { weight: 0.3, label: "contains", assertedBy: [{ by: "source", id: "s" }, { by: "agent", id: "one" }] }),
    ];
    const r = joinSameAs(g, [{ a: "s/a", b: "s/b", assertedBy: by }]);
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    expect(checkGraph(r.value)).toEqual([]);
    expect(r.value.edges).toEqual([
      edge("s/a", "encompasses", "s/x", { weight: 0.3, label: "contains", assertedBy: [{ by: "agent", id: "one" }, { by: "source", id: "s" }] }),
    ]);
    const back = unmerge(r.value, "s/a");
    if (!back.ok) throw new Error(back.faults.map((f) => f.message).join("; "));
    expect(back.value.edges).toEqual(g.edges);
  });
});

describe("nested joins", () => {
  test("a canonical joined again is undone latest first, back to the start", () => {
    const u = union(linearAlgebra(), otherBook());
    if (!u.ok) throw new Error("union failed");
    const steps = [[pairs[0]!], [{ a: "lin/span", b: "lin/linear-map", assertedBy: by }]];
    let g = u.value;
    for (const p of steps) {
      const r = joinSameAs(g, p);
      if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
      g = r.value;
    }
    expect(g.merges.map((m) => m.canonical)).toEqual(["lin/span", "lin/span"]);
    for (let i = 0; i < 2; i++) {
      const r = unmerge(g, "lin/span");
      if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
      g = r.value;
    }
    const order = (x: Graph) => ({ ...x, edges: [...x.edges].sort((p, q) => JSON.stringify(p).localeCompare(JSON.stringify(q))) });
    expect(order(g)).toEqual(order(u.value));
  });
});

describe("unmerge keeps edits made after the join", () => {
  const joined = (): Graph => {
    const u = union(linearAlgebra(), otherBook());
    if (!u.ok) throw new Error("union failed");
    const j = joinSameAs(u.value, pairs);
    if (!j.ok) throw new Error(j.faults.map((f) => f.message).join("; "));
    return j.value;
  };
  const undo = (g: Graph, c: string): Graph => {
    const r = unmerge(g, c);
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    expect(checkGraph(r.value)).toEqual([]);
    return r.value;
  };

  test("an edit to the joined concept's text survives, on the member that keeps its id", () => {
    const g = joined();
    const basis = g.concepts.find((c) => c.id === "lin/basis")!;
    basis.short = "Edited after the join.";
    basis.aliases = [...(basis.aliases ?? []), "basis of a space"];
    const back = undo(g, "lin/basis");
    const lin = back.concepts.find((c) => c.id === "lin/basis")!;
    expect(lin.short).toBe("Edited after the join.");
    expect(lin.aliases).toEqual(["basis of a space"]);
    expect(back.concepts.find((c) => c.id === "str/hamel-basis")!.short).toBe("More about it.");
  });

  test("an edit to an edge the join made survives; a deleted one stays deleted", () => {
    const g = joined();
    const e = g.edges.find((x) => x.from === "lin/basis" && x.to === "str/rank")!;
    e.label = "sets up";
    e.assertedBy = [...e.assertedBy, { by: "person", id: "reader" }];
    g.edges = g.edges.filter((x) => !(x.from === "lin/span" && x.to === "lin/basis" && x.kind === "prereq"));
    const back = undo(g, "lin/basis");
    expect(back.edges).toContainEqual(
      edge("str/hamel-basis", "prereq", "str/rank", { label: "sets up", assertedBy: [{ by: "agent", id: "extractor" }, { by: "person", id: "reader" }] }),
    );
    expect(back.edges.some((x) => x.from === "lin/span" && x.to === "lin/basis")).toBe(false);
    expect(back.edges.some((x) => x.to === "str/hamel-basis")).toBe(false);
  });

  test("an edit to a rewritten problem and tour survives", () => {
    const g = joined();
    g.problems.find((p) => p.id === "str/p1")!.difficulty = 4;
    const tour = g.tours.find((t) => t.id === "str/tour")!;
    tour.title = "Bases, again";
    const back = undo(g, "lin/basis");
    const p = back.problems.find((x) => x.id === "str/p1")!;
    expect([p.difficulty, p.concepts]).toEqual([4, ["str/hamel-basis"]]);
    const t = back.tours.find((x) => x.id === "str/tour")!;
    expect([t.title, t.steps]).toEqual(["Bases, again", ["lin/span", "str/hamel-basis"]]);
  });

  test("the refuter's case: deleting a lesson's scene step after the join does not lose its references", () => {
    const joined = joinSameAs(linearAlgebra(), [{ a: "lin/span", b: "lin/basis", assertedBy: by }]);
    if (!joined.ok) throw new Error(joined.faults.map((f) => f.message).join("; "));
    const g = joined.value;
    g.lessons = g.lessons.map((l) => ({ ...l, steps: l.steps.filter((s) => s.kind !== "scene") }));
    const r = unmerge(g, "lin/span");
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    expect(r.value.lessons[0]!.steps).toEqual([
      { kind: "concept", concept: "lin/span" }, { kind: "concept", concept: "lin/basis" }, { kind: "problem", problem: "lin/p1" },
    ]);
  });

  test("a lesson whose concept steps were edited after the join keeps them", () => {
    const joined = joinSameAs(linearAlgebra(), [{ a: "lin/span", b: "lin/basis", assertedBy: by }]);
    if (!joined.ok) throw new Error("join failed");
    const g = joined.value;
    g.lessons = g.lessons.map((l) => ({ ...l, steps: l.steps.filter((s, i) => !(s.kind === "concept" && i === 2)) }));
    const r = unmerge(g, "lin/span");
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    expect(r.value.lessons[0]!.steps.flatMap((s) => (s.kind === "concept" ? [s.concept] : []))).toEqual(["lin/span"]);
  });

  test("a problem whose references were edited after the join keeps them", () => {
    const g = joined();
    g.problems.find((p) => p.id === "str/p1")!.concepts = ["lin/basis", "lin/dimension"];
    const back = undo(g, "lin/basis");
    expect(back.problems.find((x) => x.id === "str/p1")!.concepts).toEqual(["lin/basis", "lin/dimension"]);
  });

  test("an unmerge that would break the graph is refused", () => {
    const g = joined();
    g.concepts.push(concept("str/hamel-basis", "str"));
    const r = unmerge(g, "lin/basis");
    expect(r.ok ? [] : r.faults.map((f) => f.code)).toContain("duplicate-id");
  });
});
