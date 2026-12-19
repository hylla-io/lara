import { expect, test } from "bun:test";
import type { Region } from "./canvas.ts";
import { blocksText, foldWord, pageDocs, queryWords, regionDocs, type SearchDoc, searchContent, textSearch } from "./search.ts";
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


// The indexing rule, case by case: handwriting is searched by its converted text only; a picture
// goes to search only for a region kept as a picture; unconverted ink gives nothing.
const INK = { blob: "ink-png", width: 120, height: 90 };
const region = (id: string, more: Partial<Region>): Region => ({ id, page: "p1", rect: { x: 0, y: 0, w: 10, h: 10 }, state: "converted", strokeIds: ["s1"], created: 0, changed: 0, ...more });

test("searchContent: typed text, converted handwriting by its text alone, a graph by its labels, a kept picture with its caption, unconverted ink nothing", () => {
  const cases: Array<[string, Parameters<typeof searchContent>[0], ReturnType<typeof searchContent>]> = [
    ["typed text block", { kind: "typed", blocks: [{ kind: "text", text: "hello" }] }, { text: "hello" }],
    ["empty typed section", { kind: "typed", blocks: [] }, null],
    ["ink section's reading", { kind: "reading", blocks: [{ kind: "math", latex: "E = mc^2", text: "energy" }] }, { text: "energy\nE = mc^2" }],
    ["ink section not read yet", { kind: "ink" }, null],
    ["region converted to text", { kind: "region", region: region("t", { image: INK, result: { kind: "text", text: "Momentum is conserved" } }) }, { text: "Momentum is conserved" }],
    ["region converted to LaTeX", { kind: "region", region: region("l", { image: INK, result: { kind: "latex", latex: "\\int_0^1 x\\,dx" } }) }, { text: "\\int_0^1 x\\,dx" }],
    ["region converted to Lean", { kind: "region", region: region("n", { image: INK, result: { kind: "lean", latex: "a+b=b+a", lean: { statement: "theorem t (a b : Nat) : a + b = b + a", checked: "not-run" } } }) }, { text: "a+b=b+a\ntheorem t (a b : Nat) : a + b = b + a" }],
    ["region converted to a graph", { kind: "region", region: region("g", { image: INK, result: { kind: "graph", graph: { nodes: [{ id: "a", label: "force" }, { id: "b", label: "mass" }], edges: [{ from: "a", to: "b", label: "depends on" }] } } }) }, { text: "force\nmass\ndepends on" }],
    ["region kept as a picture, with caption", { kind: "region", region: region("p", { title: "Free-body diagram", image: { blob: "photo", width: 8, height: 8 }, result: { kind: "image", note: "block on a slope" } }) }, { text: "Free-body diagram\nblock on a slope", image: "photo" }],
    ["region kept as a picture, no caption", { kind: "region", region: region("q", { image: { blob: "photo", width: 8, height: 8 }, result: { kind: "image" } }) }, { text: "", image: "photo" }],
    ["region not converted, picture stored", { kind: "region", region: region("u", { state: "failed", image: INK, error: "no" }) }, null],
    ["region not converted", { kind: "region", region: region("v", { state: "ink" }) }, null],
    ["region converted to empty text", { kind: "region", region: region("e", { image: INK, result: { kind: "text", text: "" } }) }, null],
  ];
  for (const [name, piece, want] of cases) expect([name, searchContent(piece)]).toEqual([name, want]);
});

test("regionDocs: no ink picture rides on any converted region; only a kept picture carries its key", () => {
  const docs = regionDocs("p1", [
    region("latex", { image: INK, result: { kind: "latex", latex: "x^2" } }),
    region("converting", { state: "converting", image: { blob: "new-ink", width: 1, height: 1 }, result: { kind: "text", text: "kept while converting" } }),
    region("photo", { image: { blob: "photo", width: 8, height: 8 }, result: { kind: "image" } }),
    region("raw", { state: "ink" }),
  ]);
  expect(docs).toEqual([
    { page: "p1", section: null, region: "latex", text: "x^2" },
    { page: "p1", section: null, region: "converting", text: "kept while converting" },
    { page: "p1", section: null, region: "photo", image: "photo", text: "" },
  ]);
  expect(docs.filter((d) => d.image !== undefined).map((d) => d.region)).toEqual(["photo"]);
});

test("a Lean region's note is searched without the server's own Lean status: the reader's words stay, the status is never a hit", () => {
  const region = {
    id: "r1", page: "p1", rect: { x: 0, y: 0, w: 1, h: 1 }, state: "converted" as const, strokeIds: [], created: 1, changed: 1,
    result: { kind: "lean" as const, latex: "2 + 2 = 4", lean: { statement: "theorem eq : 2 + 2 = 4", checked: "not-run" as const }, note: 'Read from a faint line. Lean did not check this: Lean is busy warming up. Try "Check again" in a minute.' },
  };
  const [doc] = regionDocs("p1", [region]);
  expect(doc?.text).toBe("2 + 2 = 4\ntheorem eq : 2 + 2 = 4\nRead from a faint line.");
  expect(textSearch(regionDocs("p1", [region]), "warming", 10)).toEqual([]);
  const only = { ...region, result: { ...region.result, note: "Lean did not check this: the math service is not ready." } };
  expect(regionDocs("p1", [only])[0]?.text).toBe("2 + 2 = 4\ntheorem eq : 2 + 2 = 4");
});
