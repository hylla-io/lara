import { describe, expect, test } from "bun:test";
import { normaliseLatex, normaliseText, tokenizeLatex } from "./normalise.ts";

describe("normaliseLatex", () => {
  const same: Array<[string, string]> = [
    ["x^{2}", "x^2"],
    ["x ^ 2 + 1", "x^2+1"],
    ["\\left( x \\right)", "(x)"],
    ["\\left. \\frac{a}{b} \\right|", "\\frac{a}{b}|"],
    ["a\\,b\\;c\\!d\\quad e", "abcde"],
    ["a \\hspace{2em} b", "ab"],
    ["a~b", "ab"],
    ["\\dfrac{1}{2}", "\\frac{1}{2}"],
    ["\\displaystyle \\sum_{i} i", "\\sum_i i"],
    ["{a+b}", "a+b"],
    ["{x}^2", "x^2"],
    ["\\frac12", "\\frac{1}{2}"],
    ["\\frac ab", "\\frac{a}{b}"],
    ["\\sqrt2", "\\sqrt{2}"],
    ["\\sqrt[3]8", "\\sqrt[3]{8}"],
    ["\\hat x", "\\hat{x}"],
    ["\\frac\\alpha2", "\\frac{\\alpha}{2}"],
  ];
  for (const [a, b] of same) test(`${a} equals ${b}`, () => expect(normaliseLatex(a)).toBe(normaliseLatex(b)));

  const differ: Array<[string, string]> = [
    ["x^{10}", "x^10"],
    ["\\frac{a}{b}", "\\frac ab+"],
    ["{a+b}^2", "a+b^2"],
    ["a \\\\ b", "ab"],
    ["x=1", "x=7"],
    ["\\frac123", "\\frac{12}{3}"],
    ["\\sqrt23", "\\sqrt{23}"],
  ];
  for (const [a, b] of differ) test(`${a} differs from ${b}`, () => expect(normaliseLatex(a)).not.toBe(normaliseLatex(b)));

  test("keeps command arguments", () => expect(normaliseLatex("\\frac{a}{b}")).toBe("\\frac{a}{b}"));
  test("keeps a space between a command and a letter", () => expect(normaliseLatex("\\alpha x")).toBe("\\alpha x"));
  test("does not mistake \\leftarrow for \\left", () => expect(normaliseLatex("a \\leftarrow b")).toBe("a\\leftarrow b"));
  test("keeps line breaks and alignment", () => {
    expect(normaliseLatex("\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}")).toBe("\\begin{aligned}x&=1\\\\y&=2\\end{aligned}");
  });
});

describe("tokenizeLatex", () => {
  test("splits words, symbols and characters", () => {
    expect(tokenizeLatex("\\frac{a}{\\,b}")).toEqual(["\\frac", "{", "a", "}", "{", "\\,", "b", "}"]);
  });
});

describe("normaliseText", () => {
  test("collapses spaces and drops blank lines", () => expect(normaliseText("  a   b \n\n  c\t d ")).toBe("a b\nc d"));
});
