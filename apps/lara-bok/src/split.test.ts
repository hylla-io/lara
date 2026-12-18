import { describe, expect, test } from "bun:test";
import { pageMarkers, segments, splitBook } from "./split.ts";

const fixture = await Bun.file(new URL("../fixtures/limits-and-derivatives.md", import.meta.url)).text();

describe("segments", () => {
  test("Markdown headings make chapters and sections; a heading-only chapter line is dropped", () => {
    const segs = segments(fixture);
    expect(segs.map((s) => [s.chapter, s.section])).toEqual([
      ["Chapter 1. Limits", "1.1 Approaching a value"],
      ["Chapter 1. Limits", "1.2 One-sided limits"],
      ["Chapter 1. Limits", "1.3 Continuity"],
      ["Chapter 2. Derivatives", "2.1 The difference quotient"],
      ["Chapter 2. Derivatives", "2.2 The derivative"],
      ["Chapter 2. Derivatives", "2.3 Differentiable means continuous"],
    ]);
  });

  test("plain-text headings are read too", () => {
    const text = "Preface words.\nChapter 3 Series\nIntro.\n3.1 Geometric series\nSum it.\n";
    expect(segments(text).map((s) => [s.chapter, s.section])).toEqual([
      [undefined, undefined],
      ["Chapter 3 Series", undefined],
      ["Chapter 3 Series", "3.1 Geometric series"],
    ]);
  });
});

describe("pageMarkers", () => {
  test("reads each marker form alone on its line", () => {
    const text = "<!-- page 4 -->\nx\n[page 5]\n[[page 6]]\n-- page 7 --\nsee page 9 here\n";
    expect(pageMarkers(text).map((m) => m.page)).toEqual([4, 5, 6, 7]);
  });
});

describe("splitBook", () => {
  test("windows of the fixture carry chapter, section, character range and pages", () => {
    const ws = splitBook(fixture);
    expect(ws).toHaveLength(6);
    expect(ws[0]!.span).toMatchObject({ chapter: "Chapter 1. Limits", section: "1.1 Approaching a value", pages: { from: 1, to: 1 } });
    expect(ws[1]!.span.pages).toEqual({ from: 1, to: 2 });
    expect(ws[4]!.span.pages).toEqual({ from: 3, to: 4 });
    for (const w of ws) expect(fixture.slice(w.span.start, w.span.end)).toBe(w.text);
  });

  test("a long section becomes bounded windows that overlap and cover all of it", () => {
    const para = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const text = `## S\n${para}\n\n${para}\n`;
    const ws = splitBook(text, { maxChars: 300, overlapChars: 50 });
    expect(ws.length).toBeGreaterThan(2);
    for (const w of ws) expect(w.text.length).toBeLessThanOrEqual(300);
    for (let i = 1; i < ws.length; i++) {
      expect(ws[i]!.span.start).toBeLessThan(ws[i - 1]!.span.end);
      expect(ws[i]!.span.start).toBeGreaterThan(ws[i - 1]!.span.start);
    }
    expect(ws.at(-1)!.span.end).toBe(text.length);
    expect(ws.every((w) => w.span.section === "S")).toBe(true);
  });

  test("no pages when the text has no page markers", () => {
    expect(splitBook("# A\nSome text.\n")[0]!.span.pages).toBeUndefined();
  });

  test("refuses an overlap of half a window or more", () => {
    expect(() => splitBook("x", { maxChars: 200, overlapChars: 100 })).toThrow();
  });
});
