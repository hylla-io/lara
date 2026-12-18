/** Command tables: what each LaTeX name means and how it is drawn. */
import type { AlignEnv, FontStyle, MatrixEnv, OpClass } from "./tree.ts";

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η",
  theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π",
  varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ",
  varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ",
  Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};

const OTHER_SYMBOLS: Record<string, string> = {
  infty: "∞", partial: "∂", nabla: "∇", hbar: "ℏ", ell: "ℓ", emptyset: "∅", varnothing: "∅",
  forall: "∀", exists: "∃", neg: "¬", cdots: "⋯", ldots: "…", dots: "…", vdots: "⋮", ddots: "⋱",
  prime: "′", degree: "°", angle: "∠", triangle: "△", aleph: "ℵ", Re: "ℜ", Im: "ℑ",
};

/** Ordinary symbols, keyed by command name without the backslash. */
export const SYMBOLS: Readonly<Record<string, string>> = { ...GREEK, ...OTHER_SYMBOLS };

export function isGreek(name: string): boolean {
  return name in GREEK;
}

const SYMBOL_ALIASES: Record<string, string> = { lnot: "neg" };

export function symbolName(command: string): string | undefined {
  const name = SYMBOL_ALIASES[command] ?? command;
  return name in SYMBOLS ? name : undefined;
}

interface OpInfo { readonly cls: OpClass; readonly glyph: string }

/** Operators keyed by canonical LaTeX. */
export const OPS: Readonly<Record<string, OpInfo>> = {
  "+": { cls: "bin", glyph: "+" }, "-": { cls: "bin", glyph: "−" }, "*": { cls: "bin", glyph: "∗" },
  "/": { cls: "bin", glyph: "/" }, "\\pm": { cls: "bin", glyph: "±" }, "\\mp": { cls: "bin", glyph: "∓" },
  "\\cdot": { cls: "bin", glyph: "⋅" }, "\\times": { cls: "bin", glyph: "×" }, "\\div": { cls: "bin", glyph: "÷" },
  "\\circ": { cls: "bin", glyph: "∘" }, "\\cup": { cls: "bin", glyph: "∪" }, "\\cap": { cls: "bin", glyph: "∩" },
  "\\setminus": { cls: "bin", glyph: "∖" }, "\\wedge": { cls: "bin", glyph: "∧" }, "\\vee": { cls: "bin", glyph: "∨" },
  "\\oplus": { cls: "bin", glyph: "⊕" }, "\\otimes": { cls: "bin", glyph: "⊗" },
  "=": { cls: "rel", glyph: "=" }, "<": { cls: "rel", glyph: "<" }, ">": { cls: "rel", glyph: ">" },
  ":": { cls: "rel", glyph: ":" }, "\\le": { cls: "rel", glyph: "≤" }, "\\ge": { cls: "rel", glyph: "≥" },
  "\\ne": { cls: "rel", glyph: "≠" }, "\\approx": { cls: "rel", glyph: "≈" }, "\\equiv": { cls: "rel", glyph: "≡" },
  "\\sim": { cls: "rel", glyph: "∼" }, "\\simeq": { cls: "rel", glyph: "≃" }, "\\cong": { cls: "rel", glyph: "≅" },
  "\\propto": { cls: "rel", glyph: "∝" }, "\\to": { cls: "rel", glyph: "→" }, "\\gets": { cls: "rel", glyph: "←" },
  "\\Rightarrow": { cls: "rel", glyph: "⇒" }, "\\Leftarrow": { cls: "rel", glyph: "⇐" },
  "\\Leftrightarrow": { cls: "rel", glyph: "⇔" }, "\\leftrightarrow": { cls: "rel", glyph: "↔" },
  "\\implies": { cls: "rel", glyph: "⟹" }, "\\iff": { cls: "rel", glyph: "⟺" }, "\\mapsto": { cls: "rel", glyph: "↦" },
  "\\in": { cls: "rel", glyph: "∈" }, "\\notin": { cls: "rel", glyph: "∉" }, "\\ni": { cls: "rel", glyph: "∋" },
  "\\subset": { cls: "rel", glyph: "⊂" }, "\\subseteq": { cls: "rel", glyph: "⊆" }, "\\supset": { cls: "rel", glyph: "⊃" },
  "\\supseteq": { cls: "rel", glyph: "⊇" }, "\\ll": { cls: "rel", glyph: "≪" }, "\\gg": { cls: "rel", glyph: "≫" },
  "\\perp": { cls: "rel", glyph: "⊥" }, "\\parallel": { cls: "rel", glyph: "∥" }, "\\mid": { cls: "rel", glyph: "∣" },
  ",": { cls: "punct", glyph: "," }, ";": { cls: "punct", glyph: ";" }, "!": { cls: "postfix", glyph: "!" },
};

const OP_ALIASES: Record<string, string> = {
  "\\leq": "\\le", "\\geq": "\\ge", "\\neq": "\\ne", "\\rightarrow": "\\to", "\\leftarrow": "\\gets",
  "\\ast": "*", "\\colon": ":",
};

/** The canonical operator for a written token, or undefined. */
export function canonicalOp(written: string): string | undefined {
  const op = OP_ALIASES[written] ?? written;
  return op in OPS ? op : undefined;
}

export const DELIMS: Readonly<Record<string, string>> = {
  "(": "(", ")": ")", "[": "[", "]": "]", "\\{": "{", "\\}": "}", "|": "|", "\\|": "‖",
  "\\langle": "⟨", "\\rangle": "⟩", "\\lfloor": "⌊", "\\rfloor": "⌋", "\\lceil": "⌈", "\\rceil": "⌉",
  ".": "", "/": "/",
};

const DELIM_ALIASES: Record<string, string> = {
  "\\vert": "|", "\\lvert": "|", "\\rvert": "|", "\\Vert": "\\|", "\\lVert": "\\|", "\\rVert": "\\|",
  "\\lbrace": "\\{", "\\rbrace": "\\}", "\\lbrack": "[", "\\rbrack": "]",
};

export function canonicalDelim(written: string): string | undefined {
  const d = DELIM_ALIASES[written] ?? written;
  return d in DELIMS ? d : undefined;
}

export const OPEN_DELIMS: ReadonlySet<string> = new Set(["(", "[", "\\{", "\\langle", "\\lfloor", "\\lceil"]);
export const CLOSE_DELIMS: ReadonlySet<string> = new Set([")", "]", "\\}", "\\rangle", "\\rfloor", "\\rceil"]);
/** Delimiters that open or close by position: an absolute value or a norm. */
export const BAR_DELIMS: ReadonlySet<string> = new Set(["|", "\\|"]);

export const FUNCS: ReadonlySet<string> = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth",
  "ln", "log", "lg", "exp", "det", "dim", "ker", "deg", "gcd", "arg", "max", "min", "sup", "inf", "Pr", "hom",
]);

interface BigOpInfo { readonly glyph: string; readonly textual: boolean; readonly integral: boolean }

export const BIG_OPS: Readonly<Record<string, BigOpInfo>> = {
  sum: { glyph: "∑", textual: false, integral: false }, prod: { glyph: "∏", textual: false, integral: false },
  coprod: { glyph: "∐", textual: false, integral: false }, bigcup: { glyph: "⋃", textual: false, integral: false },
  bigcap: { glyph: "⋂", textual: false, integral: false }, bigoplus: { glyph: "⨁", textual: false, integral: false },
  bigotimes: { glyph: "⨂", textual: false, integral: false },
  int: { glyph: "∫", textual: false, integral: true }, iint: { glyph: "∬", textual: false, integral: true },
  iiint: { glyph: "∭", textual: false, integral: true }, oint: { glyph: "∮", textual: false, integral: true },
  lim: { glyph: "lim", textual: true, integral: false }, limsup: { glyph: "lim sup", textual: true, integral: false },
  liminf: { glyph: "lim inf", textual: true, integral: false },
};

export const SPACES: Readonly<Record<string, number>> = {
  "\\,": 3 / 18, "\\:": 4 / 18, "\\;": 5 / 18, "\\!": -3 / 18, "\\quad": 1, "\\qquad": 2,
  "~": 1 / 3, "\\ ": 1 / 3, "\\enspace": 0.5, "\\thinspace": 3 / 18,
};

/** Commands that change only size or style hints; the parser drops them. */
export const IGNORED: ReadonlySet<string> = new Set([
  "\\limits", "\\nolimits", "\\displaystyle", "\\textstyle", "\\scriptstyle", "\\scriptscriptstyle",
  "\\big", "\\Big", "\\bigg", "\\Bigg", "\\bigl", "\\bigr", "\\Bigl", "\\Bigr", "\\biggl", "\\biggr",
  "\\Biggl", "\\Biggr", "\\middle",
]);

export const MATRIX_ENVS: ReadonlySet<MatrixEnv> = new Set(["matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "cases", "array"]);
export const ALIGN_ENVS: ReadonlySet<AlignEnv> = new Set(["align", "align*", "aligned"]);
export const FONTS: ReadonlySet<FontStyle> = new Set(["mathrm", "mathbf", "mathit", "mathbb", "mathcal", "mathsf"]);
export const FRACS: ReadonlySet<string> = new Set(["frac", "tfrac", "dfrac"]);
export const TEXT_COMMANDS: ReadonlySet<string> = new Set(["text", "textrm", "mbox"]);

export const MATRIX_DELIMS: Readonly<Record<MatrixEnv, readonly [string, string]>> = {
  matrix: [".", "."], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["\\{", "\\}"],
  vmatrix: ["|", "|"], Vmatrix: ["\\|", "\\|"], cases: ["\\{", ""], array: [".", "."],
};
