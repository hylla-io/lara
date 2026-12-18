import { describe, expect, test } from "bun:test";
import { parse, parseTolerant } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { withDoubt } from "./doubt.ts";
import { bare, must } from "./testing.ts";

/** Well-formed inputs across the whole subset. */
const STABLE: readonly string[] = [
  "x", "3.14", "2x + 1", "a - -b", "x^2", "x_{ij}^{n+1}", "f''(x)", "y'^2", "{x}^2", "^2", "e^{-x^2}",
  "\\frac{a}{b}", "\\tfrac12", "\\dfrac{1}{x+1}", "\\frac{\\frac{1}{2}}{3}", "\\sqrt{x}", "\\sqrt[n]{x+1}",
  "\\sum_{i=1}^{n} i^2", "\\prod_{k=1}^n k", "\\int_0^1 x^2 \\, dx", "\\int f", "\\lim_{x \\to \\infty} \\frac{1}{x}",
  "\\sin x + \\cos^2 \\theta", "\\log_2 8", "\\operatorname{sgn} x", "\\left( \\frac{a}{b} \\right)", "\\left. \\frac{df}{dx} \\right|_{x=0}",
  "|x| + ||y| - 1|", "\\|v\\|", "[0, 1)", "\\{ x \\}", "\\langle a, b \\rangle", "\\lfloor x \\rfloor",
  "\\text{if } x > 0", "a \\le b \\ne c \\approx d", "x \\to y \\in S", "\\alpha\\beta", "\\pi r^2", "n!", "a\\,b\\;c\\quad d \\qquad e ~ f",
  "\\mathbf{v} \\cdot \\mathrm{d}x", "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}", "\\begin{bmatrix} 1 \\\\ 2 \\end{bmatrix}",
  "\\begin{aligned} x &= 1 \\\\ &= 2 \\end{aligned}", "\\begin{align} a &= b & c &= d \\end{align}",
  "\\sum_{i}\\sum_{j} a_{ij}", "x\\pm y \\mp z", "\\infty", "\\nabla \\cdot F", "a,b;c", "\\partial_x u", "1 2", "\\sqrt\\alpha",
];

/** Malformed inputs whose error survives a round trip. */
const STABLE_ERRORS: readonly string[] = ["\\foo + 1", "a } b", "(a", "|a", "\\left( a", "x^a^b", "\\begin{foo} a \\end{foo}", "a & b"];

describe("serialise: parse(serialise(tree)) is stable", () => {
  for (const source of STABLE) {
    test(source, () => {
      const tree = must(source);
      const text = serialise(tree);
      const again = must(text);
      expect(bare(again)).toEqual(bare(tree));
      expect(serialise(again)).toBe(text);
    });
  }
  for (const source of STABLE_ERRORS) {
    test("tolerant: " + source, () => {
      const first = parseTolerant(source);
      expect(first.errors.length).toBeGreaterThan(0);
      const text = serialise(first.tree);
      const again = parseTolerant(text, { trusted: true });
      expect(again.errors.map((e) => e.message)).toEqual(first.errors.map((e) => e.message));
      expect(serialise(again.tree)).toBe(text);
    });
  }
});

describe("serialise: canonical text", () => {
  const cases: [string, string][] = [
    ["x+1", "x + 1"],
    ["x^2", "x^{2}"],
    ["a=-b", "a = -b"],
    ["\\frac12", "\\frac{1}{2}"],
    ["\\sin x", "\\sin x"],
    ["\\leq", "\\le"],
    ["\\left(x\\right)", "\\left(x\\right)"],
    ["a,b", "a, b"],
    ["\\alpha x", "\\alpha x"],
    ["\\begin{matrix}a&b\\\\c&d\\end{matrix}", "\\begin{matrix} a & b \\\\ c & d \\end{matrix}"],
  ];
  for (const [source, expected] of cases) {
    test(source + " -> " + expected, () => {
      expect(serialise(must(source))).toBe(expected);
    });
  }

  test("doubt marks do not reach LaTeX", () => {
    const tree = must("x + 1");
    const x = tree.items[0];
    if (!x) throw new Error("no x");
    const marked = { ...tree, items: [withDoubt(x, { doubt: 0.6, alternatives: ["y"] }), ...tree.items.slice(1)] };
    expect(serialise(marked)).toBe("x + 1");
  });

  test("parse fails cleanly on its own output only where the input failed", () => {
    for (const source of STABLE) expect(parse(serialise(must(source))).ok).toBe(true);
  });
});
