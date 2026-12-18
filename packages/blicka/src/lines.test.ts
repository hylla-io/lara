import { describe, expect, test } from "bun:test";
import { blockLines, pageLines, sameLabel, splitLabel } from "./lines.ts";

describe("splitLabel", () => {
  const cases: Array<[string, string, "text" | "latex", string | undefined, number]> = [
    ["a number before a formula", "2. x^2=4", "latex", "2.", 3],
    ["a number then a quad", "2.\\quad x", "latex", "2.", 8],
    ["a number in \\text", "\\text{3.} y", "latex", "3.", 10],
    ["a number in brackets then a space", "(2) x=1", "latex", "(2)", 4],
    ["a decimal is no label", "2.5x", "latex", undefined, 0],
    ["a product is no label", "(2)(3)=6", "latex", undefined, 0],
    ["a numbered sentence", "1. THE QUICK", "text", "1.", 3],
    ["a number alone", "2.", "text", "2.", 2],
    ["a count is no label", "3 apples", "text", undefined, 0],
    ["a number with no space after is no label", "1.5 m", "text", undefined, 0],
  ];
  for (const [name, line, field, label, bodyStart] of cases) {
    test(name, () => expect(splitLabel(line, field)).toEqual(label === undefined ? { bodyStart } : { label, bodyStart }));
  }
});

describe("blockLines", () => {
  test("a block holding two written lines is two lines, with offsets into the field", () => {
    expect(blockLines({ text: "1. THE QUICK BROWN JUMPS OVER THE LAZY DOLG.\nHYLLA, LÄRA, PAJ." })).toEqual([
      { block: 0, field: "text", start: 3, end: 44, body: "THE QUICK BROWN JUMPS OVER THE LAZY DOLG.", label: "1." },
      { block: 0, field: "text", start: 45, end: 62, body: "HYLLA, LÄRA, PAJ." },
    ]);
  });

  test("LaTeX breaks at \\\\ outside an environment, and not inside one", () => {
    expect(blockLines({ latex: "x=1 \\\\ x=2" }).map((u) => u.body.trim())).toEqual(["x=1", "x=2"]);
    expect(blockLines({ latex: "\\begin{aligned}a\\\\b\\end{aligned}" })).toHaveLength(1);
  });

  test("blank lines are dropped", () => expect(blockLines({ text: "a\n \nb" }).map((u) => u.body)).toEqual(["a", "b"]));

  test("the label field labels the first line", () => {
    expect(blockLines({ latex: "x", label: "4." })).toEqual([{ block: 0, field: "latex", start: 0, end: 1, body: "x", label: "4." }]);
  });
});

describe("pageLines", () => {
  test("a number written as its own block labels the next line", () => {
    expect(pageLines([{ text: "2." }, { latex: "x^2" }])).toEqual([{ block: 1, field: "latex", start: 0, end: 3, body: "x^2", label: "2." }]);
  });
  test("a lone number at the end is dropped", () => expect(pageLines([{ latex: "x" }, { text: "3." }])).toHaveLength(1));
});

test("labels name the same item by number", () => {
  expect(sameLabel("2.", "(2)")).toBe(true);
  expect(sameLabel("2.", "3.")).toBe(false);
  expect(sameLabel(undefined, undefined)).toBe(true);
  expect(sameLabel("2.", undefined)).toBe(false);
});
