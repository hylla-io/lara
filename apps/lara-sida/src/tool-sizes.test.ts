import { describe, expect, test } from "bun:test";
import { PX_PER_PT } from "./hand-surface.ts";
import { PEN_WIDTH } from "./pen-profile.ts";
import { clampSize, ERASER_SIZE, fractionToSize, keySize, nudgeSize, parseEraserMode, parseEraserSize, PEN_SIZE, ptOfPx, ptSpoken, ptWords, pxOfPt, sizeToFraction } from "./tool-sizes.ts";

describe("tool sizes", () => {
  test("the eraser runs from 2 to 72 points (an inch), any size to a tenth; the pen in its profile's range, in points", () => {
    expect(clampSize(0.5, ERASER_SIZE)).toBe(2);
    expect(clampSize(500, ERASER_SIZE)).toBe(72);
    expect(clampSize(37.26, ERASER_SIZE)).toBe(37.3);
    expect(PEN_SIZE.min).toBe(ptOfPx(PEN_WIDTH.min));
    expect(PEN_SIZE.max).toBe(ptOfPx(PEN_WIDTH.max));
    expect(clampSize(99, PEN_SIZE)).toBe(PEN_SIZE.max);
  });
  test("points and CSS pixels: a point is 1/72 inch on the glass", () => {
    expect(pxOfPt(72)).toBeCloseTo(72 * PX_PER_PT, 9);
    expect(ptOfPx(pxOfPt(2.4))).toBe(2.4);
  });
  test("a kept eraser size: toolSizes, else an older setting's size in points, else the start", () => {
    expect(parseEraserSize({ eraser: 300 }, undefined)).toBe(72);
    expect(parseEraserSize({ eraser: 24 }, 30)).toBe(24);
    expect(parseEraserSize(undefined, 30)).toBe(30);
    expect(parseEraserSize({ eraser: "big" }, "stroke")).toBe(ERASER_SIZE.start);
    expect(parseEraserSize(null, null)).toBe(ERASER_SIZE.start);
  });
  test("the eraser's way: precise unless chosen; an older setting's way is read too", () => {
    expect(parseEraserMode(undefined)).toBe("precise");
    expect(parseEraserMode("stroke")).toBe("stroke");
    expect(parseEraserMode("huge", "stroke")).toBe("stroke");
    expect(parseEraserMode("huge", 14)).toBe("precise");
  });
  test("along the slider by logarithm, both ways", () => {
    expect(sizeToFraction(2, ERASER_SIZE)).toBe(0);
    expect(sizeToFraction(72, ERASER_SIZE)).toBe(1);
    expect(fractionToSize(0, ERASER_SIZE)).toBe(2);
    expect(fractionToSize(1, ERASER_SIZE)).toBe(72);
    // The middle of the slider is the geometric middle (12), not 37.
    expect(fractionToSize(0.5, ERASER_SIZE)).toBeCloseTo(12, 0);
    for (const v of [3, 10, 47.5, 70]) expect(fractionToSize(sizeToFraction(v, ERASER_SIZE), ERASER_SIZE)).toBeCloseTo(v, 0);
  });
  test("a key moves a little, a big key more, the ends by Home and End, and never stands still inside the range", () => {
    const up = nudgeSize(16, ERASER_SIZE, 1);
    expect(up).toBeGreaterThan(16);
    expect(nudgeSize(16, ERASER_SIZE, 1, true)).toBeGreaterThan(up);
    expect(nudgeSize(2, ERASER_SIZE, -1)).toBe(2);
    expect(nudgeSize(1.6, PEN_SIZE, 1)).toBeGreaterThan(1.6);
    expect(nudgeSize(1.6, PEN_SIZE, -1)).toBeLessThan(1.6);
    expect(keySize("End", 14, ERASER_SIZE)).toBe(72);
    expect(keySize("Home", 14, ERASER_SIZE)).toBe(2);
    expect(keySize("PageUp", 14, ERASER_SIZE)!).toBeGreaterThan(keySize("ArrowUp", 14, ERASER_SIZE)!);
    expect(keySize("a", 14, ERASER_SIZE)).toBeNull();
  });
  test("said in points", () => {
    expect(ptWords(16)).toBe("16 pt");
    expect(ptWords(2.54)).toBe("2.5 pt");
    expect(ptSpoken(12.5)).toBe("12.5 points");
    expect(ptSpoken(1)).toBe("1 point");
  });
});
