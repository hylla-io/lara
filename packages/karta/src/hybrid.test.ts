import { describe, expect, test } from "bun:test";
import { conceptItems, conceptsNear, docItems, type DocHit, type DocLike, docSearch, hybridRank, RRF_K, sectionsAbout, wordRank } from "./hybrid.ts";
import { joinSameAs } from "./merge.ts";
import { concept, linearAlgebra, source } from "./test-fixture.ts";
import { type IndexText, type TextEmbedder, unit, type VectorIndex, type VectorKind } from "./vector-index.ts";

const item = (id: string, kind: VectorKind, v: number[]) => ({ id, kind, textHash: "", vector: unit(v) });

describe("hybridRank", () => {
  test("fuses by reciprocal rank and never cuts a word hit", () => {
    const fused = hybridRank({ words: ["w1"], vectors: ["v1", "v2", "w1"], limit: 10 });
    expect(fused.map((h) => h.id)).toEqual(["w1", "v1", "v2"]);
    expect(fused[0]?.score).toBeCloseTo(1 / (RRF_K + 1) + 1 / (RRF_K + 3), 12);
    expect(fused[0]).toMatchObject({ wordRank: 1, vectorRank: 3 });
    // With room for two, the only text that holds the exact term stays, though ranked below by score.
    const cases: { words: string[]; vectors: string[]; limit: number; ids: string[] }[] = [
      { words: ["banach"], vectors: ["v1", "v2", "v3"], limit: 1, ids: ["banach"] },
      { words: ["w2", "w1"], vectors: ["v1"], limit: 2, ids: ["w2", "w1"] },
      { words: [], vectors: ["v1", "v2"], limit: 1, ids: ["v1"] },
      { words: ["w"], vectors: [], limit: 0, ids: [] },
    ];
    for (const c of cases) expect(hybridRank(c).map((h) => h.id), JSON.stringify(c)).toEqual(c.ids);
  });
});

describe("wordRank", () => {
  test("needs every query word, exact over prefix, accents set aside", () => {
    const texts = [
      { id: "a", text: "A Banach space is complete." },
      { id: "b", text: "Banachs and spaces" },
      { id: "c", text: "Hilbert space" },
      { id: "d", text: "Fréchet" },
    ];
    expect(wordRank(texts, "banach space")).toEqual(["a", "b"]);
    expect(wordRank(texts, "frechet")).toEqual(["d"]);
    expect(wordRank(texts, "  ")).toEqual([]);
  });
});

function graph() {
  const g = linearAlgebra();
  g.sources.push(source("str"));
  g.concepts.push(concept("str/linear-span", "str", { title: "linear span", aliases: ["Banach hull"] }));
  return g;
}

function index(): VectorIndex {
  return {
    model: "m",
    dimensions: 3,
    items: [
      item("lin/span", "concept", [1, 0, 0]),
      item("str/linear-span", "concept", [0.9, 0.1, 0]),
      item("lin/basis", "concept", [0.6, 0.4, 0]),
      item("lin/vector", "concept", [0, 1, 0]),
      item("sec-1", "section", [1, 0.05, 0]),
      item("read-1", "reading", [0.5, 0.5, 0]),
      item("pas-1", "passage", [0, 0, 1]),
    ],
  };
}

describe("conceptsNear", () => {
  test("nearest concepts, with the edges that already join them", () => {
    const near = conceptsNear(graph(), index(), "lin/span", { k: 3 });
    expect(near.map((n) => n.conceptId)).toEqual(["str/linear-span", "lin/basis", "lin/vector"]);
    expect(near[0]?.linked).toEqual([]);
    expect(near[1]?.linked).toEqual(["prereq"]);
    expect(near[2]?.linked).toEqual(["encompasses", "prereq"]);
    expect(conceptsNear(graph(), index(), "lin/dimension")).toEqual([]);
  });

  test("a joined concept is one concept, found through any original's vector", () => {
    const joined = joinSameAs(graph(), [{ a: "lin/span", b: "str/linear-span", assertedBy: { by: "person", id: "reader" } }]);
    if (!joined.ok) throw new Error(joined.faults[0]?.message);
    const near = conceptsNear(joined.value, index(), "str/linear-span", { k: 5 });
    const ids = near.map((n) => n.conceptId);
    expect(ids).not.toContain("lin/span");
    expect(ids).not.toContain("str/linear-span");
    expect(ids[0]).toBe("lin/basis");
  });
});

describe("sectionsAbout", () => {
  test("joins the concept's vector hits with texts that name it", () => {
    const texts: IndexText[] = [
      { id: "sec-1", kind: "section", text: "About spans." },
      { id: "far", kind: "passage", text: "The Banach hull of a set." },
      { id: "lin/span", kind: "concept", text: "Banach hull" },
    ];
    const hits = sectionsAbout(graph(), index(), "str/linear-span", { k: 2, texts });
    expect(hits.map((h) => [h.id, h.kind])).toEqual([
      ["far", "passage"],
      ["sec-1", "section"],
    ]);
    expect(sectionsAbout(graph(), index(), "str/linear-span", { k: 2 }).map((h) => h.id)).toEqual(["sec-1", "read-1"]);
  });
});

describe("docs for the notebook server", () => {
  const docs: DocLike[] = [
    { page: "p1", section: "s1", text: "Text of a section about Banach spaces." },
    { page: "p1", section: "s1", text: "Its explainer." },
    { page: "p1", section: "s2", reading: "r1", text: "Handwritten: complete normed space." },
    { page: "p2", section: null, text: "Unrelated words." },
  ];

  test("docItems gives stable ids, one per document", () => {
    expect(docItems(docs).map((d) => [d.id, d.kind])).toEqual([
      ["section:p1/s1", "section"],
      ["section:p1/s1#2", "section"],
      ["reading:r1", "reading"],
      ["section:p2/", "section"],
    ]);
  });

  /** The server's word search, reduced to what this test needs. */
  const wordSearch = (ds: readonly DocLike[], query: string, limit: number): DocHit[] =>
    ds
      .filter((d) => d.text.toLowerCase().includes(query.toLowerCase()))
      .slice(0, limit)
      .map((d) => ({ page: d.page, section: d.section, ...(d.reading !== undefined ? { reading: d.reading } : {}), snippet: "word", score: 1 }));

  const vectors: VectorIndex = {
    model: "m",
    dimensions: 2,
    items: [
      item("section:p1/s1", "section", [0, 1]),
      item("section:p1/s1#2", "section", [0.1, 1]),
      item("reading:r1", "reading", [1, 0]),
      item("section:p2/", "section", [0, -1]),
    ],
  };

  test("joins word and vector hits by place, and keeps the word hit's snippet", async () => {
    const sent: string[][] = [];
    const embedder: TextEmbedder = {
      id: "m",
      async embed(r) {
        sent.push([...r.texts]);
        return { vectors: [Float32Array.from([1, 0.2])], model: "m" };
      },
    };
    const search = docSearch({ index: () => vectors, embedder, wordSearch });
    const hits = await search(docs, "banach", 2);
    expect(sent).toEqual([["banach"]]);
    expect(hits.map((h) => [h.page, h.section, h.reading ?? null, h.snippet])).toEqual([
      ["p1", "s1", null, "word"],
      ["p1", "s2", "r1", "Handwritten: complete normed space."],
    ]);
  });

  test("sends dimensions with the query only when the deps name a reduced size", async () => {
    const asked: (number | undefined)[] = [];
    const embedder: TextEmbedder = {
      id: "m",
      async embed(r) {
        asked.push(r.dimensions);
        return { vectors: [Float32Array.from([1, 0.2])], model: "m" };
      },
    };
    await docSearch({ index: () => vectors, embedder, wordSearch })(docs, "banach", 2);
    await docSearch({ index: () => vectors, embedder, wordSearch, dimensions: 2 })(docs, "banach", 2);
    expect(asked).toEqual([undefined, 2]);
  });

  test("answers with word hits alone when there is no index or the embedder fails", async () => {
    const errors: unknown[] = [];
    const failing: TextEmbedder = {
      id: "m",
      async embed() {
        throw new Error("offline");
      },
    };
    const none = await docSearch({ index: () => undefined, embedder: failing, wordSearch })(docs, "banach", 5);
    expect(none.map((h) => h.section)).toEqual(["s1"]);
    const failed = await docSearch({ index: () => vectors, embedder: failing, wordSearch, onVectorError: (e) => errors.push(e) })(docs, "banach", 5);
    expect(failed.map((h) => h.section)).toEqual(["s1"]);
    expect(errors).toHaveLength(1);
  });
});

describe("conceptItems", () => {
  test("one text per concept, with its title, aliases and lines", () => {
    const it = conceptItems(graph()).find((i) => i.id === "str/linear-span");
    expect(it?.text).toContain("linear span (also: Banach hull).");
    expect(it?.kind).toBe("concept");
  });
});
