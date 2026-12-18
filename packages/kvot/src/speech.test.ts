import { describe, expect, test } from "bun:test";
import { parseTolerant } from "./parse.ts";
import { toSpeech } from "./speech.ts";
import { numberWords } from "./speech-words.ts";
import { must } from "./testing.ts";

/** Formula, then what a screen reader should say. */
const CASES: readonly [string, string][] = [
  ["x^2 + 2x + 1", "x squared plus two x plus one"],
  ["\\int_0^1 x^2 \\, dx", "the integral from zero to one of x squared d x"],
  ["\\frac{a}{b}", "the fraction a over b"],
  ["\\frac{a+1}{b}", "the fraction with numerator a plus one and denominator b, end fraction"],
  ["\\sum_{i=1}^{n} i", "the sum from i equals one to n of i"],
  ["\\sum_i a_i", "the sum over i of a sub i"],
  ["\\prod_{k=1}^n k = n!", "the product from k equals one to n of k equals n factorial"],
  ["\\lim_{x \\to \\infty} \\frac{1}{x} = 0", "the limit as x approaches infinity of the fraction one over x equals zero"],
  ["\\int f", "the integral of f"],
  ["\\iint_D f \\, dA", "the double integral over capital D of f d capital A"],
  ["\\sin^2 \\theta + \\cos^2 \\theta = 1", "sine squared of theta plus cosine squared of theta equals one"],
  ["\\sin x", "sine of x"],
  ["\\sin(x)", "sine of x"],
  ["\\log_2 8 = 3", "the log base two of eight equals three"],
  ["\\ln x", "the natural log of x"],
  ["\\sqrt{x}", "the square root of x"],
  ["\\sqrt{x^2+y^2}", "the square root of x squared plus y squared, end root"],
  ["\\sqrt[3]{8} = 2", "the cube root of eight equals two"],
  ["\\sqrt[4]{16}", "the fourth root of sixteen"],
  ["\\sqrt[n]{x}", "the root with index n of x"],
  ["|x|", "the absolute value of x"],
  ["|x - 1| < \\epsilon", "the absolute value of x minus one, end absolute value is less than epsilon"],
  ["\\|v\\|", "the norm of v"],
  ["\\lfloor x \\rfloor", "the floor of x"],
  ["\\{ x \\in \\mathbb{R} \\mid x > 0 \\}", "the set of all x in the real numbers such that x is greater than zero, end set"],
  ["\\{1, 2, 3\\}", "the set one, two, three, end set"],
  ["P(A|B)", "capital P open paren capital A given capital B close paren"],
  ["a | b", "a divides b"],
  ["e^{-x^2}", "e to the power of negative x squared, end power"],
  ["x^{10}", "x to the power of ten"],
  ["x^3", "x cubed"],
  ["f'(x)", "f prime open paren x close paren"],
  ["f''", "f double prime"],
  ["a - -b", "a minus negative b"],
  ["x_{ij}^{n+1}", "x sub i j, end sub to the power of n plus one, end power"],
  ["3.14", "three point one four"],
  ["1000000", "one million"],
  ["1234", "one thousand two hundred thirty-four"],
  ["\\alpha + \\Gamma", "alpha plus capital gamma"],
  ["\\pi r^2", "pi r squared"],
  ["x \\le y", "x is less than or equal to y"],
  ["\\mathbf{v} \\cdot \\mathbf{w}", "bold v times bold w"],
  ["\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}", "the two by two matrix: row one: a, b; row two: c, d; end matrix"],
  ["\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}", "the determinant of the two by two matrix: row one: a, b; row two: c, d; end matrix"],
  ["\\begin{cases} x & x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}", "cases: case one, x, x is greater than or equal to zero; case two, negative x, otherwise; end cases"],
  ["\\forall x \\exists y", "for all x there exists y"],
  ["\\foo + 1", "error, unknown command foo plus one"],
  ["\\det\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}", "the determinant of the two by two matrix: row one: a, b; row two: c, d; end matrix"],
  ["\\det A", "the determinant of capital A"],
  ["a \\xrightarrow[\\text{below}]{\\text{above}} b", "a right arrow labelled above, with below under it, b"],
  ["a \\xrightarrow{f} b", "a right arrow labelled f b"],
  ["a \\xrightarrow[g]{} b", "a right arrow with g under it, b"],
];

describe("toSpeech: English", () => {
  for (const [source, spoken] of CASES) {
    test(source, () => {
      expect(toSpeech(parseTolerant(source).tree, { locale: "en" })).toBe(spoken);
    });
  }

  test("the locale defaults to English", () => {
    expect(toSpeech(must("x + 1"))).toBe("x plus one");
  });

  test("numbers", () => {
    const table: [string, string][] = [
      ["0", "zero"], ["7", "seven"], ["15", "fifteen"], ["40", "forty"], ["99", "ninety-nine"], ["100", "one hundred"],
      ["101", "one hundred one"], ["2000", "two thousand"], ["1000001", "one million one"], ["0.5", "zero point five"],
      [".5", "zero point five"], ["007", "zero zero seven"], ["1234567890123456", "one two three four five six seven eight nine zero one two three four five six"],
    ];
    for (const [value, words] of table) expect(numberWords(value)).toBe(words);
  });

  test("deep and broken trees are spoken without throwing", () => {
    for (const source of ["{".repeat(20000), "\\frac{".repeat(20000), "x^{".repeat(20000), "|".repeat(20000), "\\left(".repeat(5000)]) {
      expect(typeof toSpeech(parseTolerant(source).tree)).toBe("string");
    }
  });

  test("no spoken words read a backslash aloud, an error's included", () => {
    for (const source of ["\\foo", "\\c + \\undefinedthing", "\\"]) {
      const words = toSpeech(parseTolerant(source).tree);
      expect(words).not.toContain("\\");
      expect(words).toContain("error");
    }
    expect(toSpeech(parseTolerant("\\foo").tree)).toBe("error, unknown command foo");
  });

  test("the words carry no LaTeX markup for a well-formed formula", () => {
    for (const [source, spoken] of CASES) {
      if (parseTolerant(source).errors.length === 0) expect(spoken).not.toMatch(/[\\{}^_]/);
    }
  });
});
