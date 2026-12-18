import { describe, expect, test } from "bun:test";
import { applyAdjustments } from "./adjust.ts";
import { BUILTIN_HAND } from "./builtin.ts";
import { glyphDistance } from "./describe.ts";
import { HandError } from "./form.ts";
import { fittedHand } from "./test-hands.ts";
import { ell } from "./trainer/test-samples.ts";
import { adoptVariation, variationsOf } from "./variations.ts";

describe("variationsOf", () => {
  test("gives count distinct instances, the same for the same seed and new for another", () => {
    const a = BUILTIN_HAND.glyphs.a![0]!;
    const v = variationsOf(a, { count: 6, seed: 4, spread: 1 });
    expect(v.length).toBe(6);
    for (let i = 0; i < v.length; i++) {
      expect(glyphDistance(a, v[i]!)!).toBeGreaterThan(0.005);
      for (let j = 0; j < i; j++) expect(glyphDistance(v[i]!, v[j]!)!).toBeGreaterThan(0.005);
    }
    expect(variationsOf(a, { count: 6, seed: 4, spread: 1 })).toEqual(v);
    expect(variationsOf(a, { count: 6, seed: 5, spread: 1 })).not.toEqual(v);
  });

  test("a larger spread strays further", () => {
    const l = fittedHand().glyphs.l![0]!;
    const mean = (spread: number) => variationsOf(l, { count: 8, seed: 1, spread }).reduce((s, g) => s + glyphDistance(l, g)!, 0) / 8;
    expect(mean(2)).toBeGreaterThan(mean(0.5));
  });

  test("works from a written sample as well as a glyph", () => {
    const v = variationsOf(ell(3), { count: 3, seed: 1, spread: 1 });
    expect(v.length).toBe(3);
    expect(v[0]!.paths.length).toBe(1);
  });

  test("bad options are refused", () => {
    const a = BUILTIN_HAND.glyphs.a![0]!;
    expect(() => variationsOf(a, { count: 0, seed: 1, spread: 1 })).toThrow(HandError);
    expect(() => variationsOf(a, { count: 99, seed: 1, spread: 1 })).toThrow(HandError);
    expect(() => variationsOf(a, { count: 2, seed: 1, spread: 0 })).toThrow(HandError);
  });
});

describe("adoptVariation", () => {
  test("weight 1 takes the picked instance as the ideal; a half weight goes about halfway", () => {
    const a = BUILTIN_HAND.glyphs.a![0]!;
    const [pick] = variationsOf(a, { count: 1, seed: 8, spread: 2 });
    const full = adoptVariation(BUILTIN_HAND, "a", pick!, 1).hand.glyphs.a![0]!;
    const half = adoptVariation(BUILTIN_HAND, "a", pick!, 0.5).hand.glyphs.a![0]!;
    expect(glyphDistance(full, pick!)!).toBeLessThan(0.002);
    const whole = glyphDistance(a, pick!)!;
    expect(glyphDistance(half, pick!)!).toBeGreaterThan(0.3 * whole);
    expect(glyphDistance(half, pick!)!).toBeLessThan(0.7 * whole);
  });

  test("its undo restores the hand", () => {
    const [pick] = variationsOf(BUILTIN_HAND.glyphs.a![0]!, { count: 1, seed: 8, spread: 1 });
    const done = adoptVariation(BUILTIN_HAND, "a", pick!, 0.4);
    expect(applyAdjustments(done.hand, done.undo).hand).toEqual(BUILTIN_HAND);
  });

  test("refuses a weight outside 0..1 and a letter the hand lacks", () => {
    const [pick] = variationsOf(BUILTIN_HAND.glyphs.a![0]!, { count: 1, seed: 8, spread: 1 });
    expect(() => adoptVariation(BUILTIN_HAND, "a", pick!, 1.5)).toThrow(HandError);
    expect(() => adoptVariation(BUILTIN_HAND, "\u{1F600}", pick!, 0.5)).toThrow(HandError);
  });
});
