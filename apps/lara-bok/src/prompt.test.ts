import { describe, expect, test } from "bun:test";
import { systemPrompt, windowMessage } from "./prompt.ts";
import { calcSource } from "./sample.test-support.ts";

describe("systemPrompt", () => {
  test("forbids invented content and asks for the book's notation", () => {
    const p = systemPrompt(calcSource(), 8);
    expect(p).toContain("Do not add a concept, a link, a problem or an answer that the window does not state");
    expect(p).toContain("book's own notation");
    expect(p).toContain("may keep its wording");
  });

  test("a source that may not be shared gets paraphrase only, with the run limit", () => {
    const p = systemPrompt(calcSource({ licence: "owned-private", redistributable: false }), 5);
    expect(p).toContain("short paraphrase");
    expect(p).toContain("Never copy more than 5 words in a row");
    expect(p).not.toContain("may keep its wording");
  });
});

describe("windowMessage", () => {
  test("names the place and fences the text", () => {
    const m = windowMessage(calcSource(), { index: 0, text: "Body.", span: { chapter: "C1", section: "S1", start: 0, end: 5, pages: { from: 3, to: 4 } } }, "");
    expect(m).toContain("Window 1 (C1 / S1, pages 3-4).");
    expect(m).toContain("Concepts seen so far: none.");
    expect(m).toContain("<<<\nBody.\n>>>");
  });
});
