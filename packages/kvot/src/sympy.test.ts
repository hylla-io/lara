import { describe, expect, test } from "bun:test";
import { toSympy } from "./sympy.ts";
import { must } from "./testing.ts";

describe("toSympy", () => {
  const cases: [string, string][] = [
    ["x^2 + 1", "x**2 + 1"],
    ["2x - 3y", "2*x - 3*y"],
    ["a - (b - c)", "a - (b - c)"],
    ["a - b + c", "a - b + c"],
    ["-x^2", "-x**2"],
    ["(-x)^2", "(-x)**2"],
    ["x^{n+1}", "x**(n + 1)"],
    ["a \\cdot b \\times c", "a*b*c"],
    ["a / b / c", "a/b/c"],
    ["\\frac{a+b}{c d}", "(a + b)/(c*d)"],
    ["\\frac{1}{2}x", "1/2*x"],
    ["\\sqrt{x}", "sqrt(x)"],
    ["\\sqrt[3]{x+1}", "root(x + 1, 3)"],
    ["\\sin x + \\cos(2x)", "sin(x) + cos(2*x)"],
    ["\\sin^2 \\theta", "sin(Symbol('theta'))**2"],
    ["\\ln x", "log(x)"],
    ["\\log_2 8", "log(8, 2)"],
    ["e^{i\\pi}", "e**(i*pi)"],
    ["x_1 + x_{12}", "Symbol('x_1') + Symbol('x_12')"],
    ["\\alpha + \\infty", "Symbol('alpha') + oo"],
    ["|x - 1|", "Abs(x - 1)"],
    ["\\lfloor x \\rfloor", "floor(x)"],
    ["n!", "factorial(n)"],
    ["x = 1", "Eq(x, 1)"],
    ["a \\le b", "Le(a, b)"],
    ["\\sum_{i=1}^{n} i^2", "Sum(i**2, (i, 1, n))"],
    ["\\sum_{k=0}^{\\infty} \\frac{1}{k!} + 1", "Sum(1/factorial(k), (k, 0, oo)) + 1"],
    ["\\prod_{k=1}^{n} k", "Product(k, (k, 1, n))"],
    ["\\int_0^1 x^2 \\, dx", "Integral(x**2, (x, 0, 1))"],
    ["\\int \\sin t \\, \\mathrm{d}t", "Integral(sin(t), t)"],
    ["\\int dx", "Integral(1, x)"],
    ["\\lim_{x \\to 0} \\frac{\\sin x}{x}", "Limit(sin(x)/x, x, 0)"],
    ["\\lim_{x \\to 0^+} \\frac{1}{x}", "Limit(1/x, x, 0, '+')"],
    ["\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}", "Matrix([[1, 2], [3, 4]])"],
    ["\\max(a, b)", "Max(a, b)"],
    ["{x+1}^2", "(x + 1)**2"],
    ["E + S", "Symbol('E') + Symbol('S')"],
  ];
  for (const [source, code] of cases) {
    test(source, () => expect(toSympy(must(source))).toEqual({ ok: true, code }));
  }

  const not: [string, string][] = [
    ["a \\pm b", "± has no single value"],
    ["a < b < c", "a chain of relations has no single SymPy form"],
    ["a \\approx b", "the relation \\approx has no SymPy form"],
    ["f'(x)", "a prime has no single SymPy reading"],
    ["\\text{hi}", "this text node has no SymPy form"],
    ["[0, 1)", "a tuple or interval has no single SymPy reading"],
    ["\\int x", "an integral needs a differential such as dx"],
    ["\\sum_{i} i", "a sum or product needs both bounds"],
    ["\\sin^{-1} x", "a power of -1 on a function may mean its inverse"],
    ["\\sin", "a function needs an argument"],
    ["\\begin{aligned} x &= 1 \\end{aligned}", "this align node has no SymPy form"],
    ["\\partial x", "the symbol \\partial has no SymPy form"],
    ["x +", "an operand is missing"],
  ];
  for (const [source, reason] of not) {
    test("not expressible: " + source, () => {
      const r = toSympy(must(source));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe(reason);
    });
  }

  test("an error node is not expressible and names the node", () => {
    const tree = { kind: "row", items: [{ kind: "error", message: "m", source: "?", start: 0, end: 1, id: "bad" }] } as const;
    expect(toSympy(tree)).toEqual({ ok: false, reason: "this error node has no SymPy form", nodeId: "bad" });
  });
});
