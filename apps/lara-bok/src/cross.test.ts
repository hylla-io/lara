import { describe, expect, test } from "bun:test";
import { checkGraph, type Concept, emptyGraph, type Graph } from "karta";
import { fakeModel } from "uttag";
import { joinBooks } from "./cross.ts";

function book(id: string, titles: string[], edges: [number, number][] = []): Graph {
  const g = emptyGraph();
  g.sources = [{ id, title: `Book ${id}`, authors: ["A"], licence: "public-domain", redistributable: true }];
  g.concepts = titles.map((t): Concept => ({
    id: `${id}/${t.toLowerCase().replace(/ /g, "-")}`, title: t, kind: "definition", one_line: `${t} in ${id}.`, short: "",
    deep: [], spans: [{ source: id }], evidence: "source",
  }));
  g.edges = edges.map(([f, t]) => ({ from: g.concepts[f]!.id, to: g.concepts[t]!.id, kind: "prereq", assertedBy: [{ by: "agent", id: "x" }] }));
  return g;
}
const v = (verdict: string) => ({ text: JSON.stringify({ verdict }), json: { verdict } });

describe("joinBooks", () => {
  test("yes joins, related-but-different adds a contrasts link, no keeps apart", async () => {
    const a = book("a", ["Limit", "Derivative", "Integral"]);
    const b = book("b", ["Limit", "Derivative", "Integral"]);
    const model = fakeModel([v("yes"), v("related-but-different"), v("no")]);
    const { graph, decisions } = await joinBooks({ books: [a, b], model });
    expect(decisions.map((d) => [d.a, d.b, d.outcome])).toEqual([
      ["a/derivative", "b/derivative", "joined"],
      ["a/integral", "b/integral", "contrasts"],
      ["a/limit", "b/limit", "apart"],
    ]);
    expect(checkGraph(graph)).toEqual([]);
    expect(graph.concepts.map((c) => c.id)).toEqual(["a/limit", "a/derivative", "a/integral", "b/limit", "b/integral"]);
    expect(graph.edges).toContainEqual({ from: "a/integral", to: "b/integral", kind: "contrasts", assertedBy: [{ by: "agent", id: "lara-bok" }] });
    const prompt = model.requests[0]!.messages[0]!.parts[0]!;
    expect(prompt.type === "text" && prompt.text).toContain("Concept A: Derivative (definition), from Book a");
    expect(prompt.type === "text" && prompt.text).toContain("Concept B: Derivative (definition), from Book b");
  });

  test("a join karta refuses is recorded and the others still join", async () => {
    const a = book("a", ["Limit", "Derivative"], [[0, 1]]);
    const b = book("b", ["Limit", "Derivative"], [[1, 0]]);
    const model = fakeModel([v("yes"), v("yes")]);
    const { graph, decisions } = await joinBooks({ books: [a, b], model });
    expect(decisions.map((d) => d.outcome)).toEqual(["joined", "refused"]);
    expect(decisions[1]!.faults?.join()).toContain("cycle");
    expect(checkGraph(graph)).toEqual([]);
    expect(graph.merges).toHaveLength(1);
  });

  test("an answer that does not fit the schema does nothing", async () => {
    const model = fakeModel([{ text: "maybe" }]);
    const { decisions, graph } = await joinBooks({ books: [book("a", ["Limit"]), book("b", ["Limit"])], model });
    expect(decisions).toEqual([{ a: "a/limit", b: "b/limit", score: 1, verdict: null, outcome: "apart" }]);
    expect(graph.merges).toEqual([]);
  });

  test("one book is refused", async () => {
    await expect(joinBooks({ books: [book("a", ["Limit"])], model: fakeModel([]) })).rejects.toThrow("two or more");
  });
});
