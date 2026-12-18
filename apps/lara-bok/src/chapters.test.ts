import { describe, expect, test } from "bun:test";
import { findChapters } from "./chapters.ts";
import { estimateChapters, segments } from "./split.ts";

/** Made-up text that imitates pdftotext -layout output of a book, with every fault the finder met. */
const body = (tag: string): string[] => Array.from({ length: 20 }, (_, i) => "  Body line " + (i + 1) + " of " + tag + ", plain prose that goes on.");
const LAYOUT_BOOK = [
  "                         Contents",
  "",
  "    Preface                                   v",
  "    1. Pebbles                                3",
  "          1.1. Counting pebbles               3",
  "    Chapter 2 Stones .......................  9",
  "    Chapter 3 Boulders ..................... 15",
  "",
  "PART I Small Things",
  "PART II Big Things",
  "",
  "        Chapter 1                Map of Chapters",
  "        Chapter 2",
  "        Chapter 3",
  "        Chapter 4         §2.1 used in",
  "",
  "Preface. The chapter on knots has become Chapter 3 in order to make way for the",
  "new material on pebbles.",
  ...body("the preface"),
  "\f       Part I",
  "",
  "Small Things",
  "                                   CHAPTER 1",
  "",
  "",
  "                       Pebbles",
  "",
  "  Pebbles are counted, as promised in",
  "Chapter 2. It is also wise to count them twice.",
  "Chapter 1 showed that",
  "pebbles roll.",
  ...body("chapter one"),
  "\f12                     Pebbles",
  "CHAPTER 1",
  ...body("chapter one, page two"),
  "                                   CHAPTER 2",
  "",
  "                       Stones",
  ...body("chapter two"),
  "Chapter 7",
  "is where stones come back.",
  ...body("chapter two, page two"),
  "\f     Part II",
  "",
  "Big Things",
  "                                   CHAPTER 3",
  "                       Boulders",
  ...body("chapter three"),
  "                                  Solutions",
  "",
  "  Chapter 1 Exercises",
  " 1. An answer.",
  ...body("answers one"),
  "  Chapter 2",
  "",
  " 1. An answer.",
  ...body("answers two"),
  "  Chapter 3 Exercises",
  " 2. An answer.",
  ...body("answers three"),
  "                                  Index",
  "pebbles, 3",
].join("\n");

describe("findChapters on pdftotext -layout text", () => {
  const found = findChapters(LAYOUT_BOOK);

  test("finds each chapter once, in order, with its title from the same or the next line", () => {
    expect(found.chapters.map((c) => [c.number, c.title])).toEqual([[1, "Pebbles"], [2, "Stones"], [3, "Boulders"]]);
  });

  test("table of contents runs, figure lines, cross-references, repeats and skipped numbers are not chapters", () => {
    const lines = LAYOUT_BOOK.split("\n");
    for (const c of found.chapters) expect(lines[c.line]!.trim()).toMatch(/^CHAPTER \d$/u);
  });

  test("PART lines group chapters and are not chapters", () => {
    expect(found.chapters.map((c) => c.part)).toEqual(["Part I. Small Things", "Part I. Small Things", "Part II. Big Things"]);
    expect(found.parts.map((p) => p.label)).toEqual(["Part I. Small Things", "Part II. Big Things"]);
  });

  test("front matter and back matter are their own flagged sections; a solutions part ties answers to chapters", () => {
    expect(found.front).toMatchObject({ kind: "front", at: 0 });
    expect(found.back.map((b) => [b.kind, b.label, b.solutions])).toEqual([["back", "Solutions", true], ["back", "Index", false]]);
    expect(found.back[0]!.answers!.map((a) => a.chapter)).toEqual([1, 2, 3]);
  });

  test("a chapter line inside a sentence is refused: text before it, or a lower-case word after it", () => {
    const text = ["Intro.", "As Chapter 2 shows, x.", "Chapter 1 are summarized below.", "Chapter 1", "proclaimed that all is sets.", "Chapter 1 Sets", "Body."].join("\n");
    expect(findChapters(text).chapters.map((c) => [c.number, c.title, c.line])).toEqual([[1, "Sets", 5]]);
  });
});

describe("segments and the chapter estimate use the strict finder", () => {
  test("plain text: only true chapter headings cut chapters; back matter is labelled", () => {
    const chapters = [...new Set(segments(LAYOUT_BOOK).map((s) => s.chapter))];
    expect(chapters).toEqual([undefined, "CHAPTER 1. Pebbles", "CHAPTER 2. Stones", "CHAPTER 3. Boulders", "Solutions", "Index"]);
    const solutions = segments(LAYOUT_BOOK).filter((s) => s.chapter === "Solutions").map((s) => s.section);
    expect(solutions).toEqual(["Chapter 1 Exercises", "Chapter 2", "Chapter 3 Exercises"]);
    expect(segments(LAYOUT_BOOK).find((s) => s.chapter === "Solutions")!.matter).toBe("back");
  });

  test("the estimate counts chapters only, and names its rule", () => {
    const e = estimateChapters(LAYOUT_BOOK);
    expect(e.count).toBe(3);
    expect(e.rule).toContain("Chapter n");
    expect(estimateChapters("# Chapter 1. A\n\nx\n\n# Chapter 2. B\n\ny\n")).toMatchObject({ count: 2 });
  });
});
