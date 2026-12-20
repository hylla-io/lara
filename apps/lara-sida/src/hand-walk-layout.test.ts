import { expect, test } from "bun:test";
import { DEFAULT_METRICS } from "handstil";
import type { Stroke } from "linje";
import { CHAR_ADVANCE, controlsSide, FEW_WORDS, LINE_PITCH, lineOf, lineWidthFor, MAX_LINE_CHARS, promptLineWidth, strokesByLine, walkLines, wrapWords } from "./hand-walk-layout.ts";
import { WALK_X_HEIGHT } from "./hand-surface.ts";

const X = WALK_X_HEIGHT;
const stroke = (id: string, pts: readonly [number, number][]): Stroke => ({ meta: { id, tool: "pen", color: "#000", baseWidth: 2, seed: 1, device: "pencil" }, samples: pts.map(([x, y], i) => ({ x, y, t: i, pressure: 0.5 })) });

test("words wrap at spaces; a word longer than a line has a line of its own", () => {
  expect(wrapWords("the quick brown fox", 9)).toEqual(["the quick", "brown fox"]);
  expect(wrapWords("the quick brown fox", 40)).toEqual(["the quick brown fox"]);
  expect(wrapWords("a extraordinarily b", 5)).toEqual(["a", "extraordinarily", "b"]);
  expect(wrapWords("", 5)).toEqual([""]);
});

test("a line's width follows the visible width at the zoom, within its bounds", () => {
  const ipad = lineWidthFor(1180, 1, X);
  const chars = (w: number): number => Math.floor(w / (X * CHAR_ADVANCE));
  expect(chars(ipad)).toBe(Math.min(MAX_LINE_CHARS, Math.floor((1180 - 92) / (X * CHAR_ADVANCE))));
  // Zoomed in twice as far, a line holds about half as many letters.
  expect(lineWidthFor(1180, 2, X)).toBeLessThan(ipad * 0.55);
  expect(chars(lineWidthFor(390, 1, X))).toBe(9);
  expect(chars(lineWidthFor(100, 4, X))).toBe(6);
  for (let n = 6; n <= MAX_LINE_CHARS; n++) expect(chars(lineWidthFor(92 + n * X * CHAR_ADVANCE + 1, 1, X))).toBe(n);
});

test("a short prompt is one ruled line on a phone and on an iPad, however big the writing; a long one still wraps", () => {
  const cases: [string, number, number][] = [
    ["phone", 390, 1],
    ["phone, big writing", 390, 3.35],
    ["iPad", 1180, 1],
    ["iPad, big writing", 1180, 3.35],
  ];
  for (const [where, w, zoom] of cases) {
    const lines = walkLines("Limits come first.", promptLineWidth("Limits come first.", w, zoom, X), X);
    expect([where, lines.map((l) => l.text)]).toEqual([where, ["Limits come first."]]);
  }
  expect(FEW_WORDS).toBe(3);
  // More words wrap, but two stand side by side on every line: never one word to a line.
  const four = walkLines("the quick brown fox", promptLineWidth("the quick brown fox", 390, 1, X), X);
  expect(four.map((l) => l.text)).toEqual(["the quick", "brown fox"]);
  const long = "the quick brown fox jumps over the lazy dog";
  const big = walkLines(long, promptLineWidth(long, 1180, 3.35, X), X);
  expect(big.length).toBeGreaterThan(1);
  // Every line but the last (which takes what is left) holds two words or more.
  expect(big.slice(0, -1).every((l) => l.text.includes(" "))).toBe(true);
  // A long word gets its neighbour beside it too.
  expect(walkLines("a extraordinarily b c", promptLineWidth("a extraordinarily b c", 390, 4, X), X).map((l) => l.text)).toEqual(["a extraordinarily", "b c"]);
  // A short prompt that fits anyway keeps the width the screen gives.
  expect(promptLineWidth("the", 1180, 1, X)).toBe(lineWidthFor(1180, 1, X));
});

test("a long prompt is ruled over several lines, each with the hand's proportions", () => {
  const lines = walkLines("jumps over the lazy dog", lineWidthFor(390, 1, X), X);
  expect(lines.map((l) => l.text)).toEqual(["jumps", "over the", "lazy dog"]);
  lines.forEach((l, i) => {
    expect(l.baseline).toBeCloseTo(i * LINE_PITCH * X, 1);
    expect(l.baseline - l.xLine).toBeCloseTo(X, 6);
    expect((l.baseline - l.capLine) / X).toBeCloseTo(DEFAULT_METRICS.capHeight / DEFAULT_METRICS.xHeight);
    expect(l.descender).toBeGreaterThan(l.baseline);
  });
  // A line's tails do not reach the next line's capitals.
  expect(lines[0]!.descender).toBeLessThan(lines[1]!.capLine);
});

test("each stroke goes back to the line it was written on, tails and dots too", () => {
  const lines = walkLines("aa bb cc", (X * CHAR_ADVANCE) * 3, X);
  expect(lines.length).toBe(3);
  const onLine = (i: number, id: string) => stroke(id, [[10, lines[i]!.baseline - X], [12, lines[i]!.baseline]]);
  const tail = stroke("g", [[30, lines[0]!.baseline - X], [30, lines[0]!.descender]]);
  const dot = stroke("dot", [[50, lines[2]!.capLine], [50.5, lines[2]!.capLine]]);
  expect(lineOf(tail, lines)).toBe(0);
  expect(lineOf(dot, lines)).toBe(2);
  const by = strokesByLine([onLine(1, "a"), tail, dot, onLine(0, "b")], lines);
  expect(by.map((l) => l.map((s) => s.meta.id))).toEqual([["g", "b"], ["a"], ["dot"]]);
});

test("controls away from the writing hand", () => {
  expect(controlsSide("right")).toBe("left");
  expect(controlsSide("left")).toBe("right");
});
