import { expect, test } from "bun:test";
import { writableText } from "./hand-view.ts";

test("a text section is written with its math in plain reading, and its $ signs dropped", () => {
  expect(writableText("half is $\\frac{1}{2}$ and $x^{10}$")).toBe("half is (1)/(2) and x^(10)");
  expect(writableText("costs $5")).toBe("costs $5");
  expect(writableText("")).toBe("");
});
