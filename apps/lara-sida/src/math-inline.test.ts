import { expect, test } from "bun:test";
import { splitInlineMath } from "./math-inline.ts";

const CASES: readonly [string, readonly { math: boolean; text: string }[]][] = [
  ["The answer is $2$.", [{ math: false, text: "The answer is " }, { math: true, text: "2" }, { math: false, text: "." }]],
  ["So $x^2$ grows.", [{ math: false, text: "So " }, { math: true, text: "x^2" }, { math: false, text: " grows." }]],
  ["So $ x^2 $ grows.", [{ math: false, text: "So " }, { math: true, text: "x^2" }, { math: false, text: " grows." }]],
  ["It costs $5 and $6.", [{ math: false, text: "It costs $5 and $6." }]],
  ["From $5.00 to $7.50, then $y$.", [{ math: false, text: "From $5.00 to $7.50, then " }, { math: true, text: "y" }, { math: false, text: "." }]],
  ["\\(a + b\\) and \\[c\\]", [{ math: true, text: "a + b" }, { math: false, text: " and " }, { math: true, text: "c" }]],
  ["$$\\int_0^1 x\\,dx$$", [{ math: true, text: "\\int_0^1 x\\,dx" }]],
  ["Then $2 \\cdot 3$ is six.", [{ math: false, text: "Then " }, { math: true, text: "2 \\cdot 3" }, { math: false, text: " is six." }]],
  ["And $2 + 3$ is five, not $5 and $6.", [{ math: false, text: "And " }, { math: true, text: "2 + 3" }, { math: false, text: " is five, not $5 and $6." }]],
  ["A \\$ sign.", [{ math: false, text: "A $ sign." }]],
  ["Plain words.", [{ math: false, text: "Plain words." }]],
  ["An empty $$ pair.", [{ math: false, text: "An empty $$ pair." }]],
  ["<b>$x$</b>", [{ math: false, text: "<b>" }, { math: true, text: "x" }, { math: false, text: "</b>" }]],
];

for (const [text, parts] of CASES) {
  test(JSON.stringify(text), () => {
    expect(splitInlineMath(text)).toEqual(parts as { math: boolean; text: string }[]);
  });
}
