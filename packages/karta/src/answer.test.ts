import { describe, expect, test } from "bun:test";
import { gradeAnswer, type Verdict } from "./answer.ts";
import type { Answer } from "./types.ts";

describe("gradeAnswer", () => {
  const num: Answer = { kind: "number", value: 3.14159, check: { method: "tolerance", absolute: 0.001 } };
  const choice: Answer = { kind: "choice", value: ["a", "c"], options: [], check: { method: "exact-set" } };
  const expr: Answer = { kind: "expr", value: "x^2", check: { method: "symbolic-equal" } };
  const cases: [string, Answer, number | string[] | string, Verdict][] = [
    ["number within tolerance", num, 3.1418, "correct"],
    ["number outside tolerance", num, 3.15, "wrong"],
    ["number as text", num, "3.14159", "wrong"],
    ["choice in any order", choice, ["c", "a"], "correct"],
    ["choice missing one", choice, ["a"], "wrong"],
    ["expression needs a checker", expr, "x*x", "needs-checker"],
  ];
  for (const [name, answer, response, verdict] of cases) test(name, () => expect(gradeAnswer(answer, response)).toBe(verdict));
});
