import { describe, expect, test } from "bun:test";
import { parseTolerant, splitInlineMath } from "kvot";
import { mendInline, unmatched } from "./math-repair.ts";

/** kvot's own check, as the page makes it. */
const reads = (latex: string): boolean => parseTolerant(latex).errors.length === 0;
/** The sentence as the page shows it: formulas between $ signs, words as they are. */
const shown = (text: string): string => mendInline(splitInlineMath(text), reads).map((p) => (p.math ? "$" + p.text + "$" : p.text)).join("");

describe("brackets a formula leaves open or closes", () => {
  test.each([
    ["k)=n!/(k!(n-k)!)", { open: 0, close: 1 }],
    ["e^(ln", { open: 1, close: 0 }],
    ["\\{x\\}", { open: 0, close: 0 }],
    ["f(x)", { open: 0, close: 0 }],
  ] as const)("%s", (latex, want) => {
    expect(unmatched(latex)).toEqual(want);
  });
});

// One row for each class of the course audit's failing formulas, as the page now shows it.
describe("a formula that does not read, mended or shown as words", () => {
  test.each([
    ["cut after its opener: the words before give it", "The count C(n, $k)=n!/(k!(n−k)!)$ of subsets.", "The count $C(n, k)=n!/(k!(n−k)!)$ of subsets."],
    ["cut before its closer: the words after give it", "Then $e^(ln$ x) is x.", "Then $e^(ln x)$ is x."],
    ["cut so far that nothing near completes it: words, never error marks", "So $k)=n!/(k!$ is it.", "So k)=n!/(k! is it."],
    ["Unicode inside: reads as it is", "Its integral $∫f(x)dx=F(x)+C$ here.", "Its integral $∫f(x)dx=F(x)+C$ here."],
    ["a double subscript: reads", "Call $.decode_{to}_{code}()$ now.", "Call $.decode_{to}_{code}()$ now."],
    ["a backslash as set difference: reads", "So $A\\A=∅$ always.", "So $A\\A=∅$ always."],
    ["primes after a superscript: reads", "Solve $ax^{2}''+bx'+c=0$.", "Solve $ax^{2}''+bx'+c=0$."],
    ["a missing argument: words, not mended from plain words", "Then $b^2\\pmod$ n holds.", "Then b^2\\pmod n holds."],
    ["a formula that reads: left alone", "Here $x^2$ and C(n, k).", "Here $x^2$ and C(n, k)."],
    ["the words that would complete it are plain words: words", "So (9 choose $4)=126$ ways.", "So (9 choose 4)=126 ways."],
    ["a brace cut off before its closer", "So $e^{λ1$ t} solves it.", "So $e^{λ1 t}$ solves it."],
    ["a command may be taken in", "Then (\\cos $x)^2$ is it.", "Then $(\\cos x)^2$ is it."],
  ] as const)("%s", (_, given, want) => {
    expect(shown(given)).toBe(want);
  });

  test("a display formula that does not read is words too", () => {
    expect(mendInline([{ math: true, text: "\\frac{", display: true }], reads)).toEqual([{ math: false, text: "\\frac{" }]);
  });
});
