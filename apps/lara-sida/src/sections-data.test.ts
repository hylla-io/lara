import { expect, test } from "bun:test";
import type { ReadingRecord } from "./api.ts";
import {
  addBody, blockRuns, blocksFromReading, blocksOf, cleanSettings, hitHref, moveOrder, oneInkSection, orderAt, parseSearch, parseSectionReply, parseSections,
  patchBody, readingText, removePath, replacementFor, searchPath, searchSummary, type Section, sectionReadings, sectionsFailure, sorted, sourceOf, surfaceStrokeIds,
} from "./sections-data.ts";

const ids = (l: readonly Section[]): string[] => l.map((s) => s.id);

/** Sections as lara-server's GET /api/sections answers (apps/lara-server/src/sections.ts, toSection). */
const reply = {
  page: "p1",
  sections: [
    { id: "all-ink", page: "p1", order: "V", kind: "ink", ink: { strokeIds: ["s1", "s2"], readingId: "r1" }, show: { as: "typed" }, created: 1, updated: 2 },
    { id: "t1", page: "p1", order: "k", kind: "text", text: { blocks: [{ kind: "text", text: "Area is ", highlights: [{ from: 0, to: 4, mark: "key" }] }, { kind: "math", latex: "\\pi r^2" }] }, show: { as: "hand", hand: { clean: 0.5, spelling: "corrected", seed: 7 } }, created: 1, updated: 1 },
    { id: "x1", page: "p1", order: "s", kind: "explainer", explainer: { style: "atlas", blocks: [{ kind: "text", text: "Why" }] }, show: { as: "typed" }, created: 1, updated: 1 },
    { id: "t1", page: "p1", order: "z", kind: "text", text: { blocks: [] }, show: { as: "typed" } },
    { id: "bad id!", order: "a", kind: "ink" },
    { id: "v1", order: "b", kind: "video" },
  ],
};

test("GET /api/sections, as the server answers it, keeps each kind's content and its show", () => {
  const got = parseSections(JSON.parse(JSON.stringify(reply)))!;
  expect(ids(got)).toEqual(["all-ink", "t1", "x1"]);
  expect(got[0]).toEqual({ id: "all-ink", order: "V", kind: "ink", implicit: false, strokeIds: ["s1", "s2"], readingId: "r1", blocks: [], show: { as: "typed" } });
  expect(got[1]!.blocks).toEqual(reply.sections[1]!.text!.blocks as never);
  expect(got[1]!.show).toEqual({ as: "hand", hand: { clean: 0.5, spelling: "corrected", seed: 7 } });
  expect(got[2]!.style).toBe("atlas");
  expect(parseSections({ nope: 1 })).toBeUndefined();
  expect(parseSectionReply({ section: reply.sections[2] })!.id).toBe("x1");
  expect(oneInkSection()[0]!.implicit).toBe(true);
});

test("the bodies the server reads: an add with its content, a patch of one field, a remove by path", () => {
  const s = parseSections(reply)![1]!;
  expect(JSON.parse(addBody("p1", s))).toEqual({ page: "p1", section: { id: "t1", order: "k", kind: "text", text: { blocks: s.blocks }, show: s.show } });
  expect(JSON.parse(patchBody("p1", { order: "m" }))).toEqual({ page: "p1", patch: { order: "m" } });
  expect(JSON.parse(patchBody("p1", { content: { ...parseSections(reply)![0]!, strokeIds: ["s3"] } }))).toEqual({ page: "p1", patch: { ink: { strokeIds: ["s3"], readingId: "r1" } } });
  expect(JSON.parse(patchBody("p1", { show: { as: "typed" } }))).toEqual({ page: "p1", patch: { show: { as: "typed" } } });
  expect(removePath("p1", "t.1")).toBe("/api/sections/t.1?page=p1");
});

test("order keys put a new section above or below and move one, with no renumbering", () => {
  const l = sorted(parseSections(reply)!);
  expect(ids(l)).toEqual(["all-ink", "t1", "x1"]);
  const above = orderAt(l, 1, "above");
  const below = orderAt(l, 1, "below");
  const end = orderAt(l, 99, "below");
  expect(above > "V" && above < "k").toBe(true);
  expect(below > "k" && below < "s").toBe(true);
  expect(end > "s").toBe(true);
  const up = moveOrder(l, "x1", -1)!;
  expect(up > "V" && up < "k").toBe(true);
  const down = moveOrder(l, "all-ink", 1)!;
  expect(down > "k" && down < "s").toBe(true);
  expect(moveOrder(l, "all-ink", -1)).toBeUndefined();
  expect(moveOrder(l, "x1", 1)).toBeUndefined();
});

test("a kind change is a new section just after the old one, carrying what fits", () => {
  const l = sorted(parseSections(reply)!);
  const fromText = replacementFor(l, "t1", "explainer", "n1")!;
  expect(fromText.kind).toBe("explainer");
  expect(fromText.blocks).toEqual(l[1]!.blocks);
  expect(fromText.order > "k" && fromText.order < "s").toBe(true);
  const fromInk = replacementFor(l, "all-ink", "text", "n2", [{ kind: "text", text: "read" }])!;
  expect(fromInk.blocks).toEqual([{ kind: "text", text: "read" }]);
  expect(replacementFor(l, "t1", "ink", "n3")!.blocks).toEqual([]);
  expect(replacementFor(l, "t1", "text", "n4")).toBeUndefined();
});

test("the edited string and the blocks go back and forth, highlights and math included", () => {
  const blocks = parseSections(reply)![1]!.blocks;
  const src = sourceOf(blocks);
  expect(src).toEqual({ text: "Area is $\\pi r^2$", spans: [{ start: 0, end: 4 }] });
  expect(blocksOf(src.text, src.spans)).toEqual(blocks as never);
  expect(blocksOf("x $a$ y", [{ start: 2, end: 7 }])).toEqual([
    { kind: "text", text: "x " },
    { kind: "math", latex: "a", highlights: [{ from: 0, to: 1, mark: "key" }] },
    { kind: "text", text: " y", highlights: [{ from: 0, to: 2, mark: "key" }] },
  ]);
  expect(blocksOf("costs $5 only", [])).toEqual([{ kind: "text", text: "costs $5 only" }]);
  expect(blockRuns(blocks)).toEqual([
    { text: "Area", math: false, highlight: true },
    { text: " is ", math: false, highlight: false },
    { text: "\\pi r^2", math: true, highlight: false },
  ]);
});

const record = (id: string, strokeIds: string[], blocks: { kind: "text" | "math" | "figure"; text?: string; latex?: string }[], corrected?: { kind: "text"; text: string }[]): ReadingRecord => ({
  id, page: "p1", strokeIds, box: { x: 0, y: 0, w: 1, h: 1 }, time: 0,
  reading: { version: 1, blocks: blocks.map((b) => ({ ...b, doubt: 0, doubts: [] })), usage: {} as never, model: "m" },
  ...(corrected ? { corrected: { blocks: corrected.map((b) => ({ ...b, doubt: 0, doubts: [] })) } } : {}),
});

test("an ink section's readings and its text in my hand: as written, or as corrected when the person corrected it", () => {
  const records = [record("r1", ["s1"], [{ kind: "text", text: "teh cat" }, { kind: "figure" }, { kind: "math", latex: "x^2" }], [{ kind: "text", text: "the cat" }]), record("r2", ["s9"], [{ kind: "text", text: "sat" }])];
  const ink = parseSections(reply)![0]!;
  expect(sectionReadings(ink, records).map((r) => r.id)).toEqual(["r1"]);
  expect(sectionReadings({ ...ink, implicit: true }, records).map((r) => r.id)).toEqual(["r1", "r2"]);
  expect(readingText(records, "as-written")).toBe("teh cat\nx^2\nsat");
  expect(readingText(records, "corrected")).toBe("the cat\nsat");
  expect(blocksFromReading(records[0]!.reading.blocks)).toEqual([{ kind: "text", text: "teh cat" }, { kind: "math", latex: "x^2" }]);
});

test("the surface's ink section holds every visible stroke no other ink section holds", () => {
  const l = [...parseSections(reply)!, { ...oneInkSection()[0]!, id: "ink-2", implicit: false, strokeIds: ["s2"] }];
  expect(surfaceStrokeIds(l, "all-ink", ["s1", "s2", "s3"])).toEqual(["s1", "s3"]);
});

test("how clean: 0 keeps the hand's own looseness, 1 writes the ideal letters", () => {
  expect(cleanSettings({ jitterScale: 1.4 }, 0)).toEqual({ jitterScale: 1.4 });
  expect(cleanSettings({ jitterScale: 1.4 }, 1)).toEqual({ jitterScale: 0 });
  expect(cleanSettings({ jitterScale: 2 }, 0.25)).toEqual({ jitterScale: 1.5 });
  expect(cleanSettings({ jitterScale: 1 }, Number.NaN)).toEqual({ jitterScale: 1 });
});

test("search, as the server answers: each hit opens at its section; plain words for the outcome and a missing route", () => {
  const hits = parseSearch({ hits: [{ page: "p2", section: "t1", snippet: "a  typed\nword", score: 3 }, { page: "../etc", section: null, snippet: "x", score: 1 }, { page: "p3", section: null, reading: "r1", snippet: "from a reading", score: 1 }] });
  expect(hits).toEqual([{ page: "p2", section: "t1", snippet: "a typed word" }, { page: "p3", snippet: "from a reading" }]);
  expect(hitHref(hits[0]!)).toBe("/?page=p2#section-t1");
  expect(hitHref(hits[1]!)).toBe("/?page=p3");
  expect(searchPath("  x&y ")).toBe("/api/search?q=x%26y");
  expect(searchSummary("cat", 0)).toBe("Nothing found for “cat”.");
  expect(searchSummary("cat", 1)).toBe("1 place found for “cat”.");
  expect(sectionsFailure(404, "load")).toBe("This server does not keep sections yet, so this page is one ink section.");
  expect(sectionsFailure(404, "search")).toBe("This server cannot search yet.");
  expect(sectionsFailure(409, "save", "the page already has a section t1")).toBe("Not saved (the server answered 409: the page already has a section t1).");
});
