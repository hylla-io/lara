import { describe, expect, test } from "bun:test";
import { roughGlyphs } from "./glyphs.ts";
import { splitInlineMath } from "./inline.ts";
import { layoutMath } from "./layout.ts";
import { parse, parseTolerant } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { equalShape } from "./shape.ts";
import { toSpeech } from "./speech.ts";
import { bare, must } from "./testing.ts";
import { UNICODE_COMMANDS } from "./unicode.ts";

/** Unicode as course text writes it, then the LaTeX it must read the same as. */
const SAME: readonly [string, string][] = [
  ["∫f(x)dx=F(x)+C", "\\int f(x)dx=F(x)+C"],
  ["A_α", "A_\\alpha"],
  ["x≥0", "x\\ge0"],
  ["x ≤ y ≠ z", "x \\le y \\ne z"],
  ["a−b", "a-b"],
  ["a–b", "a-b"],
  ["2·3", "2\\cdot3"],
  ["2⋅3", "2\\cdot 3"],
  ["±1 ∓ 2 × 3 ÷ 4", "\\pm1 \\mp 2 \\times 3 \\div 4"],
  ["x²+y²", "x^2+y^2"],
  ["x²³", "x^{23}"],
  ["x⁻¹", "x^{-1}"],
  ["eⁱⁿ", "e^{in}"],
  ["x⁽ⁿ⁾", "x^{(n)}"],
  ["a₀", "a_0"],
  ["a₁₂", "a_{12}"],
  ["xₙ₊₁", "x_{n+1}"],
  ["aᵢⱼ", "a_{ij}"],
  ["a₀²", "a_0^2"],
  ["f′(x)", "f'(x)"],
  ["f’(x)", "f'(x)"],
  ["f″(x)", "f''(x)"],
  ["f‴", "f'''"],
  ["y′²", "y'^2"],
  ["n ∈ ℕ", "n \\in \\mathbb{N}"],
  ["x∈A", "x \\in A"],
  ["ℝ ℤ ℚ ℂ", "\\mathbb{R} \\mathbb{Z} \\mathbb{Q} \\mathbb{C}"],
  // Mathematical letters, as a book's text keeps them (the audit's last Unicode class).
  ["𝐅^S", "\\mathbf{F}^S"],
  ["𝒫ₘ(𝐅)=m+1", "\\mathcal{P}_m(\\mathbf{F})=m+1"],
  ["x∈𝔽", "x \\in \\mathbb{F}"],
  ["𝑥+𝑦", "x+y"],
  ["𝔤", "\\mathfrak{g}"],
  ["ℝ²", "\\mathbb{R}^2"],
  ["A ⊆ B", "A \\subseteq B"],
  ["A ⊂ B ⊃ C ⊇ D", "A \\subset B \\supset C \\supseteq D"],
  ["A∪B∩C", "A \\cup B \\cap C"],
  ["A ∖ B = ∅", "A \\setminus B = \\emptyset"],
  ["x ∉ A ∋ y", "x \\notin A \\ni y"],
  ["∀ε>0 ∃δ>0", "\\forall \\varepsilon>0 \\exists \\delta>0"],
  ["∄x", "\\nexists x"],
  ["x→∞", "x\\to\\infty"],
  ["p ⇒ q ⇔ ¬q ⇐ ¬p", "p \\Rightarrow q \\Leftrightarrow \\neg q \\Leftarrow \\neg p"],
  ["a ← b ↔ c ↦ d", "a \\gets b \\leftrightarrow c \\mapsto d"],
  ["p ∧ q ∨ r", "p \\wedge q \\vee r"],
  ["90°", "90^{\\circ}"],
  ["∂f/∂x", "\\partial f/\\partial x"],
  ["∇f", "\\nabla f"],
  ["√x", "\\sqrt{x}"],
  ["√(x+1)", "\\sqrt{x+1}"],
  ["√2", "\\sqrt{2}"],
  ["√16+1", "\\sqrt{16}+1"],
  ["√2.25", "\\sqrt{2.25}"],
  ["∛8", "\\sqrt[3]{8}"],
  ["∜x", "\\sqrt[4]{x}"],
  ["√{x+1}", "\\sqrt{x+1}"],
  ["∑_{i=1}^n i", "\\sum_{i=1}^n i"],
  ["∏_k k", "\\prod_k k"],
  ["∬_D f ∭ ∮", "\\iint_D f \\iiint \\oint"],
  ["a ⊕ b ⊗ c", "a \\oplus b \\otimes c"],
  ["l ⊥ m ∥ n", "l \\perp m \\parallel n"],
  ["∠A △ABC ≅ △DEF", "\\angle A \\triangle ABC \\cong \\triangle DEF"],
  ["a ∼ b ≃ c ∝ d", "a \\sim b \\simeq c \\propto d"],
  ["a ≈ b ≡ c", "a \\approx b \\equiv c"],
  ["f∘g", "f \\circ g"],
  ["⌊x⌋ + ⌈y⌉", "\\lfloor x \\rfloor + \\lceil y \\rceil"],
  ["⟨u,v⟩", "\\langle u,v \\rangle"],
  ["‖v‖", "\\|v\\|"],
  ["1, 2, …, n", "1, 2, \\ldots, n"],
  ["a₁ + ⋯ + aₙ", "a_1 + \\cdots + a_n"],
  ["α β γ δ ϵ ζ η θ ϑ ι κ λ μ ν ξ π ϖ ρ σ ς τ υ ϕ φ χ ψ ω",
    "\\alpha \\beta \\gamma \\delta \\epsilon \\zeta \\eta \\theta \\vartheta \\iota \\kappa \\lambda \\mu \\nu \\xi \\pi \\varpi \\rho \\sigma \\varsigma \\tau \\upsilon \\phi \\varphi \\chi \\psi \\omega"],
  ["Γ Δ Θ Λ Ξ Π Υ Φ Ψ Ω", "\\Gamma \\Delta \\Theta \\Lambda \\Xi \\Pi \\Upsilon \\Phi \\Psi \\Omega"],
  ["Α + Β = Ε", "A + B = E"],
  ["∆x", "\\Delta x"],
  // Σ the letter is \Sigma; Σ with a script at once is the sum.
  ["Σ", "\\Sigma"],
  ["Σ = 1", "\\Sigma = 1"],
  ["Σx", "\\Sigma x"],
  ["Σ_{i=1}^n i", "\\sum_{i=1}^n i"],
  ["Σ^n x", "\\sum^n x"],
  ["Σᵢ aᵢ", "\\sum_i a_i"],
  ["Σ ⁿ", "\\Sigma ^n"],
  // Other spaces separate as a space does.
  ["x\u00a0=\u2009y\u202f+\u200b1", "x = y + 1"],
];

describe("unicode: the same tree as the LaTeX spelling", () => {
  for (const [unicode, latex] of SAME) {
    test(unicode, () => {
      expect(bare(must(unicode))).toEqual(bare(must(latex)));
    });
  }

  test("each reading writes back as LaTeX that reads to the same tree", () => {
    for (const [unicode] of SAME) {
      const tree = must(unicode);
      expect(equalShape(must(serialise(tree)), tree)).toBe(true);
    }
  });

  test("a command from a character never glues to the letters after it", () => {
    expect(bare(must("∈A"))).toEqual(bare(must("\\in A")));
    expect(bare(must("αβx"))).toEqual(bare(must("\\alpha\\beta x")));
    expect(bare(must("∞x"))).toEqual(bare(must("\\infty x")));
  });

  test("a superscript character after a superscript is a double superscript", () => {
    const r = parse("x^2³");
    expect(r.ok ? [] : r.errors.map((e) => e.message)).toEqual(["double superscript"]);
  });

  test("a prime character after a bare superscript is the usual error", () => {
    const r = parse("x²′");
    expect(r.ok ? [] : r.errors.map((e) => e.message)).toEqual(["a prime must come before a superscript"]);
  });

  test("an unknown character names itself and its code point", () => {
    const cases: [string, string, number, number][] = [
      ["x ☃ 1", "unexpected character ☃ (U+2603)", 2, 3],
      ["x + 😀", "unexpected character 😀 (U+1F600)", 4, 6],
      ["a é b", "unexpected character é (U+00E9)", 2, 3],
    ];
    for (const [source, message, start, end] of cases) {
      const r = parse(source);
      expect(r.ok ? undefined : [r.error.message, r.error.start, r.error.end]).toEqual([message, start, end]);
    }
    const node = parseTolerant("x + 😀").tree.items[2];
    expect(node?.kind === "error" ? node.source : undefined).toBe("😀");
  });

  test("characters inside a text argument stay as written", () => {
    expect(bare(must("\\text{x ≥ 0, α}"))).toEqual(bare(must("\\text{x ≥ 0, α}")));
    const t = must("\\text{x ≥ 0}").items[0];
    expect(t?.kind === "text" ? t.text : undefined).toBe("x ≥ 0");
  });

  test("a formula with Unicode in it is cut out of a sentence and reads", () => {
    const parts = splitInlineMath("Om $x ≥ 0$ och $√2 ∈ ℝ$, då $α²$.");
    expect(parts).toEqual([
      { math: false, text: "Om " }, { math: true, text: "x ≥ 0" }, { math: false, text: " och " },
      { math: true, text: "√2 ∈ ℝ" }, { math: false, text: ", då " }, { math: true, text: "α²" }, { math: false, text: "." },
    ]);
    for (const p of parts) if (p.math) expect(parse(p.text).ok).toBe(true);
  });
});

/** Where a character of the table is tried: after a base when it is a script or prime, before one when a root. */
function inContext(c: string, latex: string): string {
  if (latex === "^(" || latex === "^)") return "x⁽¹⁾";
  if (latex === "_(" || latex === "_)") return "x₍₁₎";
  if (latex.startsWith("^") || latex.startsWith("_")) return "x" + c;
  if (latex === "\\|") return c + "x" + c;
  if (/^'+$/.test(latex)) return "f" + c;
  if (latex.startsWith("\\sqrt")) return c + "x";
  if (/^\\(?:[lr](?:floor|ceil)|[lr]angle|langle|rangle)$/.test(latex)) return "\\left" + c + " x \\right.";
  return c;
}

describe("unicode: every character of the table", () => {
  for (const [c, latex] of Object.entries(UNICODE_COMMANDS)) {
    const label = c + " U+" + (c.codePointAt(0) ?? 0).toString(16).toUpperCase() + " " + latex;
    test(label + " parses, is drawn and is spoken", () => {
      const source = inContext(c, latex);
      const tree = must(source);
      const layout = layoutMath(tree, { glyphs: roughGlyphs, display: true });
      expect(layout.items.length).toBeGreaterThan(0);
      for (const it of layout.items) if (it.kind === "glyph") expect(it.symbol ?? "").not.toMatch(/^\\|undefined/);
      const said = toSpeech(tree);
      expect(said.trim()).not.toBe("");
      expect(said).not.toContain("\\");
    });
  }
});

/** A small seeded generator, so a failing case can be found again. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** No bar: "x|_1'" already fails to round trip in ASCII (the bar's "at" reading needs a script right after it). */
const PIECES = [
  "²", "³", "₁", "ₙ", "⁽", "₎", "′", "″", "Σ", "√", "∛", "∑", "≤", "ℝ", "α", "−", "⟨", "⟩", "‖", "°", "∈", "☃", "😀",
  "\u00a0", "A", "x", "1", "\\B", "\\{", "\\}", "\\begin{array}{c}", "\\end{array}", "\\left", "\\right", "_", "^", "{", "}",
  "'", "(", ")", "&", "\\\\",
];

describe("unicode: malformed text keeps its tree, errors and text through a round trip", () => {
  test("random strings from a seed", () => {
    const next = mulberry32(7);
    for (let k = 0; k < 3000; k++) {
      let source = "";
      const n = Math.floor(next() * 12);
      for (let j = 0; j < n; j++) source += PIECES[Math.floor(next() * PIECES.length)] ?? "";
      const first = parseTolerant(source);
      const text = serialise(first.tree);
      const again = parseTolerant(text, { trusted: true });
      const same = equalShape(again.tree, first.tree) && serialise(again.tree) === text &&
        again.errors.map((e) => e.message).sort().join("\n") === first.errors.map((e) => e.message).sort().join("\n");
      if (!same) throw new Error("case " + k + " does not survive: " + JSON.stringify(source) + " -> " + JSON.stringify(text));
    }
  });
});

describe("B2 repairs: what course text writes where LaTeX stops", () => {
  const SAME_B2: [string, string, string][] = [
    ["a left brace over an array with no \\right is cases",
      "f(x)=\\left\\{\\begin{array}{ll}x & x<0\\\\ 1 & x\\ge 0\\end{array}",
      "f(x)=\\left\\{\\begin{array}{ll}x & x<0\\\\ 1 & x\\ge 0\\end{array}\\right."],
    ["a bare \\{ over an array is cases",
      "f(x)=\\{\\begin{array}{ll}x & x<0\\\\ 1 & x\\ge 0\\end{array}",
      "f(x)=\\left\\{\\begin{array}{ll}x & x<0\\\\ 1 & x\\ge 0\\end{array}\\right."],
    ["a bare \\{ over aligned lines inside a group", "{\\{\\begin{aligned}x&=1\\end{aligned}}", "{\\left\\{\\begin{aligned}x&=1\\end{aligned}\\right.}"],
    ["A\\A is set difference", "A\\A=∅", "A\\setminus A=\\emptyset"],
    ["A\\B is set difference", "A\\B", "A \\setminus B"],
    ["(A∪B)\\C is set difference", "(A∪B)\\C", "(A \\cup B) \\setminus C"],
    ["A\\B_1 keeps the script on B", "A\\B_1", "A \\setminus B_1"],
    ["primes after a braced superscript are on the whole", "ax^{2}''+bx'+c", "a{x^{2}}''+bx'+c"],
    ["primes after a braced superscript of several items", "x^{2y}''", "{x^{2y}}''"],
    ["primes after a subscript and braced superscript", "x_1^{2}'", "{x_1^{2}}'"],
    ["a second subscript joins the first", ".decode_{to}_{code}()", ".decode_{to code}()"],
    ["bare double subscript", "a_i_j", "a_{ij}"],
    ["a sum's double subscript", "\\sum_{i}_{j} a", "\\sum_{ij} a"],
  ];
  for (const [name, written, meant] of SAME_B2) {
    test(name, () => {
      const tree = must(written);
      expect(bare(tree)).toEqual(bare(must(meant)));
      const text = serialise(tree);
      expect(bare(must(text))).toEqual(bare(tree));
    });
  }

  test("the cases brace is written back with \\right.", () => {
    expect(serialise(must("\\{\\begin{array}{l}x\\end{array}"))).toContain("\\right.");
  });

  const STILL_ERRORS: [string, string, string][] = [
    ["a left brace over plain items still needs its closer", "\\left\\{ x", "missing \\right"],
    ["a bare brace over plain items too", "\\{ x", "missing closing delimiter for \\{"],
    ["a round bracket over an array too", "\\left( \\begin{array}{c}1\\end{array}", "missing \\right"],
    ["a misspelt command is no set difference", "x\\fracc", "unknown command \\fracc"],
    ["a capital command with nothing before it", "\\B", "unknown command \\B"],
    ["a capital command after an operator", "A+\\B", "unknown command \\B"],
    ["a longer unknown name", "A\\Bc", "unknown command \\Bc"],
    ["a prime after a bare superscript", "x^2'", "a prime must come before a superscript"],
    ["a second superscript", "x^{a}^{b}", "double superscript"],
    ["a second subscript after a broken one", "x_{a\\foo}_b", "unknown command \\foo"],
  ];
  for (const [name, source, message] of STILL_ERRORS) {
    test(name, () => {
      const r = parse(source);
      expect(r.ok ? undefined : r.error.message).toBe(message);
    });
  }

  test("known commands stay commands after an operand", () => {
    expect(bare(must("A\\alpha"))).toEqual(bare(must("A \\alpha")));
    expect(bare(must("A\\Gamma"))).toEqual(bare(must("A \\Gamma")));
  });
});
