import { expect, test } from "bun:test";
import { ExplainError } from "./check.ts";
import { formula } from "./expr.ts";

const at = (tex: string, x: number, y = 0): number => formula(tex, ["x", "y"], "fn").at({ x, y });

test("LaTeX reads as the arithmetic it shows", () => {
  const cases: Array<[string, number, number]> = [
    ["2x+1", 3, 7],
    ["x^2", -3, 9],
    ["-x^2", 3, -9],
    ["2^{x+1}", 2, 8],
    ["\\frac{x^2}{4} - \\pi", 2, 1 - Math.PI],
    ["\\sin(x) + x/2", Math.PI / 2, 1 + Math.PI / 4],
    ["\\sin^2 x + \\cos^2 x", 0.7, 1],
    ["e^{x}", 1, Math.E],
    ["\\sqrt{x}", 9, 3],
    ["\\sqrt[3]{x}", -8, -2],
    ["|x - 5|", 2, 3],
    ["\\ln(x) \\cdot 3", Math.E, 3],
    ["3 \\times x", 2, 6],
    ["x(x+1)", 2, 6],
    ["2.5x", 2, 5],
    ["x - y", 5, 5],
    ["\\left(x\\right)^2", 3, 9],
    ["\\exp(-x)", 0, 1],
    ["\\arctan(x)", 1, Math.PI / 4],
  ];
  for (const [tex, x, want] of cases) expect([tex, at(tex, x)]).toEqual([tex, expect.closeTo(want, 9) as unknown as number]);
  expect(at("x - y", 2, 5)).toBe(-3);
});

test("where a formula is undefined it gives NaN, never Infinity", () => {
  expect(Number.isNaN(at("1/x", 0))).toBe(true);
  expect(Number.isNaN(at("\\ln(x)", -1))).toBe(true);
  expect(Number.isNaN(at("\\sqrt{x}", -1))).toBe(true);
});

test("what cannot be read is refused with its reason, at its path", () => {
  const reason = (tex: string): string => {
    try {
      formula(tex, ["x"], "data.fn");
      return "read";
    } catch (e) {
      return e instanceof ExplainError ? e.issues.map((i) => i.path + ": " + i.message).join("; ") : "other";
    }
  };
  expect(reason("\\sin(y)")).toContain("unknown letter y");
  expect(reason("\\sin(")).toContain("data.fn");
  expect(reason("\\sum_{i=1}^{n} i")).toContain("data.fn");
  expect(reason("f'(x)")).toContain("primes");
  expect(reason("\\text{hello}")).toContain("text");
  expect(reason("x = 2")).toContain("=");
  expect(reason("\\begin{bmatrix}1\\end{bmatrix}")).toContain("matrix");
});

test("a formula carries its words for narration", () => {
  expect(formula("x^2", ["x"], "f").words).toBe("x squared");
});
