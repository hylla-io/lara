import { expect, test } from "bun:test";
import { blocksText, foldWord, pageDocs, queryWords, type SearchDoc, textSearch } from "./search.ts";
import type { Section } from "./sections.ts";

const doc = (page: string, section: string | null, text: string, reading?: string): SearchDoc => ({ page, section, text, ...(reading ? { reading } : {}) });

test("words are case-folded with accents set aside, and LaTeX commands are words", () => {
  expect(foldWord("Ångström")).toBe("angstrom");
  expect(queryWords("  Force, FORCE and  \\frac ")).toEqual(["force", "and", "frac"]);
  expect(queryWords("!!!")).toEqual([]);
});

test("every query word must match a word, exactly or as its start; exact ranks above prefix, more matches a little higher", () => {
  const docs = [
    doc("p1", "a", "Newton's second law: force equals mass times acceleration."),
    doc("p1", "b", "Forces in balance."),
    doc("p2", "c", "force force force, and mass"),
    doc("p2", "d", "Mass alone."),
    doc("p3", null, "F = m a\n\\frac{d p}{d t}", "r1"),
  ];
  const hits = textSearch(docs, "force mass", 10);
  expect(hits.map((h) => [h.page, h.section, h.score])).toEqual([
    ["p2", "c", 4.5],
    ["p1", "a", 4],
  ]);
  expect(textSearch(docs, "FORC", 10).map((h) => h.section)).toEqual(["c", "a", "b"]);
  expect(textSearch(docs, "frac", 10)).toEqual([{ page: "p3", section: null, reading: "r1", snippet: "F = m a \\frac{d p}{d t}", score: 2 }]);
  expect(textSearch(docs, "gravity", 10)).toEqual([]);
  expect(textSearch(docs, "mass", 1).length).toBe(1);
});

test("the snippet is plain text around the first match, cut at spaces", () => {
  const long = "word ".repeat(40) + "target is here " + "tail ".repeat(60);
  const [hit] = textSearch([doc("p1", "a", long)], "target", 5);
  expect(hit!.snippet.startsWith("… word")).toBe(true);
  expect(hit!.snippet.endsWith(" …")).toBe(true);
  expect(hit!.snippet).toContain("target is here");
  expect(hit!.snippet.length).toBeLessThanOrEqual(170);
});

test("a page's documents: text and explainer sections, and readings put in the ink section that names them", () => {
  const base = { page: "p1", order: "V", show: { as: "typed" as const }, created: 0, updated: 0 };
  const sections: Section[] = [
    { ...base, id: "t", kind: "text", text: { blocks: [{ kind: "text", text: "hello" }, { kind: "math", latex: "x^2", text: "x squared" }] } },
    { ...base, id: "e", kind: "explainer", explainer: { style: "atlas", blocks: [{ kind: "text", text: "map" }] } },
    { ...base, id: "i", kind: "ink", ink: { strokeIds: ["s"], readingId: "r1" } },
    { ...base, id: "empty", kind: "text", text: { blocks: [] } },
  ];
  const reading = (id: string, text: string, corrected?: string) =>
    ({
      id,
      page: "p1",
      strokeIds: [],
      box: { x: 0, y: 0, w: 1, h: 1 },
      reading: { version: 1, blocks: [{ kind: "text", text, doubt: 0, doubts: [] }], usage: { inputTokens: 0, outputTokens: 0 }, model: "m" },
      ...(corrected ? { corrected: { blocks: [{ kind: "text", text: corrected, doubt: 0, doubts: [] }] } } : {}),
      time: 0,
    }) as never;
  expect(pageDocs("p1", sections, [reading("r1", "misread", "fixed"), reading("r2", "loose")])).toEqual([
    { page: "p1", section: "t", text: "hello\nx squared\nx^2" },
    { page: "p1", section: "e", text: "map" },
    { page: "p1", section: "i", reading: "r1", text: "fixed" },
    { page: "p1", section: null, reading: "r2", text: "loose" },
  ]);
  const implicit: Section[] = [{ ...base, id: "all-ink", kind: "ink", ink: { strokeIds: ["s"] }, implicit: true }];
  expect(pageDocs("p1", implicit, [reading("r2", "loose")])).toEqual([{ page: "p1", section: "all-ink", reading: "r2", text: "loose" }]);
  expect(blocksText([])).toBe("");
});
