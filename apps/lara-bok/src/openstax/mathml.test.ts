import { describe, expect, test } from "bun:test";
import { mathToLatex, newTally } from "./mathml.ts";
import { first, parseXml } from "./xml.ts";

const latex = (inner: string, display = false) => {
  const t = newTally();
  const m = first(parseXml('<m:math' + (display ? ' display="block"' : "") + ">" + inner + "</m:math>"), "math")!;
  return { ...mathToLatex(m, t), tally: t };
};

describe("mathToLatex: the MathML OpenStax uses", () => {
  const cases: [string, string, string][] = [
    ["a fraction", "<m:mfrac><m:mn>1</m:mn><m:mi>x</m:mi></m:mfrac>", "\\frac{1}{x}"],
    ["a power", "<m:msup><m:mi>x</m:mi><m:mn>2</m:mn></m:msup>", "x^{2}"],
    ["a subscript and both", "<m:msub><m:mi>a</m:mi><m:mi>n</m:mi></m:msub><m:msubsup><m:mo>∫</m:mo><m:mn>0</m:mn><m:mn>1</m:mn></m:msubsup>", "a_{n}\\int_{0}^{1}"],
    ["a square root and a cube root", "<m:msqrt><m:mi>x</m:mi></m:msqrt><m:mroot><m:mi>y</m:mi><m:mn>3</m:mn></m:mroot>", "\\sqrt{x}\\sqrt[3]{y}"],
    ["a function name and Greek", "<m:mi>sin</m:mi><m:mi>θ</m:mi>", "\\sin \\theta"],
    ["a function name set as text", "<m:munder><m:mtext>lim</m:mtext><m:mrow><m:mi>x</m:mi><m:mo>→</m:mo><m:mn>1</m:mn></m:mrow></m:munder><m:mtext>sin</m:mtext><m:mi>x</m:mi>", "\\lim_{x\\to 1}\\sin x"],
    ["a limit", "<m:munder><m:mo>lim</m:mo><m:mrow><m:mi>x</m:mi><m:mo>→</m:mo><m:mn>0</m:mn></m:mrow></m:munder>", "\\lim_{x\\to 0}"],
    ["a sum with bounds", "<m:munderover><m:mo>∑</m:mo><m:mrow><m:mi>i</m:mi><m:mo>=</m:mo><m:mn>1</m:mn></m:mrow><m:mi>n</m:mi></m:munderover>", "\\sum_{i=1}^{n}"],
    ["signs", "<m:mo>−</m:mo><m:mn>3</m:mn><m:mo>≤</m:mo><m:mi>x</m:mi><m:mo>≠</m:mo><m:mn>∞</m:mn>", "-3\\le x\\ne \\infty"],
    ["text keeps its spaces outside the braces", "<m:mi>x</m:mi><m:mtext> if </m:mtext><m:mi>y</m:mi>", "x\\ \\text{if}\\ y"],
    ["a table", "<m:mtable><m:mtr><m:mtd><m:mi>a</m:mi></m:mtd><m:mtd><m:mi>b</m:mi></m:mtd></m:mtr><m:mtr><m:mtd><m:mi>c</m:mi></m:mtd></m:mtr></m:mtable>", "\\begin{array}{ll}a & b \\\\ c\\end{array}"],
    ["fences", '<m:mfenced open="[" close=")"><m:mn>0</m:mn><m:mn>1</m:mn></m:mfenced>', "[0,1)"],
    ["a bar and a vector", "<m:mover><m:mi>x</m:mi><m:mo>¯</m:mo></m:mover><m:mover><m:mi>v</m:mi><m:mo>→</m:mo></m:mover>", "\\overline{x}\\vec{v}"],
    ["a bold vector", '<m:mstyle mathvariant="bold"><m:mi>u</m:mi></m:mstyle>', "\\mathbf{u}"],
    ["a strike", '<m:menclose notation="updiagonalstrike"><m:mn>2</m:mn></m:menclose>', "\\cancel{2}"],
    ["primes", "<m:msup><m:mi>f</m:mi><m:mo>′</m:mo></m:msup><m:mo>(</m:mo><m:mi>x</m:mi><m:mo>)</m:mo>", "f'(x)"],
    ["braces of a set", "<m:mo>{</m:mo><m:mn>1</m:mn><m:mo>}</m:mo>", "\\{1\\}"],
  ];
  for (const [name, inner, want] of cases)
    test(name, () => {
      const r = latex(inner);
      expect(r.latex).toBe(want);
      expect(r.tally.elements.size + r.tally.symbols.size).toBe(0);
    });
  test("display is read from the math element", () => {
    expect(latex("<m:mi>x</m:mi>", true).display).toBe(true);
    expect(latex("<m:mi>x</m:mi>").display).toBe(false);
  });
  test("an element not handled keeps its content and is counted", () => {
    const r = latex("<m:mblink><m:mi>x</m:mi></m:mblink>");
    expect(r.latex).toBe("x");
    expect([...r.tally.elements]).toEqual([["mblink", 1]]);
  });
  test("a character with no LaTeX is kept and counted", () => {
    const r = latex("<m:mi>☃</m:mi>");
    expect(r.latex).toBe("☃");
    expect([...r.tally.symbols]).toEqual([["☃", 1]]);
  });
  test("an enclosure it cannot draw is counted as approximated", () => {
    const r = latex('<m:menclose notation="bottom left"><m:mn>4</m:mn></m:menclose>');
    expect(r.latex).toBe("4");
    expect([...r.tally.approximated]).toEqual([["menclose notation=bottom left", 1]]);
  });
});
