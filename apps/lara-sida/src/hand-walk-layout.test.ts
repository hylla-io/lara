import { expect, test } from "bun:test";
import { DEFAULT_METRICS } from "handstil";
import { controlsSide, walkGuides, walkXHeight } from "./hand-walk-layout.ts";

test("a short word is written large, a long line smaller, never below 16 px", () => {
  const word = walkXHeight(1180, 820, "jump");
  const line = walkXHeight(1180, 820, "jumps over the lazy dog");
  expect(word).toBe(96);
  expect(line).toBeLessThan(word);
  expect(line).toBeGreaterThanOrEqual(40);
  expect(walkXHeight(390, 844, "jumps over the lazy dog")).toBe(22);
  expect(walkXHeight(200, 300, "a very long line of writing indeed, longer still")).toBe(16);
});

test("the lines keep the hand's proportions", () => {
  const g = walkGuides(1000, 50);
  expect(g.baseline).toBe(530);
  expect(g.baseline - g.xLine).toBe(50);
  expect((g.baseline - g.capLine) / (g.baseline - g.xLine)).toBeCloseTo(DEFAULT_METRICS.capHeight / DEFAULT_METRICS.xHeight);
  expect(g.descender).toBeGreaterThan(g.baseline);
});

test("controls away from the writing hand", () => {
  expect(controlsSide("right")).toBe("left");
  expect(controlsSide("left")).toBe("right");
});
