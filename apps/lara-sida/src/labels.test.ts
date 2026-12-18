import { expect, test } from "bun:test";
import { doubtLabel, handLabel, othersLabel, spokenPiece } from "./labels.ts";

test("a doubt's name quotes the reading in plain quotes, never JSON's", () => {
  const label = doubtLabel({ text: 'say "hi"\\n', field: "text", others: 2 });
  expect(label).toBe("Unsure: “say \"hi\"\\n”, 2 other readings");
  expect(label).not.toContain('\\"');
  expect(doubtLabel({ text: "5", field: "text", others: 1, why: "looks like S" })).toBe("Unsure: “5”, 1 other reading. looks like S");
});

test("a doubt inside LaTeX is named in its spoken form", () => {
  expect(doubtLabel({ text: "x^2", field: "latex", others: 1 })).toBe("Unsure: “x squared”, 1 other reading");
  expect(othersLabel("\\frac{1}{2}", "latex")).toBe("Other readings of “1 over 2”");
});

test("an empty reading is said as nothing", () => {
  expect(spokenPiece("", "text")).toBe("nothing");
  expect(spokenPiece("  ", "latex")).toBe("nothing");
});

test("the hand picture is named by its text, or by its spoken formula", () => {
  expect(handLabel({ text: "x is 5" })).toBe("In my hand: x is 5");
  expect(handLabel({ latex: "\\sqrt{x}" })).toBe("In my hand: the square root of x");
});
