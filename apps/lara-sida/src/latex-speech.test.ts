import { expect, test } from "bun:test";
import { latexSpeech } from "./latex-speech.ts";

const cases: Array<[latex: string, spoken: string]> = [
  ["x^2+1", "x squared plus 1"],
  ["\\frac{1}{2}", "1 over 2"],
  ["\\frac{a+b}{c}", "the fraction a plus b over c end fraction"],
  ["\\sqrt{x}", "the square root of x"],
  ["\\sqrt[3]{x+1}", "the cube root of x plus 1 end root"],
  ["x_1 = -\\frac{b}{2a}", "x sub 1 equals minus the fraction b over 2 a end fraction"],
  ["e^{i\\pi}+1=0", "e to the power i pi end power plus 1 equals 0"],
  ["x^n", "x to the power n"],
  ["\\sin^2\\theta + \\cos^2\\theta = 1", "sine squared theta plus cosine squared theta equals 1"],
  ["a \\le b \\neq c", "a is less than or equal to b is not equal to c"],
  ["\\left( x+3 \\right)^2", "open paren x plus 3 close paren squared"],
  ["\\Delta y", "capital delta y"],
  ["3.5\\text{ cm}", "3.5 cm"],
  ["\\unknowncmd", "unknowncmd"],
  ["x^23", "x squared 3"],
  ["\\begin{cases} 0 & \\mbox{when $t<-3$} \\\\ t & \\mbox{otherwise} \\end{cases}", "cases 0 when t is less than minus 3 new line t otherwise end cases"],
];

test("common LaTeX is spoken in words", () => {
  for (const [latex, spoken] of cases) expect({ latex, said: latexSpeech(latex) }).toEqual({ latex, said: spoken });
});

test("no raw LaTeX marks reach the spoken form", () => {
  for (const [latex] of cases) expect(latexSpeech(latex)).not.toMatch(/[\\{}^_]/);
  expect(latexSpeech("")).toBe("");
});
