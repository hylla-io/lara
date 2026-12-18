import { describe, expect, test } from "bun:test";
import { checkGraph } from "./check.ts";
import { frontier, neighbours, prerequisites, studyOrder, subgraphForSources } from "./ops.ts";
import { concept, edge, linearAlgebra, source } from "./test-fixture.ts";

describe("graph operations", () => {
  test("prerequisites is the transitive closure", () => {
    const g = linearAlgebra();
    expect(prerequisites(g, "lin/dimension")).toEqual(["lin/vector", "lin/span", "lin/basis"]);
    expect(prerequisites(g, "lin/vector")).toEqual([]);
  });

  test("study order is topological with ties broken by graph order", () => {
    const g = linearAlgebra();
    expect(studyOrder(g)).toEqual({ ok: true, value: ["lin/vector", "lin/span", "lin/basis", "lin/dimension", "lin/linear-map"] });
    g.concepts.reverse();
    // Same edges, reversed extraction order: linear-map now wins the first tie after vector.
    expect(studyOrder(g)).toEqual({ ok: true, value: ["lin/vector", "lin/linear-map", "lin/span", "lin/basis", "lin/dimension"] });
  });

  test("study order for targets covers only what they need", () => {
    expect(studyOrder(linearAlgebra(), { targets: ["lin/basis"] })).toEqual({ ok: true, value: ["lin/vector", "lin/span", "lin/basis"] });
  });

  test("study order reports a cycle", () => {
    const g = linearAlgebra();
    g.edges.push(edge("lin/basis", "prereq", "lin/vector"));
    const r = studyOrder(g);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.faults[0]!.message).toBe("prereq edges form a cycle: lin/basis -> lin/vector -> lin/span -> lin/basis");
  });

  test("frontier is what can be learned next", () => {
    const g = linearAlgebra();
    expect(frontier(g, [])).toEqual(["lin/vector"]);
    expect(frontier(g, ["lin/vector"])).toEqual(["lin/span", "lin/linear-map"]);
    expect(frontier(g, ["lin/vector", "lin/span", "lin/basis", "lin/dimension", "lin/linear-map"])).toEqual([]);
  });

  test("neighbours by kind and direction", () => {
    const g = linearAlgebra();
    expect(neighbours(g, "lin/span", { kinds: ["prereq"] }).map((n) => [n.id, n.direction])).toEqual([
      ["lin/vector", "in"], ["lin/basis", "out"],
    ]);
    expect(neighbours(g, "lin/span", { kinds: ["encompasses"], direction: "in" }).map((n) => n.id)).toEqual(["lin/linear-map"]);
    expect(neighbours(g, "lin/span").length).toBe(4);
  });

  test("subgraph for a source keeps only that book and stays valid", () => {
    const g = linearAlgebra();
    g.sources.push(source("calc"));
    g.concepts.push(concept("calc/limit", "calc"));
    g.concepts[0]!.spans.push({ source: "calc", chapter: "0" });
    g.edges.push(edge("lin/vector", "uses", "calc/limit"));
    g.tours.push({ id: "calc/tour", title: "Calc", one_line: "Limits.", steps: ["calc/limit", "lin/vector"] });
    expect(checkGraph(g)).toEqual([]);

    const lin = subgraphForSources(g, ["lin"]);
    expect(lin.sources.map((s) => s.id)).toEqual(["lin"]);
    expect(lin.concepts.map((c) => c.id)).not.toContain("calc/limit");
    expect(lin.concepts[0]!.spans.map((s) => s.source)).toEqual(["lin"]);
    expect(lin.tours.map((t) => t.id)).toEqual(["lin/tour"]);
    expect(checkGraph(lin)).toEqual([]);

    const calc = subgraphForSources(g, ["calc"]);
    expect(calc.concepts.map((c) => c.id)).toEqual(["lin/vector", "calc/limit"]);
    expect(calc.edges).toEqual([edge("lin/vector", "uses", "calc/limit")]);
    expect(calc.problems).toEqual([]);
    expect(calc.lessons).toEqual([]);
    expect(checkGraph(calc)).toEqual([]);
  });

  test("subgraph keeps an edge while one of its asserters stays, and drops the rest", () => {
    const g = linearAlgebra();
    g.sources.push(source("calc"));
    g.concepts.push(concept("calc/limit", "calc"));
    g.concepts[0]!.spans.push({ source: "calc", chapter: "0" });
    g.concepts[4]!.spans.push({ source: "calc", chapter: "0" });
    g.edges.push(edge("lin/vector", "uses", "calc/limit", { assertedBy: [{ by: "source", id: "calc" }] }));
    g.edges.push(edge("lin/vector", "contrasts", "lin/linear-map", { assertedBy: [{ by: "source", id: "lin" }, { by: "source", id: "calc" }] }));
    expect(checkGraph(g)).toEqual([]);
    const calc = subgraphForSources(g, ["calc"]);
    expect(calc.edges.find((e) => e.kind === "contrasts")!.assertedBy).toEqual([{ by: "source", id: "calc" }]);
    const lin = subgraphForSources(g, ["lin"]);
    expect(lin.edges.find((e) => e.kind === "contrasts")!.assertedBy).toEqual([{ by: "source", id: "lin" }]);
    expect(lin.edges.some((e) => e.kind === "uses")).toBe(false);
    expect(checkGraph(calc)).toEqual([]);
    expect(checkGraph(lin)).toEqual([]);
  });
});
