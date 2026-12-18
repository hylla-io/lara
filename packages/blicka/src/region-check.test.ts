import { describe, expect, test } from "bun:test";
import { findSuspects, readYesNo } from "./region-check.ts";

describe("findSuspects", () => {
  test("finds the additions small models make, with the line without them", () => {
    const s = findSuspects(["2. x \\cdot y = 3", "\\int x \\, dx = \\frac{x^2}{2} + C", "a * b", "(3) the end", "it is $2 \\times 3 + C$"]);
    expect(s.map((x) => [x.lineNumber, x.token, x.without])).toEqual([
      [1, "\\cdot", "2. x y = 3"],
      [1, "2.", "x \\cdot y = 3"],
      [2, "+ C", "\\int x \\, dx = \\frac{x^2}{2}"],
      [3, "*", "a b"],
      [4, "(3)", "the end"],
      [5, "\\times", "it is $2 3 + C$"],
      [5, "+ C", "it is $2 \\times 3 $"],
    ]);
  });

  test("a command that only starts like one (\\cdotp) and a plain line are not suspects", () => {
    expect(findSuspects(["\\cdotp", "x = 2.5", "12 apples"])).toEqual([]);
  });
});

describe("readYesNo", () => {
  test("reads the first word", () => {
    expect(["Yes.", "**No**", "no, it is not", "  yes", "I think so", "", "nothing"].map(readYesNo)).toEqual(["yes", "no", "no", "yes", "unclear", "unclear", "unclear"]);
  });
});
