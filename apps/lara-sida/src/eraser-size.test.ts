import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import { clampEraserPt, ERASER_PT, eraseAlong, eraserPx, eraserRadius, fractionOf, keySize, parseEraserPt, ptAt, ptShort, ptWords } from "./eraser-size.ts";
import { PX_PER_PT } from "./hand-surface.ts";

const line = (id: string, y: number): Stroke => ({ meta: { id, tool: "pen", color: "#000", baseWidth: 2, seed: 1, device: "pencil" }, samples: [0, 50, 100].map((x, i) => ({ x, y, t: i, pressure: 0.5 })) });

test("a size is any point size in range, to the half point", () => {
  expect(clampEraserPt(13.26)).toBe(13.5);
  expect(clampEraserPt(0)).toBe(ERASER_PT.min);
  expect(parseEraserPt(200)).toBe(ERASER_PT.max);
  expect(parseEraserPt(undefined)).toBe(ERASER_PT.start);
  expect(ptShort(14)).toBe("14 pt");
  expect(ptWords(12.5)).toBe("12.5 points");
});

test("the slider gives the small sizes most of its length, and maps back", () => {
  expect(ptAt(0)).toBe(ERASER_PT.min);
  expect(ptAt(1)).toBe(ERASER_PT.max);
  expect(ptAt(0.5)).toBeLessThan((ERASER_PT.min + ERASER_PT.max) / 2);
  for (const pt of [2, 10, 14, 33.5, 72]) expect(ptAt(fractionOf(pt))).toBeCloseTo(pt, 0);
  expect(keySize("ArrowUp", 14)).toBe(14.5);
  expect(keySize("PageDown", 14)).toBe(9);
  expect(keySize("End", 14)).toBe(ERASER_PT.max);
  expect(keySize("a", 14)).toBeNull();
});

test("the circle is its size on the glass at any zoom: smaller on the page when zoomed in", () => {
  expect(eraserPx(72)).toBeCloseTo(72 * PX_PER_PT, 6);
  expect(eraserRadius(20, 1)).toBeCloseTo(eraserPx(20) / 2, 6);
  expect(eraserRadius(20, 2)).toBeCloseTo(eraserPx(20) / 4, 6);
});

test("a small eraser takes only the stroke it passes over; a large one takes its neighbours too", () => {
  const strokes = [line("a", 0), line("b", 20), line("c", 40), line("d", 80)];
  const path = [{ x: 40, y: 21 }, { x: 60, y: 19 }];
  expect(eraseAlong(strokes, path, eraserRadius(4, 1))).toEqual(["b"]);
  expect(eraseAlong(strokes, path, eraserRadius(24, 1))).toEqual(["a", "b", "c"]);
  // The same 24 pt eraser zoomed in four times covers a quarter as much page.
  expect(eraseAlong(strokes, path, eraserRadius(24, 4))).toEqual(["b"]);
});

test("a fast pass misses nothing between two readings", () => {
  const short = (id: string, x: number): Stroke => ({ meta: { id, tool: "pen", color: "#000", baseWidth: 1, seed: 1, device: "pencil" }, samples: [{ x, y: -2, t: 0, pressure: 0.5 }, { x, y: 2, t: 1, pressure: 0.5 }] });
  const strokes = [short("p", 30), short("q", 70), short("r", 300)];
  expect(eraseAlong(strokes, [{ x: 0, y: 0 }, { x: 100, y: 0 }], 3)).toEqual(["p", "q"]);
});
