import { expect, test } from "bun:test";
import { plainTitle, spokenTitle, splitInlineMath, trailingJoin } from "./math-inline.ts";

const CASES: readonly [string, readonly { math: boolean; text: string; display?: true }[]][] = [
  ["The answer is $2$.", [{ math: false, text: "The answer is " }, { math: true, text: "2" }, { math: false, text: "." }]],
  ["So $x^2$ grows.", [{ math: false, text: "So " }, { math: true, text: "x^2" }, { math: false, text: " grows." }]],
  ["So $ x^2 $ grows.", [{ math: false, text: "So " }, { math: true, text: "x^2" }, { math: false, text: " grows." }]],
  ["It costs $5 and $6.", [{ math: false, text: "It costs $5 and $6." }]],
  ["From $5.00 to $7.50, then $y$.", [{ math: false, text: "From $5.00 to $7.50, then " }, { math: true, text: "y" }, { math: false, text: "." }]],
  ["\\(a + b\\) and \\[c\\]", [{ math: true, text: "a + b" }, { math: false, text: " and " }, { math: true, text: "c", display: true }]],
  ["$$\\int_0^1 x\\,dx$$", [{ math: true, text: "\\int_0^1 x\\,dx", display: true }]],
  ["Then $2 \\cdot 3$ is six.", [{ math: false, text: "Then " }, { math: true, text: "2 \\cdot 3" }, { math: false, text: " is six." }]],
  ["And $2 + 3$ is five, not $5 and $6.", [{ math: false, text: "And " }, { math: true, text: "2 + 3" }, { math: false, text: " is five, not $5 and $6." }]],
  ["A \\$ sign.", [{ math: false, text: "A $ sign." }]],
  ["Plain words.", [{ math: false, text: "Plain words." }]],
  // The real contrapositive explainer's sentence: a formula that starts with a number is still a formula.
  ["If $7x + 9$ is even, then $x$ is odd.", [{ math: false, text: "If " }, { math: true, text: "7x + 9" }, { math: false, text: " is even, then " }, { math: true, text: "x" }, { math: false, text: " is odd." }]],
  ["$5", [{ math: false, text: "$5" }]],
  ["costs $3.50 today", [{ math: false, text: "costs $3.50 today" }]],
  ["$3$", [{ math: true, text: "3" }]],
  ["$x$ and $y$", [{ math: true, text: "x" }, { math: false, text: " and " }, { math: true, text: "y" }]],
  ["An empty $$ pair.", [{ math: false, text: "An empty $$ pair." }]],
  ["<b>$x$</b>", [{ math: false, text: "<b>" }, { math: true, text: "x" }, { math: false, text: "</b>" }]],
];

for (const [text, parts] of CASES) {
  test(JSON.stringify(text), () => {
    expect(splitInlineMath(text)).toEqual(parts as { math: boolean; text: string }[]);
  });
}

test("a title as plain words keeps its formulas' LaTeX without the dollar signs", () => {
  expect(plainTitle("Why $\\sqrt{2}$ is  irrational")).toBe("Why \\sqrt{2} is irrational");
  expect(plainTitle("It costs $5")).toBe("It costs $5");
});

test("punctuation right after a formula is glued to it, so a lone full stop never wraps onto its own line", () => {
  const joined = (text: string) => trailingJoin(splitInlineMath(text)).map((x) => (x.piece.math ? "[" + x.piece.text + "]" + x.glued : x.piece.text));
  expect(joined("So $x = 2$.")).toEqual(["So ", "[x = 2]."]);
  expect(joined("Try $a$, then $b$; done")).toEqual(["Try ", "[a],", " then ", "[b];", " done"]);
  expect(joined("$x$ and $y$")).toEqual(["[x]", " and ", "[y]"]);
  expect(joined("Plain words.")).toEqual(["Plain words."]);
});

test("a title in an accessible name says its formulas in words", () => {
  const said = spokenTitle("Solving $x^2 - 5x + 6 = 0$");
  expect(said.startsWith("Solving x squared")).toBe(true);
  expect(said).not.toMatch(/[$\\^]/);
});

import { inlineOnly } from "./math-inline.ts";
test("a list row's formulas stay in its line: display maths is set inline", () => {
  expect(inlineOnly("To prove $$P \\Rightarrow Q$$, assume not $Q$.")).toBe("To prove $P \\Rightarrow Q$, assume not $Q$.");
  expect(inlineOnly("See \\[ x^2 \\] here")).toBe("See \\(x^2\\) here");
  expect(inlineOnly("Plain $x$ only")).toBe("Plain $x$ only");
});
