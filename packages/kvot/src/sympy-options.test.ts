import { describe, expect, test } from "bun:test";
import { toSympy, type SympyOptions } from "./sympy.ts";
import { must } from "./testing.ts";

const euler: SympyOptions = { e: "euler", i: "imaginary" };

describe("toSympy options", () => {
  const cases: [string, SympyOptions, string][] = [
    ["e^{x}", {}, "e**x"],
    ["e^{x}", { e: "symbol" }, "e**x"],
    ["e^{x}", { e: "euler" }, "E**x"],
    ["\\mathrm{e}^{x}", { e: "euler" }, "E**x"],
    ["e^{i\\pi} + 1", euler, "E**(I*pi) + 1"],
    ["i^2", { i: "imaginary" }, "I**2"],
    ["i^2", { i: "symbol" }, "i**2"],
    ["\\sum_{i=1}^{n} i", euler, "Sum(i, (i, 1, n))"],
    ["\\int_0^1 e^{i} \\, di", euler, "Integral(E**i, (i, 0, 1))"],
    ["x_i + e_1", euler, "Symbol('x_i') + Symbol('e_1')"],
    ["\\frac{d}{dx} x^2", {}, "Derivative(x**2, x)"],
    ["\\frac{d}{dx} x^2 + 1", {}, "Derivative(x**2, x) + 1"],
    ["\\frac{d}{dx}(x^2 + 1)", {}, "Derivative((x**2 + 1), x)"],
    ["\\frac{dy}{dx}", {}, "Derivative(y, x)"],
    ["\\frac{\\mathrm{d} y}{\\mathrm{d} t}", {}, "Derivative(y, t)"],
    ["\\frac{d^2 y}{dx^2}", {}, "Derivative(y, (x, 2))"],
    ["\\frac{\\partial f}{\\partial x}", {}, "Derivative(f, x)"],
    ["\\frac{\\partial^2 f}{\\partial x \\partial y}", {}, "Derivative(f, x, y)"],
    ["\\frac{a}{dx}", {}, "a/(d*x)"],
    ["f(x)", { functions: ["f"] }, "Function('f')(x)"],
    ["g(x, y) + 1", { functions: ["f", "g"] }, "Function('g')(x, y) + 1"],
    ["\\phi(t)", { functions: ["phi"] }, "Function('phi')(t)"],
    ["f(x)", {}, "f*(x)"],
    ["\\frac{d}{dx} f(x)", { functions: ["f"] }, "Derivative(Function('f')(x), x)"],
    ["f'(x)", { functions: ["f"] }, "Derivative(Function('f')(x), x)"],
    ["f''(t)", { functions: ["f"] }, "Derivative(Function('f')(t), (t, 2))"],
  ];
  for (const [source, options, code] of cases) {
    test(source + " " + JSON.stringify(options), () => expect(toSympy(must(source), options)).toEqual({ ok: true, code }));
  }

  const not: [string, SympyOptions, string][] = [
    ["\\frac{d}{dx}", {}, "a derivative needs something to act on"],
    ["\\frac{d^2 y}{dx}", {}, "the orders of d above and below do not match"],
    ["f'(x)", {}, "a prime has no single SymPy reading"],
    ["f'(x, y)", { functions: ["f"] }, "a prime has no single SymPy reading"],
    ["P(A|B)", {}, "a conditional bar has no SymPy form"],
    ["\\{ x | x > 0 \\}", {}, "a set builder has no SymPy form"],
    ["a | b", {}, "divides has no SymPy form here"],
  ];
  for (const [source, options, reason] of not) {
    test("not expressible: " + source, () => {
      const r = toSympy(must(source), options);
      expect(r.ok ? "" : r.reason).toBe(reason);
    });
  }

  test("a function name from the options never reaches the code unless the tree names it", () => {
    const r = toSympy(must("f(x)"), { functions: ["f'); import os #"] });
    expect(r).toEqual({ ok: true, code: "f*(x)" });
  });
});
