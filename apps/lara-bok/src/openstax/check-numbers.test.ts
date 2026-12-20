import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkNumbers, plainWords, wordsAgree } from "./check-numbers.ts";
import { FIXTURES, fixtureBook } from "./openstax.test-support.ts";

describe("checkNumbers: the converter's numbers against an old PDF text", () => {
  const book = fixtureBook("algebra", "precalculus");
  const r = checkNumbers(readFileSync(join(FIXTURES, "algebra.pdf.txt"), "utf8"), book.items, "precalculus");
  test("items whose words survived agree, by section, review and practice test", () => {
    expect(r.matched).toEqual({ example: 2, "try-it": 1, exercise: 7 });
  });
  test("an exercise whose words name another exercise is reported", () => {
    expect(r.mismatched.map((m) => m.where)).toEqual(["2.1 exercise 1"]);
  });
  test("the answer key is not read as exercises, and an item of fewer than three words is not compared", () => {
    expect(r.compared.exercise).toBe(8);
  });
});

describe("wordsAgree", () => {
  const cases: [string, string, boolean][] = [
    ["What does the slope", "What does the slope of a line tell us?", true],
    ["Find the slope of", "Find $m$ the slope of the line", true],
    ["Write the equation", "Find the slope", false],
    ["Kyoko has that she", "Kyoko has \\$10,000 that she wants", true],
  ];
  for (const [pdf, source, want] of cases) test(pdf + " / " + source, () => expect(wordsAgree(plainWords(pdf), plainWords(source))).toBe(want));
});
