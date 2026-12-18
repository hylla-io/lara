import { describe, expect, test } from "bun:test";
import { merge } from "./merge.ts";
import { cosine, nameSimilarity, proposeSameAs, searchByVector } from "./similarity.ts";
import { concept, linearAlgebra, source } from "./test-fixture.ts";
import type { Graph } from "./types.ts";

function twoBooks(): Graph {
  const g = linearAlgebra();
  g.sources.push(source("str"));
  g.concepts.push(
    concept("str/linear-span", "str", { title: "linear span" }),
    concept("str/kernel", "str", { title: "kernel" }),
    concept("str/null-space", "str", { title: "null space", kind: "theorem" }),
  );
  return g;
}

describe("similarity", () => {
  test("cosine", () => {
    expect(cosine([1, 0], [1, 0])).toBe(1);
    expect(cosine([1, 0], [0, 1])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(() => cosine([1], [1, 2])).toThrow("vectors of length 1 and 2 cannot be compared");
  });

  test("name similarity", () => {
    expect(nameSimilarity("Linear Map", "linear-map")).toBe(1);
    expect(nameSimilarity("span", "linear span")).toBeCloseTo(0.8, 10);
    expect(nameSimilarity("eigen value", "eigenvalue")).toBe(1);
    expect(nameSimilarity("linear map", "linear span")).toBeCloseTo(0.4, 10);
    expect(nameSimilarity("kernel", "basis")).toBe(0);
  });

  test("proposes cross-book pairs from titles, never within one book", () => {
    const c = proposeSameAs(twoBooks());
    expect(c.map((x) => [x.a, x.b])).toEqual([["lin/span", "str/linear-span"]]);
    expect(c[0]!.vectorScore).toBeUndefined();
  });

  test("vectors find synonyms that titles miss, within the same kind", () => {
    const g = twoBooks();
    g.concepts.find((c) => c.id === "str/null-space")!.kind = "definition";
    const vectors = [
      { conceptId: "str/kernel", model: "m1", vector: [1, 0, 0] },
      { conceptId: "lin/linear-map", model: "m1", vector: [0.9, 0.1, 0] },
      { conceptId: "lin/vector", model: "m1", vector: [0, 0, 1] },
    ];
    const c = proposeSameAs(g, { vectors, minScore: 0.9 });
    expect(c.map((x) => [x.a, x.b])).toEqual([["lin/linear-map", "str/kernel"]]);
    expect(() => proposeSameAs(g, { vectors: [...vectors, { conceptId: "lin/span", model: "m2", vector: [1, 0, 0] }] })).toThrow(
      "vectors come from 2 models (m1, m2); name one",
    );
  });

  test("search by vector with filters, model and folded ids", () => {
    const g = twoBooks();
    const vectors = [
      { conceptId: "lin/span", model: "m1", vector: [1, 0] },
      { conceptId: "str/linear-span", model: "m1", vector: [0.95, 0.05] },
      { conceptId: "str/kernel", model: "m1", vector: [0, 1] },
      { conceptId: "lin/basis", model: "m2", vector: [1, 0] },
    ];
    const all = searchByVector(g, { query: [1, 0], model: "m1", vectors });
    expect(all.map((h) => h.conceptId)).toEqual(["lin/span", "str/linear-span", "str/kernel"]);
    const onlyStr = searchByVector(g, { query: [1, 0], model: "m1", vectors, sources: ["str"], limit: 1 });
    expect(onlyStr.map((h) => h.conceptId)).toEqual(["str/linear-span"]);
    expect(searchByVector(g, { query: [1, 0], model: "m1", vectors, kinds: ["theorem"] })).toEqual([]);

    const joined = merge({ a: g, b: { ...g, concepts: [], edges: [], problems: [], lessons: [], tours: [] }, sameAs: [
      { a: "lin/span", b: "str/linear-span", assertedBy: { by: "person", id: "reader" } },
    ] });
    if (!joined.ok) throw new Error("merge failed");
    const folded = searchByVector(joined.value, { query: [1, 0], model: "m1", vectors });
    expect(folded.map((h) => h.conceptId)).toEqual(["lin/span", "str/kernel"]);
    expect(() => searchByVector(g, { query: [1, 0, 0], model: "m1", vectors })).toThrow('the vector of "lin/span" has length 2, the query has 3');
  });
});
