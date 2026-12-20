import { describe, expect, test } from "bun:test";
import { clampSize, ERASER_SIZE, eraserModeOf, eraserSizeOf, fractionToSize, nudgeSize, parseEraserMode, parseToolSizes, PEN_SIZE, ptWords, sizeToFraction } from "./tool-sizes.ts";

describe("tool sizes", () => {
  test("the eraser runs from 2 to 120 points, the pen in the pen profile's range", () => {
    expect(clampSize(0.5, ERASER_SIZE)).toBe(2);
    expect(clampSize(500, ERASER_SIZE)).toBe(120);
    expect(clampSize(37.26, ERASER_SIZE)).toBe(37.3);
    expect(clampSize(2.3, PEN_SIZE)).toBe(2.5);
    expect(clampSize(99, PEN_SIZE)).toBe(PEN_SIZE.max);
  });
  test("kept sizes are read in range; nothing that reads is undefined", () => {
    expect(parseToolSizes({ eraser: 300, pen: 0 })).toEqual({ eraser: 120, pen: PEN_SIZE.min });
    expect(parseToolSizes({ eraser: 24 })).toEqual({ eraser: 24, pen: 3 });
    expect(parseToolSizes({ eraser: "big" })).toBeUndefined();
    expect(parseToolSizes(null)).toBeUndefined();
    expect(parseToolSizes([1])).toBeUndefined();
  });
  test("the eraser's size and way, with their first values", () => {
    expect(eraserSizeOf({})).toBe(ERASER_SIZE.fallback);
    expect(eraserSizeOf({ toolSizes: { eraser: 40, pen: 3 } })).toBe(40);
    expect(eraserModeOf({})).toBe("precise");
    expect(eraserModeOf({ eraser: "stroke" })).toBe("stroke");
    expect(parseEraserMode("stroke")).toBe("stroke");
    expect(parseEraserMode("huge")).toBeUndefined();
  });
  test("along the slider by logarithm, both ways", () => {
    expect(sizeToFraction(2, ERASER_SIZE)).toBe(0);
    expect(sizeToFraction(120, ERASER_SIZE)).toBe(1);
    expect(fractionToSize(0, ERASER_SIZE)).toBe(2);
    expect(fractionToSize(1, ERASER_SIZE)).toBe(120);
    // The middle of the slider is the geometric middle, not 61.
    expect(fractionToSize(0.5, ERASER_SIZE)).toBeCloseTo(15.5, 0);
    for (const v of [3, 10, 47.5, 100]) expect(fractionToSize(sizeToFraction(v, ERASER_SIZE), ERASER_SIZE)).toBeCloseTo(v, 0);
  });
  test("a key moves a little, a big key more, and never stands still inside the range", () => {
    const up = nudgeSize(16, ERASER_SIZE, 1);
    expect(up).toBeGreaterThan(16);
    expect(nudgeSize(16, ERASER_SIZE, 1, true)).toBeGreaterThan(up);
    expect(nudgeSize(2, ERASER_SIZE, -1)).toBe(2);
    expect(nudgeSize(3, PEN_SIZE, 1)).toBeGreaterThan(3);
    expect(nudgeSize(3, PEN_SIZE, -1)).toBeLessThan(3);
  });
  test("said in points", () => {
    expect(ptWords(16)).toBe("16 pt");
    expect(ptWords(2.54)).toBe("2.5 pt");
  });
});
