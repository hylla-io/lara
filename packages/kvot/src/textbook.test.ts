import { describe, expect, test } from "bun:test";
import { COVERAGE } from "./coverage.data.ts";
import { roughGlyphs } from "./glyphs.ts";
import { layoutMath, type PlacedItem } from "./layout.ts";
import { toMathML } from "./mathml.ts";
import { parseTolerant } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { equalShape } from "./shape.ts";
import { toSpeech } from "./speech.ts";
import { toSympy } from "./sympy.ts";
import { must } from "./testing.ts";

const lay = (source: string, display = true) => layoutMath(must(source), { glyphs: roughGlyphs, display });
const said = (source: string): string => toSpeech(must(source));
const code = (source: string, functions?: readonly string[]): string => {
  const r = toSympy(must(source), functions ? { functions } : {});
  return r.ok ? r.code : "NO: " + r.reason;
};
const rules = (items: readonly PlacedItem[]) => items.filter((i) => i.kind === "rule");
const glyph = (items: readonly PlacedItem[], symbol: string): PlacedItem => {
  const it = items.find((i) => i.symbol === symbol);
  if (!it) throw new Error("no " + symbol);
  return it;
};

describe("unknown input degrades to visible, marked text", () => {
  test("an unknown command is an error node holding its source; what follows it is kept", () => {
    const { tree, errors } = parseTolerant("\\foo{x + 1} = 2");
    expect(errors.map((e) => e.message)).toEqual(["unknown command \\foo"]);
    expect(serialise(tree)).toContain("x + 1");
    const glyphs = layoutMath(tree, { glyphs: roughGlyphs }).items.map((i) => i.symbol).join("");
    expect(glyphs).toContain("\\foo");
    expect(glyphs).toContain("x+1=2");
    expect(toMathML(tree)).toContain("<merror><mtext>\\foo</mtext></merror>");
    expect(toSpeech(tree)).toBe("error, unknown command \\foo x plus one equals two");
  });

  test("an unknown environment keeps its whole source as one error", () => {
    const { tree, errors } = parseTolerant("\\begin{tikzcd} A \\arrow[r] & B \\end{tikzcd}");
    expect(errors[0]?.message).toBe("unknown environment tikzcd");
    const node = tree.items[0];
    expect(node?.kind === "error" && node.source).toBe("\\begin{tikzcd} A \\arrow[r] & B \\end{tikzcd}");
  });

  test("a bad colour, a bad dimension and a stray \\not are errors, and the math around them stays", () => {
    for (const [source, message, kept] of [
      ["\\color{notacolour!x} y", "unknown colour notacolour!x", "y"],
      ["a \\hspace{wide} b", "expected a dimension such as 1em", "b"],
      ["\\not x", "\\not must come before a relation", "x"],
    ] as const) {
      const { tree, errors } = parseTolerant(source);
      expect(errors[0]?.message).toBe(message);
      expect(serialise(tree)).toContain(kept);
    }
  });

  test("half-written textbook formulas never throw, in any function, and survive a trusted round trip", () => {
    for (const c of COVERAGE) {
      for (let end = 1; end < c.latex.length; end += 3) {
        const { tree } = parseTolerant(c.latex.slice(0, end));
        layoutMath(tree, { glyphs: roughGlyphs, display: true });
        toSpeech(tree);
        toMathML(tree);
        toSympy(tree);
        const again = parseTolerant(serialise(tree), { trusted: true }).tree;
        if (!equalShape(tree, again)) throw new Error("round trip changed " + c.latex.slice(0, end) + " into " + serialise(tree));
      }
    }
  });
});

describe("layout of textbook structures", () => {
  test("a stretched delimiter carries a path the full height of its body; a plain one does not", () => {
    const tall = lay("\\left( \\frac{\\frac{a}{b}}{\\frac{c}{d}} \\right)").items.filter((i) => i.kind === "delimiter");
    expect(tall).toHaveLength(2);
    for (const d of tall) {
      expect(d.path).toMatch(/^M/);
      expect(d.height + d.depth).toBeGreaterThan(2);
    }
    expect(lay("(x)").items.filter((i) => i.path !== undefined)).toEqual([]);
  });

  test("every delimiter \\left takes draws a path when stretched", () => {
    const delims = ["(", ")", "[", "]", "\\{", "\\}", "|", "\\|", "\\langle", "\\rangle", "\\lfloor", "\\rfloor", "\\lceil", "\\rceil", "/", "\\backslash", "\\uparrow", "\\downarrow", "\\updownarrow", "\\Uparrow", "\\Downarrow", "\\Updownarrow", "\\lgroup", "\\rgroup"];
    for (const d of delims) {
      const items = lay("\\left" + d + " \\begin{matrix} a \\\\ b \\\\ c \\end{matrix} \\right.").items;
      const delim = items.find((i) => i.kind === "delimiter");
      expect(delim?.path ?? "none for " + d).toMatch(/^M/);
    }
  });

  test("an augmented matrix draws one vertical rule between its last two columns", () => {
    const { items } = lay("\\left[\\begin{array}{cc|c} 1 & 2 & 3 \\\\ 4 & 5 & 6 \\end{array}\\right]");
    const [rule, ...more] = rules(items);
    expect(more).toEqual([]);
    if (!rule) throw new Error("no rule");
    const two = glyph(items, "2");
    const three = glyph(items, "3");
    expect(rule.x).toBeGreaterThan(two.x + two.width);
    expect(rule.x + rule.width).toBeLessThan(three.x);
    expect(rule.height + rule.depth).toBeGreaterThan(two.height + two.depth);
  });

  test("\\hline draws a horizontal rule between rows across the table", () => {
    const { items, width } = lay("\\begin{array}{cc} a & b \\\\ \\hline c & d \\end{array}");
    const [rule] = rules(items);
    const a = glyph(items, "a");
    const c = glyph(items, "c");
    expect(rule?.width).toBeCloseTo(width);
    expect(rule?.y ?? 0).toBeGreaterThan(a.y + a.depth);
    expect(rule?.y ?? 0).toBeLessThan(c.y - c.height);
  });

  test("rows sit on their own baselines, cells of a row share one, columns align as the spec says", () => {
    const { items } = lay("\\begin{array}{rl} 1 & aaa \\\\ 222 & b \\end{array}");
    const one = glyph(items, "1");
    const twos = items.filter((i) => i.symbol === "2");
    const a = glyph(items, "a");
    const b = glyph(items, "b");
    expect(one.y).toBe(a.y);
    expect(b.y).toBeGreaterThan(a.y);
    expect(one.x + one.width).toBeCloseTo((twos.at(-1)?.x ?? 0) + (twos.at(-1)?.width ?? 0));
    expect(a.x).toBeCloseTo(b.x);
  });

  test("a tag sits at the right end of its line, on that line's baseline", () => {
    const { items } = lay("\\begin{align} x &= 1 \\tag{1} \\\\ y &= 22 \\end{align}");
    const open = glyph(items, "(");
    const x = glyph(items, "x");
    const twos = items.filter((i) => i.symbol === "2");
    expect(open.y).toBe(x.y);
    for (const t of twos) expect(open.x).toBeGreaterThan(t.x + t.width);
  });

  test("gather centres its lines; multline sets the first left and the last right", () => {
    const g = lay("\\begin{gather} a \\\\ bbbbb \\end{gather}").items;
    const a = glyph(g, "a");
    const bs = g.filter((i) => i.symbol === "b");
    expect(a.x + a.width / 2).toBeCloseTo(((bs[0]?.x ?? 0) + (bs.at(-1)?.x ?? 0) + (bs.at(-1)?.width ?? 0)) / 2);
    const m = lay("\\begin{multline} a \\\\ bbbbb \\\\ c \\end{multline}").items;
    const cs = glyph(m, "c");
    const bm = m.filter((i) => i.symbol === "b");
    expect(glyph(m, "a").x).toBeCloseTo(0);
    expect(cs.x + cs.width).toBeCloseTo((bm.at(-1)?.x ?? 0) + (bm.at(-1)?.width ?? 0));
  });

  test("an underbrace's label sits below the brace, an overbrace's above", () => {
    const under = lay("\\underbrace{a + b}_{n}").items;
    const brace = under.find((i) => i.symbol === "⏟");
    const n = glyph(under, "n");
    expect(brace?.path).toMatch(/^M/);
    expect(n.y - n.height).toBeGreaterThan((brace?.y ?? 0) + (brace?.depth ?? 0));
    const over = lay("\\overbrace{a + b}^{k}").items;
    const top = over.find((i) => i.symbol === "⏞");
    expect(glyph(over, "k").y + glyph(over, "k").depth).toBeLessThan((top?.y ?? 0) - (top?.height ?? 0) + 1e-9);
  });

  test("an x-arrow grows under a long label; accents sit over their letter", () => {
    const short = lay("A \\xrightarrow{f} B").items.find((i) => i.symbol === "→");
    const long = lay("A \\xrightarrow{\\text{isomorphism}} B").items.find((i) => i.symbol === "→");
    expect((long?.width ?? 0)).toBeGreaterThan((short?.width ?? 0) + 2);
    const items = lay("\\hat{x}").items;
    const hat = glyph(items, "ˆ");
    const x = glyph(items, "x");
    expect(hat.x).toBeGreaterThanOrEqual(x.x);
    expect(hat.x).toBeLessThan(x.x + x.width);
  });

  test("a box is four rules around its body; colour reaches every item inside", () => {
    expect(rules(lay("\\boxed{x}").items)).toHaveLength(4);
    const items = lay("\\textcolor{red}{\\frac{a}{b}} + c").items;
    expect(items.filter((i) => i.color === "#ff0000").map((i) => i.kind).sort()).toEqual(["glyph", "glyph", "rule"]);
    expect(glyph(items, "c").color).toBeUndefined();
  });

  test("the bar of an evaluation is as tall as what it evaluates", () => {
    const { items } = lay("\\frac{x^3}{3} \\Big|_0^1");
    const bar = items.find((i) => i.kind === "delimiter" && i.symbol === "|");
    const three = items.filter((i) => i.symbol === "3").at(-1);
    expect(bar?.depth ?? 0).toBeGreaterThanOrEqual((three?.y ?? 0) + (three?.depth ?? 0) - 0.06);
    expect(glyph(items, "1").x).toBeGreaterThan((bar?.x ?? 0) + (bar?.width ?? 0) - 1e-9);
  });

  test("display \\max and \\operatorname* set their scripts underneath", () => {
    for (const source of ["\\max_{i} x", "\\operatorname*{arg\\,max}_{i} x"]) {
      const items = lay(source).items;
      const i = glyph(items, "i");
      const m = glyph(items, "m");
      expect(i.y).toBeGreaterThan(m.y + m.depth);
    }
    expect(lay("\\operatorname*{arg\\,max}_{i} x").items.map((i) => i.symbol).join("")).toContain("arg max");
  });

  test("a phantom keeps its space and draws nothing", () => {
    const with_ = lay("\\phantom{xx} y");
    expect(with_.items.map((i) => i.symbol)).toEqual(["y"]);
    expect(glyph(with_.items, "y").x).toBeGreaterThan(0.9);
  });
});

describe("speech of textbook structures", () => {
  const CASES: readonly [string, string][] = [
    ["\\frac{dy}{dx}", "the derivative of y with respect to x"],
    ["\\frac{d}{dx} x^2", "the derivative with respect to x of x squared"],
    ["\\frac{d^2 y}{dx^2}", "the second derivative of y with respect to x"],
    ["\\frac{\\partial^2 f}{\\partial x \\partial y}", "the second partial derivative of f with respect to x and y"],
    ["\\nabla \\cdot \\mathbf{F}", "the divergence of bold capital F"],
    ["\\nabla \\times \\mathbf{F}", "the curl of bold capital F"],
    ["\\nabla f", "the gradient of f"],
    ["\\nabla^2 u", "the Laplacian of u"],
    ["\\binom{n}{k}", "n choose k"],
    ["30^\\circ", "thirty degrees"],
    ["A^{\\top}", "capital A transpose"],
    ["f^{-1}(x)", "f inverse open paren x close paren"],
    ["y^{(4)}", "y derivative of order four"],
    ["\\left. x^2 \\right|_0^1", "x squared, evaluated from zero to one"],
    ["\\frac{x^3}{3} \\Big|_0^1", "the fraction with numerator x cubed and denominator three, end fraction, evaluated from zero to one"],
    ["\\left[\\begin{array}{cc|c} 1 & 2 & 3 \\\\ 0 & 1 & 4 \\end{array}\\right]", "the two by three augmented matrix with a vertical line after column two: row one: one, two, three; row two: zero, one, four; end augmented matrix"],
    ["\\begin{align} x &= 1 \\tag{1} \\\\ y &= 2 \\end{align}", "line one: x equals one, equation 1; line two: y equals two"],
    ["\\begin{multline} a + b \\\\ + c \\end{multline}", "line one: a plus b; line two: plus c"],
    ["\\forall x \\in \\mathbb{R}, x^2 \\ge 0", "for all x in the real numbers, x squared is greater than or equal to zero"],
    ["\\sum_{i \\in S} a_i", "the sum over i in capital S of a sub i"],
    ["a \\equiv b \\pmod{n}", "a is equivalent to b modulo n"],
    ["A \\xrightarrow{f} B", "capital A right arrow labelled f capital B"],
    ["x \\stackrel{\\text{def}}{=} y", "x is defined as y"],
    ["\\lim_{x \\to 0^+} f", "the limit as x approaches zero from the right of f"],
    ["\\vec{v} + \\hat{x}", "vector v plus x hat"],
    ["\\underbrace{a + b}_{n}", "a plus b, with a brace under it labelled n"],
    ["\\textcolor{red}{x}", "in red: x, end red"],
    ["n \\nmid m", "n does not divide m"],
    ["a \\not\\equiv b", "a is not equivalent to b"],
    ["\\text{if $x > 0$}", "if x is greater than zero"],
    ["\\operatorname{tr}(A)", "the trace of capital A"],
  ];
  for (const [source, words] of CASES) {
    test(source, () => {
      expect(said(source)).toBe(words);
    });
  }
});

describe("MathML of textbook structures", () => {
  test("binomials, accents, boxes, colour, stacks, limits and labelled lines", () => {
    expect(toMathML(must("\\binom{n}{k}"))).toContain('<mfrac linethickness="0">');
    expect(toMathML(must("\\hat{x}"))).toContain('<mover accent="true"><mi>x</mi><mo stretchy="false">ˆ</mo></mover>');
    expect(toMathML(must("\\boxed{x}"))).toContain('<menclose notation="box">');
    expect(toMathML(must("\\textcolor{red}{x}"))).toContain('<mstyle mathcolor="#ff0000">');
    expect(toMathML(must("A \\xrightarrow{f} B"))).toContain('<mover><mo stretchy="true">→</mo><mi>f</mi></mover>');
    expect(toMathML(must("\\max_{i} x"))).toContain("<munder><mi>max</mi><mi>i</mi></munder>");
    expect(toMathML(must("\\begin{align} x &= 1 \\tag{1} \\end{align}"))).toContain("<mlabeledtr><mtd><mtext>(1)</mtext></mtd>");
    expect(toMathML(must("\\begin{array}{cc} a & b \\\\ \\hline c & d \\end{array}"))).toContain('rowlines="solid"');
  });
});

describe("SymPy of textbook structures", () => {
  const CASES: readonly [string, string, (readonly string[])?][] = [
    ["\\int_0^1 \\int_0^x xy \\, dy \\, dx", "Integral(Integral(x*y, (y, 0, x)), (x, 0, 1))"],
    ["\\sum_{i=1}^{n} x_i^2", "Sum(Indexed(IndexedBase('x'), i)**2, (i, 1, n))"],
    ["a \\bmod b", "Mod(a, b)"],
    ["(2n)!!", "factorial2((2*n))"],
    ["\\binom{n}{2}", "binomial(n, 2)"],
    ["\\sin\\frac{x}{2} e^{x}", "sin(x/2)*e**x"],
    ["\\mathbb{R}", "S.Reals"],
    ["\\mathbb{Z}/n\\mathbb{Z}", "NO: a number set in arithmetic, such as a quotient, has no SymPy form"],
    ["f^{-1}(x)", "NO: a power of -1 before parentheses may mean an inverse function"],
    ["dz = f_x\\,dx + f_y\\,dy", "NO: a differential such as dx has no SymPy form outside an integral"],
    ["\\left[\\begin{array}{c|c} 1 & 2 \\end{array}\\right]", "NO: a matrix with rules, such as an augmented matrix, has no SymPy form"],
    ["\\frac{x^3}{3} \\Big|_0^1", "NO: an evaluation bar has no SymPy form"],
    ["\\boxed{x = 2}", "Eq(x, 2)"],
    ["x \\quad y", "NO: a wide space separates expressions"],
  ];
  for (const [source, expected, functions] of CASES) {
    test(source, () => {
      expect(code(source, functions)).toBe(expected);
    });
  }
});
