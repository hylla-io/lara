import { expect, test } from "bun:test";
import { displayLatex, latexRows } from "./latex-lines.ts";
import { stepLines } from "./canvas.ts";

test("latexRows splits at \\\\, \\newline and a plain newline between written lines, never inside braces or a matrix", () => {
  const cases: Array<[string, string[]]> = [
    ["x = 2", ["x = 2"]],
    ["2x + 3 = 7\n2x = 4\nx = 2", ["2x + 3 = 7", "2x = 4", "x = 2"]],
    ["2x + 3 = 7 \\\\ 2x = 5 \\\\ x = 2.5", ["2x + 3 = 7", "2x = 5", "x = 2.5"]],
    ["a = b\r\n\n\n  b = c  \n", ["a = b", "b = c"]],
    ["\\begin{aligned}\nx^2 &= 4 \\\\\nx &= 2\n\\end{aligned}", ["x^2 &= 4", "x &= 2"]],
    ["\\begin{aligned} a &= b\n &= c \\end{aligned}", ["a &= b", "&= c"]],
    ["\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} = A\nA^2 = 0", ["\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix} = A", "A^2 = 0"]],
    ["f(x) = \\begin{cases} 1 & x > 0 \\\\\n 0 & x \\le 0 \\end{cases}", ["f(x) = \\begin{cases} 1 & x > 0 \\\\ 0 & x \\le 0 \\end{cases}"]],
    ["\\frac{a}\n{b} = c", ["\\frac{a} {b} = c"]],
    ["a +\nb = c", ["a + b = c"]],
    ["\\text{so \\\\ not here}\ny = 1", ["\\text{so \\\\ not here}", "y = 1"]],
    ["x = 1 % a comment \\\\ not a break\ny = 2", ["x = 1", "y = 2"]],
    ["", []],
  ];
  for (const [latex, rows] of cases) expect({ latex, rows: latexRows(latex) }).toEqual({ latex, rows });
});

test("stepLines takes the same rows: a plain newline is a step, as \\\\ is", () => {
  expect(stepLines("2x + 3 = 7\n2x = 4\nx = 2")).toEqual(["2x + 3 = 7", "2x = 4", "x = 2"]);
  expect(stepLines("\\begin{aligned}\n(a+b)^2 &= (a+b)(a+b)\n&= a^2 + 2ab + b^2\n\\end{aligned}")).toEqual(["(a+b)^2 = (a+b)(a+b)", "(a+b)^2 = a^2 + 2ab + b^2"]);
  expect(stepLines("\\begin{bmatrix} 1 \\\\ 2 \\end{bmatrix} = v")).toEqual(["\\begin{bmatrix} 1 \\\\ 2 \\end{bmatrix} = v"]);
});

test("displayLatex stacks several lines, aligned at the first relation sign when every line has one", () => {
  const cases: Array<[string, string]> = [
    ["x = 2", "x = 2"],
    ["2x + 3 = 7\n2x = 4\nx = 2", "\\begin{aligned}2x + 3 &= 7 \\\\ 2x &= 4 \\\\ x &= 2\\end{aligned}"],
    ["2x + 3 = 7 \\\\ 2x = 5", "\\begin{aligned}2x + 3 &= 7 \\\\ 2x &= 5\\end{aligned}"],
    ["a \\le b\n\\le c", "\\begin{aligned}a &\\le b \\\\ &\\le c\\end{aligned}"],
    ["\\{x = 1\\} \\cup B\nB = \\{2\\}", "\\begin{aligned}\\{x &= 1\\} \\cup B \\\\ B &= \\{2\\}\\end{aligned}"],
    ["\\frac{a=b}{2} = 1\nc = 2", "\\begin{aligned}\\frac{a=b}{2} &= 1 \\\\ c &= 2\\end{aligned}"],
    ["x^2 + 1\nx + 1", "\\begin{aligned}&x^2 + 1 \\\\ &x + 1\\end{aligned}"],
    ["\\begin{aligned} a &= b \\\\ &= c \\end{aligned}", "\\begin{aligned} a &= b \\\\ &= c \\end{aligned}"],
    ["\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}", "\\begin{pmatrix} 1 \\\\ 2 \\end{pmatrix}"],
    ["\\begin{aligned}\na &= b\n&= c\n\\end{aligned}", "\\begin{aligned}a &= b \\\\ &= c\\end{aligned}"],
    ["\\begin{gathered} x \\\\ y \\end{gathered}", "\\begin{gathered} x \\\\ y \\end{gathered}"],
  ];
  for (const [latex, shown] of cases) expect({ latex, shown: displayLatex(latex) }).toEqual({ latex, shown });
});
