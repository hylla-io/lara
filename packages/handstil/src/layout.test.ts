import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { HandError } from "./form.ts";
import { fitText, normaliseText } from "./layout.ts";
import { strokePath } from "./linje.ts";

const TEXT = "Fresh lemon and ginger, pressed by hand this morning";

function inkBounds(strokes: Parameters<typeof strokePath>[0][]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) for (const q of s.samples) {
    minX = Math.min(minX, q.x);
    minY = Math.min(minY, q.y);
    maxX = Math.max(maxX, q.x);
    maxY = Math.max(maxY, q.y);
  }
  return { minX, minY, maxX, maxY };
}

describe("fitText", () => {
  test("the writing stays inside the box it was fitted to", () => {
    for (const seed of [1, 2, 3]) {
      for (const align of ["left", "center", "right"] as const) {
        const f = fitText(TEXT, BUILTIN_HAND, { width: 400, height: 180, align, minSize: 8, maxSize: 120, seed });
        expect(f.fits).toBe(true);
        const b = inkBounds([...f.strokes]);
        expect(b.minX).toBeGreaterThanOrEqual(0);
        expect(b.maxX).toBeLessThanOrEqual(400);
        expect(b.minY).toBeGreaterThanOrEqual(0);
        expect(b.maxY).toBeLessThanOrEqual(180);
        expect(f.lines.join(" ")).toBe(TEXT);
      }
    }
  });

  test("it fills the box: a little larger and it would not fit", () => {
    const opts = { width: 400, height: 180, minSize: 8, maxSize: 120, seed: 4 };
    const f = fitText(TEXT, BUILTIN_HAND, opts);
    expect(f.size).toBeLessThan(120);
    const bigger = fitText(TEXT, BUILTIN_HAND, { ...opts, minSize: f.size * 1.02, maxSize: f.size * 1.02 });
    expect(bigger.fits).toBe(false);
  });

  test("a wider box gives a size at least as large", () => {
    const sizes = [200, 300, 500].map((width) => fitText(TEXT, BUILTIN_HAND, { width, height: 200, minSize: 4, maxSize: 200, seed: 1 }).size);
    expect(sizes[1]!).toBeGreaterThanOrEqual(sizes[0]!);
    expect(sizes[2]!).toBeGreaterThanOrEqual(sizes[1]!);
  });

  test("maxLines bounds the line count, and the line widths are measured for the seed", () => {
    const f = fitText(TEXT, BUILTIN_HAND, { width: 600, maxLines: 2, minSize: 4, maxSize: 200, seed: 9 });
    expect(f.lines.length).toBeLessThanOrEqual(2);
    const b = inkBounds([...f.strokes]);
    expect(b.maxX).toBeLessThanOrEqual(600);
    // Without maxLines and height, the size is the largest the width allows, so some line runs near the edge.
    expect(b.maxX).toBeGreaterThan(600 * 0.8);
  });

  test("right alignment puts every line's ink near the right edge", () => {
    const f = fitText("one\ntwo words\nthree", BUILTIN_HAND, { width: 300, align: "right", minSize: 4, maxSize: 40, seed: 2 });
    for (let line = 0; line < 3; line++) {
      const boxes = f.boxes.filter((b) => b.ink && Math.abs(b.baseline - f.boxes.find((x) => x.char !== "\n")!.baseline - line * f.size * BUILTIN_HAND.settings.lineHeight) < 1e-6);
      const right = Math.max(...boxes.map((b) => b.ink!.maxX));
      expect(right).toBeGreaterThan(300 - 0.15 * f.size);
      expect(right).toBeLessThanOrEqual(300);
    }
  });

  test("a box too small even at minSize says so and still writes", () => {
    const f = fitText("unbreakable", BUILTIN_HAND, { width: 20, minSize: 10, maxSize: 20, seed: 1 });
    expect(f.fits).toBe(false);
    expect(f.size).toBe(10);
    expect(f.strokes.length).toBeGreaterThan(0);
  });

  test("the same seed gives the same layout, and the SVG is titled", () => {
    const a = fitText(TEXT, BUILTIN_HAND, { width: 300, minSize: 4, maxSize: 60, seed: 5 });
    expect(fitText(TEXT, BUILTIN_HAND, { width: 300, minSize: 4, maxSize: 60, seed: 5 })).toEqual(a);
    expect(a.svg).toContain(`<title id="handstil-title">${TEXT}</title>`);
    expect(a.svg).toContain(`viewBox="0 0 300 `);
  });

  test("runs of spaces collapse, and bad options are refused", () => {
    expect(normaliseText("  a   b \n c ")).toBe("a b\nc");
    const base = { width: 100, minSize: 4, maxSize: 20, seed: 1 };
    expect(() => fitText("a", BUILTIN_HAND, { ...base, width: -1 })).toThrow(HandError);
    expect(() => fitText("a", BUILTIN_HAND, { ...base, maxSize: 2 })).toThrow(HandError);
    expect(() => fitText("a", BUILTIN_HAND, { ...base, maxLines: 0 })).toThrow(HandError);
    expect(() => fitText("a", BUILTIN_HAND, { ...base, align: "justify" as "left" })).toThrow(HandError);
  });
});
