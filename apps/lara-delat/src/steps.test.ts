import { expect, test } from "bun:test";
import { readRegionResult, stepLines } from "./canvas.ts";
import { ContractError } from "./entry.ts";

test("stepLines opens an aligned block, splits its rows and carries the left side onto a row that starts with a relation", () => {
  const cases: Array<[string, string[]]> = [
    ["x^2 = 4", ["x^2 = 4"]],
    ["\\begin{aligned} x^2 - 4 &= 0 \\\\ x^2 &= 4 \\\\ x &= 2 \\end{aligned}", ["x^2 - 4 = 0", "x^2 = 4", "x = 2"]],
    ["\\begin{aligned}(a+b)^2 &= (a+b)(a+b) \\\\ &= a^2 + 2ab + b^2\\end{aligned}", ["(a+b)^2 = (a+b)(a+b)", "(a+b)^2 = a^2 + 2ab + b^2"]],
    ["a \\le b \\\\[4pt] &\\le c", ["a \\le b", "a \\le c"]],
    ["\\begin{align*} 2x &= 6 \\\\ \\\\ x &= 3 \\end{align*}", ["2x = 6", "x = 3"]],
    ["&= b", ["= b"]],
    ["\\left( x \\right) = 1 \\newline x = 1", ["\\left( x \\right) = 1", "x = 1"]],
    ["", []],
  ];
  for (const [latex, lines] of cases) expect({ latex, lines: stepLines(latex) }).toEqual({ latex, lines });
});

test("a result keeps its steps, and steps that are not verdict pairs are refused", () => {
  const steps = [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }];
  expect(readRegionResult({ kind: "latex", latex: "a", steps }, "result")).toEqual({ kind: "latex", latex: "a", steps });
  const bad: unknown[] = [
    "equal",
    [{ from: 0, to: 1 }],
    [{ from: -1, to: 1, verdict: "equal" }],
    [{ from: 0, to: 1.5, verdict: "equal" }],
    [{ from: 0, to: 1, verdict: "<b>" }],
    [{ from: 0, to: 1, verdict: "equal", reason: "x" }],
    Array.from({ length: 201 }, () => ({ from: 0, to: 1, verdict: "equal" })),
  ];
  for (const s of bad) expect(() => readRegionResult({ kind: "latex", latex: "a", steps: s }, "result")).toThrow(ContractError);
});
