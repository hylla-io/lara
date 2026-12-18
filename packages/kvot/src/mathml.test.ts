import { describe, expect, test } from "bun:test";
import { toMathML } from "./mathml.ts";
import { parseTolerant } from "./parse.ts";
import type { RowNode } from "./tree.ts";

const OPEN = '<math xmlns="http://www.w3.org/1998/Math/MathML">';
const ml = (source: string): string => toMathML(parseTolerant(source).tree);

/** Formula, then the MathML inside <math>. */
const CASES: readonly [string, string][] = [
  ["x^2+1", "<msup><mi>x</mi><mn>2</mn></msup><mo>+</mo><mn>1</mn>"],
  ["a-b", "<mi>a</mi><mo>−</mo><mi>b</mi>"],
  ["\\frac{a}{b}", "<mfrac><mi>a</mi><mi>b</mi></mfrac>"],
  ["\\dfrac{1}{x+1}", "<mfrac displaystyle=\"true\"><mn>1</mn><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow></mfrac>"],
  ["\\sqrt{x}", "<msqrt><mi>x</mi></msqrt>"],
  ["\\sqrt[3]{x}", "<mroot><mi>x</mi><mn>3</mn></mroot>"],
  ["x_{ij}^{n}", "<msubsup><mi>x</mi><mrow><mi>i</mi><mi>j</mi></mrow><mi>n</mi></msubsup>"],
  ["f''", "<msup><mi>f</mi><mo>′′</mo></msup>"],
  ["f'^2", "<msup><mi>f</mi><mrow><mo>′</mo><mn>2</mn></mrow></msup>"],
  ["\\sum_{i=1}^n i", "<munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover><mi>i</mi>"],
  ["\\int_0^1 f\\,dx", "<msubsup><mo>∫</mo><mn>0</mn><mn>1</mn></msubsup><mi>f</mi><mspace width=\"0.167em\"/><mi>d</mi><mi>x</mi>"],
  ["\\lim_{x\\to 0} x", "<munder><mo movablelimits=\"true\">lim</mo><mrow><mi>x</mi><mo>→</mo><mn>0</mn></mrow></munder><mi>x</mi>"],
  ["\\sin x", "<mi>sin</mi><mo>&#x2061;</mo><mi>x</mi>"],
  ["\\operatorname{sgn} x", "<mi>sgn</mi><mo>&#x2061;</mo><mi>x</mi>"],
  ["(x)", "<mrow><mo fence=\"true\" form=\"prefix\" stretchy=\"false\">(</mo><mi>x</mi><mo fence=\"true\" form=\"postfix\" stretchy=\"false\">)</mo></mrow>"],
  ["\\left(x\\right.", "<mrow><mo fence=\"true\" form=\"prefix\" stretchy=\"true\">(</mo><mi>x</mi></mrow>"],
  ["|x|", "<mrow><mo fence=\"true\" form=\"prefix\" stretchy=\"false\">|</mo><mi>x</mi><mo fence=\"true\" form=\"postfix\" stretchy=\"false\">|</mo></mrow>"],
  ["\\|v\\|", "<mrow><mo fence=\"true\" form=\"prefix\" stretchy=\"false\">‖</mo><mi>v</mi><mo fence=\"true\" form=\"postfix\" stretchy=\"false\">‖</mo></mrow>"],
  ["a \\mid b", "<mi>a</mi><mo>∣</mo><mi>b</mi>"],
  ["\\mathbb{R}", "<mi>ℝ</mi>"],
  ["\\mathbf{v}", "<mi>𝐯</mi>"],
  ["\\mathcal{L}", "<mi>ℒ</mi>"],
  ["\\mathrm{d}x", "<mi mathvariant=\"normal\">d</mi><mi>x</mi>"],
  ["\\Gamma\\alpha\\infty", "<mi mathvariant=\"normal\">Γ</mi><mi>α</mi><mi>∞</mi>"],
  ["\\text{if } x", "<mtext>if </mtext><mi>x</mi>"],
  ["\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}", "<mrow><mo fence=\"true\" form=\"prefix\" stretchy=\"true\">(</mo><mtable><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr><mtr><mtd><mi>c</mi></mtd><mtd><mi>d</mi></mtd></mtr></mtable><mo fence=\"true\" form=\"postfix\" stretchy=\"true\">)</mo></mrow>"],
  ["\\begin{cases}1&x\\\\0&y\\end{cases}", "<mrow><mo fence=\"true\" form=\"prefix\" stretchy=\"true\">{</mo><mtable columnalign=\"left left\"><mtr><mtd><mn>1</mn></mtd><mtd><mi>x</mi></mtd></mtr><mtr><mtd><mn>0</mn></mtd><mtd><mi>y</mi></mtd></mtr></mtable></mrow>"],
  ["\\begin{array}{c|l}1&2\\end{array}", "<mrow><mtable columnalign=\"center left\" columnlines=\"solid\"><mtr><mtd><mn>1</mn></mtd><mtd><mn>2</mn></mtd></mtr></mtable></mrow>"],
  ["\\begin{aligned}x&=1\\end{aligned}", "<mtable columnalign=\"right left\" displaystyle=\"true\"><mtr><mtd><mi>x</mi></mtd><mtd><mo>=</mo><mn>1</mn></mtd></mtr></mtable>"],
  ["a<b", "<mi>a</mi><mo>&lt;</mo><mi>b</mi>"],
  ["\\foo", "<merror><mtext>\\foo</mtext></merror>"],
  ["{a", "<mrow><mi>a</mi><merror><mtext>missing }</mtext></merror></mrow>"],
];

/** Why the text is not one well-formed, escaped XML element; undefined when it is. */
function notWellFormed(xml: string): string | undefined {
  const stack: string[] = [];
  const tagPattern = /<(\/?)([a-z]+)((?:\s+[a-z]+="[^"<&]*")*)\s*(\/?)>/g;
  let last = 0;
  for (const m of xml.matchAll(tagPattern)) {
    const text = xml.slice(last, m.index);
    if (/[<>]/.test(text) || /&(?!(?:amp|lt|gt|quot|#39|#x2061);)/.test(text)) return "raw markup in text: " + text;
    last = m.index + m[0].length;
    const [, close, name = "", , selfClose] = m;
    if (selfClose) continue;
    if (close) {
      if (stack.pop() !== name) return "unbalanced </" + name + ">";
    } else stack.push(name);
  }
  if (last !== xml.length) return "text after the root";
  return stack.length === 0 ? undefined : "unclosed " + stack.join(",");
}

describe("toMathML", () => {
  for (const [source, inner] of CASES) {
    test(source, () => {
      expect(ml(source)).toBe(OPEN + inner + "</math>");
    });
  }

  test("display block", () => {
    expect(toMathML(parseTolerant("x").tree, { display: "block" })).toBe(
      '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mi>x</mi></math>',
    );
  });

  test("text, names and error sources are escaped", () => {
    expect(ml("\\text{a<b & \"c\" 'd'}")).toBe(OPEN + "<mtext>a&lt;b &amp; &quot;c&quot; &#39;d&#39;</mtext></math>");
    expect(ml("\\operatorname{<b>}")).toBe(OPEN + "<mi>&lt;b&gt;</mi></math>");
    const tree: RowNode = {
      kind: "row",
      items: [{ kind: "error", message: "bad", source: "</math><script>&", start: 0, end: 1 }],
    };
    expect(toMathML(tree)).toBe(OPEN + "<merror><mtext>&lt;/math&gt;&lt;script&gt;&amp;</mtext></merror></math>");
  });

  test("the checker catches what it should", () => {
    expect(notWellFormed("<math><mi>a</mi></math>")).toBeUndefined();
    expect(notWellFormed("<math><mi>a<</mi></math>")).toBeDefined();
    expect(notWellFormed("<math><mi>a</mo></math>")).toBeDefined();
    expect(notWellFormed("<math><mi>&b</mi></math>")).toBeDefined();
  });

  test("every case and every seeded random source gives well-formed, escaped MathML", () => {
    for (const [source] of CASES) expect(notWellFormed(ml(source))).toBeUndefined();
    const pieces = ["{", "}", "(", ")", "|", "\\|", "^", "_", "'", "&", "<", ">", "\"", "x", "1", "\\frac", "\\sqrt", "\\left",
      "\\right", "\\begin{matrix}", "\\end{matrix}", "\\text{", "\\mathbb", "\\sum", "\\int", "\\foo", "\\operatorname{", "\\\\"];
    let seed = 99;
    const next = (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let k = 0; k < 2000; k++) {
      let source = "";
      for (let j = Math.floor(next() * 14); j > 0; j--) source += pieces[Math.floor(next() * pieces.length)] ?? "";
      const why = notWellFormed(ml(source));
      if (why !== undefined) throw new Error(JSON.stringify(source) + ": " + why);
    }
  });

  test("deep trees do not throw", () => {
    for (const source of ["{".repeat(20000), "\\frac{".repeat(20000), "x^{".repeat(20000), "\\left(".repeat(5000)]) {
      expect(notWellFormed(ml(source))).toBeUndefined();
    }
  });
});
