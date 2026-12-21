import { describe, expect, test } from "bun:test";
import { plainNames, SERVICE_MAX_LENGTH, serviceReads } from "./service-names.ts";

// The cases of services/fundera/tests/test_parsing.py (sympy syntax), read here without the service.
describe("serviceReads mirrors the math service's parsing rules", () => {
  const reads = ["x^2", "sin(x) + ln(y)", "pi + E + I", "3!", "chr", "f(x)", "x**2 = 4", "theta*c_1", "E**(-x/2)", "Derivative(f(x), x)", "0.5*x + 00"];
  for (const t of reads) test("reads " + JSON.stringify(t), () => expect(serviceReads(t)).toEqual({ ok: true }));
  const refused: [string, string][] = [
    ["attribute access", "x.__class__"], ["a dunder name", "__import__"], ["a string", "'os'"], ["a keyword", "lambda: 1"], ["a parser name", "Symbol(x)"],
    ["Integer's constructor", "Integer(3)"], ["a subscript", "x[0]"], ["a set literal", "{1}"], ["a comparison", "x <= 2"], ["a walrus", "(y := 2)"],
    ["two equals signs", "x = 2 = 3"], ["a semicolon", "x; y"], ["a Python complex number", "2j"], ["empty", "  "], ["too long", "x+".repeat(1500) + "x"],
    ["unbalanced", "(x"], ["a function not called", "gamma*x"], ["a leading zero", "035*t"], ["a quoted Symbol", "Symbol('theta')"],
  ];
  for (const [name, t] of refused) test("refuses " + name, () => expect(serviceReads(t).ok).toBe(false));
  test("the length limit is the service's", () => {
    expect(serviceReads("x".repeat(SERVICE_MAX_LENGTH)).ok).toBe(true);
    expect(serviceReads("x".repeat(SERVICE_MAX_LENGTH + 1)).ok).toBe(false);
  });
});

describe("plainNames: kvot's quoted symbols as names the service reads", () => {
  test("a Greek name and a subscript become plain names", () => expect(plainNames("2*Symbol('theta') + Symbol('c_1')")).toBe("2*theta + c_1"));
  test("a name the service gives another meaning has none", () => {
    for (const n of ["lambda", "E", "gamma", "Symbol", "pi"]) expect(plainNames("Symbol('" + n + "')")).toBeNull();
  });
  test("code with no quoted symbol is as it was", () => expect(plainNames("x**2 + 1")).toBe("x**2 + 1"));
});
