import { expect, test } from "bun:test";
import { moneyAt, splitInlineMath } from "./inline.ts";

const W = (text: string) => ({ math: false, text });
const M = (text: string) => ({ math: true, text });

const CASES: readonly [string, readonly { math: boolean; text: string }[]][] = [
  ["$5", [W("$5")]],
  ["$5 and $7", [W("$5 and $7")]],
  ["It costs $5 and $6.", [W("It costs $5 and $6.")]],
  ["costs $3.50 today", [W("costs $3.50 today")]],
  ["From $1,200.50 down to $900, then $y$.", [W("From $1,200.50 down to $900, then "), M("y"), W(".")]],
  ["$7x + 9$", [M("7x + 9")]],
  ["if $7x + 9$ is even, then $x$ is odd", [W("if "), M("7x + 9"), W(" is even, then "), M("x"), W(" is odd")]],
  ["$2 \\cdot 3$", [M("2 \\cdot 3")]],
  ["$2 + 3$ is five, not $5 and $6.", [M("2 + 3"), W(" is five, not $5 and $6.")]],
  ["$3$", [M("3")]],
  ["the first $3$ terms", [W("the first "), M("3"), W(" terms")]],
  ["$x$ and $y$", [M("x"), W(" and "), M("y")]],
  ["$ x^2 $ grows", [M("x^2"), W(" grows")]],
  ["$3.5$", [M("3.5")]],
  ["The decimals $1, 1.4, 1.41, \\dots$ of $\\sqrt{2}$", [W("The decimals "), M("1, 1.4, 1.41, \\dots"), W(" of "), M("\\sqrt{2}")]],
  ["for $1$, $2$ and $3$", [W("for "), M("1"), W(", "), M("2"), W(" and "), M("3")]],
  ["$10^6$ steps", [M("10^6"), W(" steps")]],
  ["$2(x+1)$", [M("2(x+1)")]],
  ["A \\$ sign and $x$", [W("A $ sign and "), M("x")]],
  ["\\(a + b\\) and \\[c\\]", [M("a + b"), W(" and "), M("c")]],
  ["$$\\int_0^1 x\\,dx$$", [M("\\int_0^1 x\\,dx")]],
  ["An empty $$ pair.", [W("An empty $$ pair.")]],
  ["Plain words.", [W("Plain words.")]],
];

for (const [text, parts] of CASES) {
  test(JSON.stringify(text), () => {
    expect(splitInlineMath(text)).toEqual(parts as { math: boolean; text: string }[]);
  });
}

test("a dollar sign is money only before an amount and nothing more", () => {
  const cases: [string, boolean][] = [
    ["$5", true], ["$5 and", true], ["$5.", true], ["$5, then", true], ["$5 ", true],
    ["$3$", false], ["$7x", false], ["$2 + 3$", false], ["$2 \\cdot 3$", false], ["$x$", false], ["$5 m$", false], ["$5.$", false], ["$1, 1.4$", false], ["$5).", true], ["a", false],
  ];
  for (const [text, want] of cases) expect({ text, money: moneyAt(text, 0) }).toEqual({ text, money: want });
});
