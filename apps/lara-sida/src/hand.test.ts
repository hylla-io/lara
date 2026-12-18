import { expect, test } from "bun:test";
import { handSeed, handText, inHand } from "./hand.ts";

test("a block becomes plain characters a hand can write", () => {
  const cases: Array<[string, { text?: string; latex?: string }, string]> = [
    ["text stays", { text: "x is 5" }, "x is 5"],
    ["a fraction", { latex: "\\frac{a+1}{2}" }, "(a+1)/(2)"],
    ["a nested root and scripts", { latex: "\\frac{1}{\\sqrt{x}} \\cdot \\alpha^{2} + x_{10}" }, "(1)/(√x) · α^2 + x_(10)"],
    ["sizes and spaces go", { latex: "\\left( a \\, b \\right)" }, "( a b )"],
    ["nothing", {}, ""],
  ];
  for (const [name, block, want] of cases) expect({ name, got: handText(block) }).toEqual({ name, got: want });
});

test("the same block id writes the same strokes; another id, another hand", () => {
  const a = inHand({ block: { text: "abc" }, blockId: "r1:0", size: 28 });
  const b = inHand({ block: { text: "abc" }, blockId: "r1:0", size: 28 });
  expect(a.strokes.length).toBeGreaterThan(0);
  expect(JSON.stringify(a.strokes)).toBe(JSON.stringify(b.strokes));
  expect(handSeed("r1:0")).not.toBe(handSeed("r1:1"));
});
