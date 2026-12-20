import { expect, test } from "bun:test";
import { BUILTIN_HAND, createGlyphSource, type Hand } from "handstil";
import { roughGlyphs } from "kvot";
import { kvotGlyphs, mathInHand, penLine } from "./hand-math.ts";

const ys = (strokes: readonly { samples: readonly { y: number }[] }[]): number[] => strokes.flatMap((s) => s.samples.map((q) => q.y));

test("the kvot source measures with the hand where it has the symbol, roughly where not", () => {
  const hand = createGlyphSource({ hand: BUILTIN_HAND, seed: 1 });
  const g = kvotGlyphs(hand);
  const style = { font: "italic", size: "text" } as const;
  expect(g.measure("x", style)).toEqual(hand.measure("x", { size: 1 }));
  expect(hand.has("ℵ")).toBe(false);
  expect(g.measure("ℵ", style)).toEqual(roughGlyphs.measure("ℵ", style));
});

test("a fraction puts the numerator above the bar and the denominator below it", () => {
  const m = mathInHand({ latex: "\\frac{1}{2}", hand: BUILTIN_HAND, seed: 7, em: 40 });
  const bar = m.strokes.find((s) => s.meta.id.startsWith("r"))!;
  const barY = bar.samples[0]!.y;
  const glyphs = m.strokes.filter((s) => s !== bar);
  expect(glyphs.length).toBeGreaterThan(1);
  const above = glyphs.filter((s) => Math.max(...ys([s])) < barY);
  const below = glyphs.filter((s) => Math.min(...ys([s])) > barY);
  expect(above.length).toBeGreaterThan(0);
  expect(below.length).toBeGreaterThan(0);
  expect(above.length + below.length).toBe(glyphs.length);
});

test("a power is raised and smaller; a root gets a pen sign; the same seed draws the same strokes", () => {
  const base = mathInHand({ latex: "x", hand: BUILTIN_HAND, seed: 3, em: 40 });
  const pow = mathInHand({ latex: "x^{2}", hand: BUILTIN_HAND, seed: 3, em: 40 });
  expect(pow.height).toBeGreaterThan(base.height);
  const root = mathInHand({ latex: "\\sqrt{x}", hand: BUILTIN_HAND, seed: 3, em: 40 });
  expect(root.strokes.some((s) => s.meta.id.startsWith("q"))).toBe(true);
  const again = mathInHand({ latex: "x^{2}", hand: BUILTIN_HAND, seed: 3, em: 40 });
  expect(JSON.stringify(again.strokes)).toBe(JSON.stringify(pow.strokes));
  const other = mathInHand({ latex: "x^{2}", hand: BUILTIN_HAND, seed: 4, em: 40 });
  expect(JSON.stringify(other.strokes)).not.toBe(JSON.stringify(pow.strokes));
});

test("a symbol the hand lacks stays as text at its place", () => {
  const m = mathInHand({ latex: "\\aleph + 1", hand: BUILTIN_HAND, seed: 1, em: 30 });
  expect(m.missing).toEqual(["ℵ"]);
  expect(m.texts.map((t) => t.text)).toEqual(["ℵ"]);
  expect(m.strokes.length).toBeGreaterThan(0);
});

test("a pen line starts and ends where it is asked to", () => {
  const s = penLine([{ x: 0, y: 0 }, { x: 10, y: 0 }], { id: "l", seed: 1, width: 2, wobble: 0.5 });
  expect(s.samples[0]).toMatchObject({ x: 0, y: 0 });
  expect(s.samples.at(-1)).toMatchObject({ x: 10, y: 0 });
  expect(s.samples.every((q, i) => i === 0 || q.t > s.samples[i - 1]!.t)).toBe(true);
});

test("a maths x is drawn in its maths shape; a symbol without one keeps its text shape", () => {
  const x = BUILTIN_HAND.glyphs.x![0]!;
  const mathX = { ...x, paths: x.paths.map((p) => p.map((q) => ({ ...q, x: q.x + 0.2 }))) };
  const hand: Hand = { ...BUILTIN_HAND, glyphs: { ...BUILTIN_HAND.glyphs, "math:x": [mathX] } };
  const xs = (h: Hand) => mathInHand({ latex: "x+y", hand: h, seed: 1, em: 40 }).strokes.map((s) => s.samples[0]!.x);
  const plain = xs(BUILTIN_HAND);
  const own = xs(hand);
  expect(own[0]).not.toBe(plain[0]);
  expect(own.length).toBe(plain.length);
  // The text x is untouched by the maths one.
  expect(hand.glyphs.x).toBe(BUILTIN_HAND.glyphs.x!);
});
