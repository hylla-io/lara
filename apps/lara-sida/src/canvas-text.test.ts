import { expect, test } from "bun:test";
import { isTextBlock, textBlockRect, textBlockResult, textRuns, toggleHighlight, unmarked } from "./canvas-text.ts";

test("runs: plain, highlighted and math; the marks are not shown", () => {
  expect(textRuns("The area is ==$\\pi r^2$ always== here")).toEqual([
    { text: "The area is ", math: false, highlight: false },
    { text: "\\pi r^2", math: true, highlight: true },
    { text: " always", math: false, highlight: true },
    { text: " here", math: false, highlight: false },
  ]);
  expect(textRuns("")).toEqual([]);
});

test("an odd == stays as typed, a lone $ is text, and == inside math is math", () => {
  expect(textRuns("a == b")).toEqual([{ text: "a == b", math: false, highlight: false }]);
  expect(textRuns("costs $5 now")).toEqual([{ text: "costs $5 now", math: false, highlight: false }]);
  expect(textRuns("$a==b$")).toEqual([{ text: "a==b", math: true, highlight: false }]);
});

test("highlight wraps the selection and keeps it over the same words", () => {
  const s = "find the key word";
  const h = toggleHighlight(s, 9, 12);
  expect(h).toEqual({ text: "find the ==key== word", start: 11, end: 14 });
  expect(h.text.slice(h.start, h.end)).toBe("key");
});

test("highlight again inside a highlight takes it off", () => {
  expect(toggleHighlight("find the ==key== word", 11, 14)).toEqual({ text: "find the key word", start: 9, end: 12 });
});

test("a selection that cuts into math or another highlight grows to hold it, and highlights join", () => {
  expect(toggleHighlight("so $x+1$ is", 0, 5).text).toBe("==so $x+1$== is");
  expect(toggleHighlight("a ==b== c d", 6, 11).text).toBe("a ==b c d==");
  expect(toggleHighlight("abc", 1, 1)).toEqual({ text: "abc", start: 1, end: 1 });
});

test("a text block is a region with no ink and a text result; its rect is the same size on screen at any zoom", () => {
  expect(isTextBlock({ strokeIds: [], result: { kind: "text", text: "x" } })).toBe(true);
  expect(isTextBlock({ strokeIds: ["s"], result: { kind: "text", text: "x" } })).toBe(false);
  expect(isTextBlock({ strokeIds: [] })).toBe(false);
  expect(textBlockRect({ x: 10, y: 20 }, 2)).toEqual({ x: 10, y: 20, w: 180, h: 48 });
  expect(textBlockResult("x".repeat(30_000)).text?.length).toBe(20_000);
  expect(unmarked("a ==b $c$== d")).toBe("a b $c$ d");
});
