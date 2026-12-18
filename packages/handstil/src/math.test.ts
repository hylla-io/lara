import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { HandError } from "./form.ts";
import { createGlyphSource } from "./math.ts";

const upright = createGlyphSource({ hand: BUILTIN_HAND, settings: { slant: 0 } });

describe("createGlyphSource", () => {
  test("measures an x: its advance wide, x-height tall, nothing below", () => {
    const m = upright.measure("x", { size: 100 });
    expect(m.width).toBeCloseTo(48, 6);
    expect(m.height).toBeCloseTo(50, 6);
    expect(m.depth).toBe(0);
    expect(m.italic).toBeUndefined();
  });
  test("a slanted hand reports an italic correction for a tall glyph", () => {
    const slanted = createGlyphSource({ hand: BUILTIN_HAND, settings: { slant: 12 } });
    expect(slanted.measure("integral", { size: 100 }).italic!).toBeGreaterThan(0);
  });
  test("a stretchy bracket fills the asked height and depth; a letter does not stretch", () => {
    const m = upright.measure("(", { size: 50, stretch: { height: 120, depth: 60 } });
    expect(m.height).toBeCloseTo(120, 6);
    expect(m.depth).toBeCloseTo(60, 6);
    expect(m.width).toBeCloseTo(upright.measure("(", { size: 50 }).width, 6);
    expect(upright.measure("x", { size: 100, stretch: { height: 300, depth: 300 } }).height).toBeCloseTo(50, 6);
  });
  test("unicode and names reach the same glyph", () => {
    expect(upright.measure("∫", { size: 10 })).toEqual(upright.measure("integral", { size: 10 }));
    expect(upright.has("√")).toBe(true);
    expect(upright.has("☃")).toBe(false);
    expect(() => upright.measure("☃", { size: 10 })).toThrow(HandError);
  });
  test("draws a stretched glyph whose ink reaches the stretch", () => {
    const w = upright.draw("[", { size: 50, stretch: { height: 100, depth: 50 } }, { x: 0, y: 0, seed: 3 });
    expect(w.strokes.length).toBe(1);
    const ys = w.strokes[0]!.samples.map((s) => s.y);
    expect(Math.min(...ys)).toBeLessThan(-90);
    expect(Math.max(...ys)).toBeGreaterThan(45);
    expect(w).toEqual(upright.draw("[", { size: 50, stretch: { height: 100, depth: 50 } }, { x: 0, y: 0, seed: 3 }));
  });
});
