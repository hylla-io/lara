import { expect, test } from "bun:test";
import { BUILTIN_HAND, SYMBOL_ALIASES } from "./builtin.ts";
import { validateHand } from "./validate.ts";
import { glyphsFor } from "./write.ts";

test("the stand-in covers letters, digits, punctuation, math signs and some Greek", () => {
  const wanted = [
    ..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
    ..."+-=()/.,!?:;[]{}|<>*",
    ..."αβγδθλμπσφωΔΣ∫√∞±−×÷",
    "integral", "sum", "sqrt", "alpha", "minus", "lparen",
  ];
  const lacking = wanted.filter((k) => glyphsFor(BUILTIN_HAND, k) === undefined);
  expect(lacking).toEqual([]);
});

test("the stand-in is a valid hand, and every alias points at a glyph", () => {
  expect(() => validateHand(BUILTIN_HAND)).not.toThrow();
  for (const target of Object.values(SYMBOL_ALIASES)) expect(BUILTIN_HAND.glyphs[target]).toBeDefined();
});

test("brackets, the integral and the root sign may stretch; letters may not", () => {
  for (const k of ["(", ")", "[", "]", "{", "}", "integral", "sqrt"]) expect(BUILTIN_HAND.glyphs[k]![0]!.stretchy).toBe(true);
  expect(BUILTIN_HAND.glyphs.a![0]!.stretchy).toBeUndefined();
});

test("lowercase letters sit on the baseline within the x-height or reach past it", () => {
  for (const ch of "acemnorsuvwxz") {
    const ys = BUILTIN_HAND.glyphs[ch]![0]!.paths.flat().map((q) => q.y);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-0.52);
    expect(Math.max(...ys)).toBeLessThanOrEqual(0.01);
  }
});
