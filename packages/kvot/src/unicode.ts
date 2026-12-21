/**
 * Unicode maths characters, as course text and pasted formulas write them ("x ≥ 0", "x²", "∫f(x)dx"), read as the
 * LaTeX they stand for. The parser turns each into tokens at the place it stands, so "∈A" is \in then A, never the
 * unknown command \inA. Inside a text argument (\text{…}) the characters stay as they are.
 */

/**
 * Each character and the LaTeX it is read as. The value's form says how it is read:
 * - one command ("\\le") or one ASCII sign ("-", "A"): that token, as if typed;
 * - "^…" or "_…": a superscript or subscript character; a run of them is one script, "x²³" is x^{23};
 * - "'", "''", "'''": that many primes;
 * - "\\sqrt", "\\sqrt[3]", "\\sqrt[4]": a radical over the next atom, a number or a bracket's contents;
 * - other LaTeX ("\\mathbb{R}"): read as one piece.
 * Σ (the Greek capital) reads as the letter \Sigma, but as \sum when a script follows it at once ("Σ_{i=1}^n", "Σᵢ").
 */
export const UNICODE_COMMANDS: Readonly<Record<string, string>> = {
  // Signs and dashes used as minus or times
  "\u2212": "-", "\u2013": "-", "\u2012": "-", "\u2010": "-", "\u2011": "-", "\u2217": "*", "\u2215": "/", "\u2236": ":",
  "±": "\\pm", "∓": "\\mp", "×": "\\times", "÷": "\\div", "·": "\\cdot", "⋅": "\\cdot", "∘": "\\circ",
  "∙": "\\bullet", "•": "\\bullet", "⋆": "\\star", "⊕": "\\oplus", "⊗": "\\otimes", "⊙": "\\odot", "⊖": "\\ominus",
  "∪": "\\cup", "∩": "\\cap", "∖": "\\setminus", "∧": "\\wedge", "∨": "\\vee", "†": "\\dagger",
  // Relations
  "≤": "\\le", "≥": "\\ge", "⩽": "\\leqslant", "⩾": "\\geqslant", "≦": "\\leqq", "≧": "\\geqq", "≠": "\\ne",
  "≈": "\\approx", "≡": "\\equiv", "≢": "\\nequiv", "≅": "\\cong", "∼": "\\sim", "≃": "\\simeq", "∝": "\\propto",
  "≪": "\\ll", "≫": "\\gg", "≺": "\\prec", "≻": "\\succ", "≔": "\\coloneqq", "≜": "\\triangleq", "≐": "\\doteq",
  "≲": "\\lesssim", "≳": "\\gtrsim", "≮": "\\nless", "≯": "\\ngtr", "≰": "\\nleq", "≱": "\\ngeq",
  "∈": "\\in", "∉": "\\notin", "∋": "\\ni", "⊂": "\\subset", "⊃": "\\supset", "⊆": "\\subseteq", "⊇": "\\supseteq",
  "⊊": "\\subsetneq", "⊋": "\\supsetneq", "⊈": "\\nsubseteq", "⊉": "\\nsupseteq", "⊥": "\\perp", "⟂": "\\perp",
  "∥": "\\parallel", "∦": "\\nparallel", "∣": "\\mid", "∤": "\\nmid", "⊢": "\\vdash", "⊨": "\\models",
  // Arrows
  "→": "\\to", "←": "\\gets", "↔": "\\leftrightarrow", "⇒": "\\Rightarrow", "⇐": "\\Leftarrow",
  "⇔": "\\Leftrightarrow", "⟹": "\\implies", "⟸": "\\impliedby", "⟺": "\\iff", "⟶": "\\longrightarrow",
  "⟵": "\\longleftarrow", "⟷": "\\longleftrightarrow", "↦": "\\mapsto", "⟼": "\\longmapsto", "↪": "\\hookrightarrow",
  "↑": "\\uparrow", "↓": "\\downarrow", "⇑": "\\Uparrow", "⇓": "\\Downarrow", "↗": "\\nearrow", "↘": "\\searrow",
  "⇌": "\\rightleftharpoons",
  // Logic and ordinary symbols
  "∀": "\\forall", "∃": "\\exists", "∄": "\\nexists", "¬": "\\neg", "∂": "\\partial", "∇": "\\nabla", "∞": "\\infty",
  "∅": "\\emptyset", "∠": "\\angle", "∡": "\\measuredangle", "△": "\\triangle", "∴": "\\therefore",
  "∵": "\\because", "ℏ": "\\hbar", "ℓ": "\\ell", "ℵ": "\\aleph", "ℜ": "\\Re", "ℑ": "\\Im", "℘": "\\wp",
  "∁": "\\complement", "⊤": "\\top", "□": "\\square", "∎": "\\blacksquare", "…": "\\ldots", "⋯": "\\cdots",
  "⋮": "\\vdots", "⋱": "\\ddots",
  // Big operators and roots
  "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "⋃": "\\bigcup", "⋂": "\\bigcap", "⋁": "\\bigvee", "⋀": "\\bigwedge",
  "⨁": "\\bigoplus", "⨂": "\\bigotimes", "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "⨌": "\\iiiint", "∮": "\\oint",
  "∯": "\\oiint", "∰": "\\oiiint", "√": "\\sqrt", "∛": "\\sqrt[3]", "∜": "\\sqrt[4]",
  // Delimiters
  "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil", "⟨": "\\langle", "⟩": "\\rangle",
  "〈": "\\langle", "〉": "\\rangle", "‖": "\\|",
  // Primes and degrees
  "′": "'", "’": "'", "″": "''", "‴": "'''", "°": "^\\circ",
  // Number sets
  "ℝ": "\\mathbb{R}", "ℤ": "\\mathbb{Z}", "ℚ": "\\mathbb{Q}", "ℕ": "\\mathbb{N}", "ℂ": "\\mathbb{C}",
  "ℙ": "\\mathbb{P}", "ℍ": "\\mathbb{H}",
  // Greek: the letters LaTeX names; capitals it does not name are the Latin letters they look like
  "α": "\\alpha", "β": "\\beta", "γ": "\\gamma", "δ": "\\delta", "ε": "\\varepsilon", "ϵ": "\\epsilon", "ζ": "\\zeta",
  "η": "\\eta", "θ": "\\theta", "ϑ": "\\vartheta", "ι": "\\iota", "κ": "\\kappa", "ϰ": "\\varkappa", "λ": "\\lambda",
  "μ": "\\mu", "µ": "\\mu", "ν": "\\nu", "ξ": "\\xi", "ο": "o", "π": "\\pi", "ϖ": "\\varpi", "ρ": "\\rho",
  "ϱ": "\\varrho", "σ": "\\sigma", "ς": "\\varsigma", "τ": "\\tau", "υ": "\\upsilon", "φ": "\\varphi", "ϕ": "\\phi",
  "χ": "\\chi", "ψ": "\\psi", "ω": "\\omega",
  "Α": "A", "Β": "B", "Γ": "\\Gamma", "Δ": "\\Delta", "∆": "\\Delta", "Ε": "E", "Ζ": "Z", "Η": "H", "Θ": "\\Theta",
  "Ι": "I", "Κ": "K", "Λ": "\\Lambda", "Μ": "M", "Ν": "N", "Ξ": "\\Xi", "Ο": "O", "Π": "\\Pi", "Ρ": "P",
  "Σ": "\\Sigma", "Τ": "T", "Υ": "\\Upsilon", "ϒ": "\\Upsilon", "Φ": "\\Phi", "Χ": "X", "Ψ": "\\Psi", "Ω": "\\Omega",
  "\u2126": "\\Omega",
  // Superscript characters
  "⁰": "^0", "¹": "^1", "²": "^2", "³": "^3", "⁴": "^4", "⁵": "^5", "⁶": "^6", "⁷": "^7", "⁸": "^8", "⁹": "^9",
  "⁺": "^+", "⁻": "^-", "⁼": "^=", "⁽": "^(", "⁾": "^)", "ⁿ": "^n", "ⁱ": "^i", "ˣ": "^x", "ʸ": "^y", "ᵏ": "^k",
  "ᵐ": "^m", "ᵃ": "^a", "ᵇ": "^b", "ᶜ": "^c", "ᵈ": "^d", "ᵉ": "^e", "ᵗ": "^t", "ᵀ": "^T",
  // Subscript characters
  "₀": "_0", "₁": "_1", "₂": "_2", "₃": "_3", "₄": "_4", "₅": "_5", "₆": "_6", "₇": "_7", "₈": "_8", "₉": "_9",
  "₊": "_+", "₋": "_-", "₌": "_=", "₍": "_(", "₎": "_)", "ₐ": "_a", "ₑ": "_e", "ₒ": "_o", "ₓ": "_x", "ₕ": "_h",
  "ᵢ": "_i", "ⱼ": "_j", "ₖ": "_k", "ₗ": "_l", "ₘ": "_m", "ₙ": "_n", "ₚ": "_p", "ₛ": "_s", "ₜ": "_t", "ᵣ": "_r",
  "ᵤ": "_u", "ᵥ": "_v",
  // Mathematical letters (U+1D400 to U+1D6A3): bold, italic, script, fraktur and double-struck A to Z and a to z
  ...mathLetters(),
};

/**
 * The Mathematical Alphanumeric Symbols letters as their LaTeX: 𝐅 is \mathbf{F}, 𝒫 is \mathcal{P}, 𝔤 is \mathfrak{g},
 * 𝔽 is \mathbb{F}; an italic letter is the plain letter (LaTeX sets letters in italic). Each style is 52 code points,
 * capitals first; a few of them are reserved (their letters sit in Letterlike Symbols, ℎ ℬ ℭ …, read above or not at
 * all) and are left out.
 */
function mathLetters(): Record<string, string> {
  const styles: readonly [number, string | null][] = [
    [0x1d400, "mathbf"], [0x1d434, null], [0x1d468, "boldsymbol"], [0x1d49c, "mathcal"], [0x1d4d0, "mathcal"],
    [0x1d504, "mathfrak"], [0x1d538, "mathbb"], [0x1d56c, "mathfrak"],
  ];
  const reserved = new Set([0x1d455, 0x1d49d, 0x1d4a0, 0x1d4a1, 0x1d4a3, 0x1d4a4, 0x1d4a7, 0x1d4a8, 0x1d4ad, 0x1d4ba, 0x1d4bc, 0x1d4c4,
    0x1d506, 0x1d50b, 0x1d50c, 0x1d515, 0x1d51d, 0x1d53a, 0x1d53f, 0x1d545, 0x1d547, 0x1d548, 0x1d549, 0x1d551]);
  const out: Record<string, string> = {};
  for (const [start, font] of styles) {
    for (let i = 0; i < 52; i++) {
      const code = start + i;
      if (reserved.has(code)) continue;
      const letter = String.fromCharCode(i < 26 ? 65 + i : 97 + i - 26);
      out[String.fromCodePoint(code)] = font === null ? letter : "\\" + font + "{" + letter + "}";
    }
  }
  return out;
}

/** Spaces other than the ASCII ones that formulas carry: no-break, thin and zero-width spaces. They separate, as a space does. */
export const UNICODE_SPACES: ReadonlySet<string> = new Set([
  "\u00a0", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009", "\u200a", "\u200b",
  "\u202f", "\u205f", "\u2060", "\ufeff",
]);

/** What the characters at an offset are read as; see UNICODE_COMMANDS. end is exclusive. */
export type UnicodeRead =
  | { readonly kind: "token"; readonly value: string; readonly command: boolean; readonly end: number }
  | { readonly kind: "script"; readonly mark: "^" | "_"; readonly body: string; readonly end: number }
  | { readonly kind: "primes"; readonly count: number; readonly end: number }
  | { readonly kind: "root"; readonly index?: string; readonly end: number }
  | { readonly kind: "latex"; readonly latex: string; readonly end: number };

const ONE_COMMAND = /^\\(?:[A-Za-z]+|[^A-Za-z])$/;
const ROOT = /^\\sqrt(?:\[(\d)\])?$/;

/** The character at an offset, a whole code point. */
export function charAt(src: string, p: number): string {
  const code = src.codePointAt(p);
  return code === undefined ? "" : String.fromCodePoint(code);
}

const isScriptMark = (latex: string | undefined, mark: string): boolean =>
  latex !== undefined && latex[0] === mark && latex !== "^\\circ";

/** The reading of a mapped Unicode character at p, or undefined when the character is not in the table. */
export function readUnicode(src: string, p: number): UnicodeRead | undefined {
  const c = charAt(src, p);
  const latex = UNICODE_COMMANDS[c];
  if (latex === undefined) return undefined;
  const end = p + c.length;
  if (c === "Σ") {
    const next = src[end];
    const scripted = next === "^" || next === "_" || isScriptMark(UNICODE_COMMANDS[charAt(src, end)], "^") ||
      isScriptMark(UNICODE_COMMANDS[charAt(src, end)], "_");
    return { kind: "token", value: scripted ? "\\sum" : "\\Sigma", command: true, end };
  }
  if (latex === "^\\circ") return { kind: "script", mark: "^", body: "\\circ", end };
  const mark = latex[0];
  if (mark === "^" || mark === "_") {
    let body = "";
    let q = p;
    for (;;) {
      const ch = charAt(src, q);
      const piece = UNICODE_COMMANDS[ch];
      if (!isScriptMark(piece, mark) || piece === undefined) break;
      body += piece.slice(1);
      q += ch.length;
    }
    return { kind: "script", mark, body, end: q };
  }
  if (/^'+$/.test(latex)) return { kind: "primes", count: latex.length, end };
  const root = ROOT.exec(latex);
  if (root) return { kind: "root", ...(root[1] !== undefined ? { index: root[1] } : {}), end };
  if (ONE_COMMAND.test(latex)) return { kind: "token", value: latex, command: true, end };
  if (latex.length === 1) return { kind: "token", value: latex, command: false, end };
  return { kind: "latex", latex, end };
}

/** How an unknown character is named in an error: itself, and its code point when it is not ASCII. */
export function describeChar(c: string): string {
  const code = c.codePointAt(0) ?? 0;
  return code < 0x80 ? c : c + " (U+" + code.toString(16).toUpperCase().padStart(4, "0") + ")";
}
