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
  imath: "ı", jmath: "ȷ", top: "⊤", bot: "⊥", square: "□", Box: "□", blacksquare: "■", therefore: "∴", because: "∵",
  measuredangle: "∡", sphericalangle: "∢", nexists: "∄", complement: "∁", wp: "℘", mho: "℧", beth: "ℶ", gimel: "ℷ",
  flat: "♭", sharp: "♯", natural: "♮", clubsuit: "♣", diamondsuit: "♢", heartsuit: "♡", spadesuit: "♠",
  frown: "⌢", smile: "⌣", checkmark: "✓", lozenge: "◊", varkappa: "ϰ", backprime: "‵", backslash: "\\",
  "#": "#", "%": "%", "&": "&", "$": "$", "_": "_",
};

/** Ordinary symbols, keyed by command name without the backslash. */
export const SYMBOLS: Readonly<Record<string, string>> = { ...GREEK, ...OTHER_SYMBOLS };

export function isGreek(name: string): boolean {
  return name in GREEK;
}

const SYMBOL_ALIASES: Record<string, string> = {
  lnot: "neg", dotsb: "cdots", dotsm: "cdots", dotsi: "cdots", dotsc: "ldots", dotso: "ldots", mathellipsis: "ldots",
  qed: "blacksquare",
};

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
  ".": { cls: "punct", glyph: "." }, "?": { cls: "postfix", glyph: "?" },
  "\\star": { cls: "bin", glyph: "⋆" }, "\\bullet": { cls: "bin", glyph: "∙" }, "\\dagger": { cls: "bin", glyph: "†" },
  "\\ddagger": { cls: "bin", glyph: "‡" }, "\\diamond": { cls: "bin", glyph: "⋄" }, "\\odot": { cls: "bin", glyph: "⊙" },
  "\\ominus": { cls: "bin", glyph: "⊖" }, "\\oslash": { cls: "bin", glyph: "⊘" }, "\\uplus": { cls: "bin", glyph: "⊎" },
  "\\sqcup": { cls: "bin", glyph: "⊔" }, "\\sqcap": { cls: "bin", glyph: "⊓" }, "\\amalg": { cls: "bin", glyph: "⨿" },
  "\\rtimes": { cls: "bin", glyph: "⋊" }, "\\ltimes": { cls: "bin", glyph: "⋉" }, "\\wr": { cls: "bin", glyph: "≀" },
  "\\triangleleft": { cls: "bin", glyph: "◁" }, "\\triangleright": { cls: "bin", glyph: "▷" },
  "\\bmod": { cls: "bin", glyph: "mod" }, "\\mod": { cls: "bin", glyph: "mod" },
  "\\nmid": { cls: "rel", glyph: "∤" }, "\\nparallel": { cls: "rel", glyph: "∦" }, "\\subsetneq": { cls: "rel", glyph: "⊊" },
  "\\supsetneq": { cls: "rel", glyph: "⊋" }, "\\nsubseteq": { cls: "rel", glyph: "⊈" }, "\\nsupseteq": { cls: "rel", glyph: "⊉" },
  "\\nleq": { cls: "rel", glyph: "≰" }, "\\ngeq": { cls: "rel", glyph: "≱" }, "\\nless": { cls: "rel", glyph: "≮" },
  "\\ngtr": { cls: "rel", glyph: "≯" }, "\\nsim": { cls: "rel", glyph: "≁" }, "\\ncong": { cls: "rel", glyph: "≇" },
  "\\nequiv": { cls: "rel", glyph: "≢" }, "\\lhd": { cls: "rel", glyph: "⊲" }, "\\rhd": { cls: "rel", glyph: "⊳" },
  "\\unlhd": { cls: "rel", glyph: "⊴" }, "\\unrhd": { cls: "rel", glyph: "⊵" }, "\\vdash": { cls: "rel", glyph: "⊢" },
  "\\dashv": { cls: "rel", glyph: "⊣" }, "\\models": { cls: "rel", glyph: "⊨" }, "\\Vdash": { cls: "rel", glyph: "⊩" },
  "\\prec": { cls: "rel", glyph: "≺" }, "\\succ": { cls: "rel", glyph: "≻" }, "\\preceq": { cls: "rel", glyph: "⪯" },
  "\\succeq": { cls: "rel", glyph: "⪰" }, "\\asymp": { cls: "rel", glyph: "≍" }, "\\doteq": { cls: "rel", glyph: "≐" },
  "\\triangleq": { cls: "rel", glyph: "≜" }, "\\coloneqq": { cls: "rel", glyph: "≔" }, "\\leqslant": { cls: "rel", glyph: "⩽" },
  "\\geqslant": { cls: "rel", glyph: "⩾" }, "\\lesssim": { cls: "rel", glyph: "≲" }, "\\gtrsim": { cls: "rel", glyph: "≳" },
  "\\leqq": { cls: "rel", glyph: "≦" }, "\\geqq": { cls: "rel", glyph: "≧" }, "\\approxeq": { cls: "rel", glyph: "≊" },
  "\\sqsubseteq": { cls: "rel", glyph: "⊑" }, "\\sqsupseteq": { cls: "rel", glyph: "⊒" }, "\\bowtie": { cls: "rel", glyph: "⋈" },
  "\\longrightarrow": { cls: "rel", glyph: "⟶" }, "\\longleftarrow": { cls: "rel", glyph: "⟵" },
  "\\Longrightarrow": { cls: "rel", glyph: "⟹" }, "\\Longleftarrow": { cls: "rel", glyph: "⟸" },
  "\\longleftrightarrow": { cls: "rel", glyph: "⟷" }, "\\Longleftrightarrow": { cls: "rel", glyph: "⟺" },
  "\\longmapsto": { cls: "rel", glyph: "⟼" }, "\\hookrightarrow": { cls: "rel", glyph: "↪" },
  "\\hookleftarrow": { cls: "rel", glyph: "↩" }, "\\twoheadrightarrow": { cls: "rel", glyph: "↠" },
  "\\rightharpoonup": { cls: "rel", glyph: "⇀" }, "\\rightleftharpoons": { cls: "rel", glyph: "⇌" },
  "\\uparrow": { cls: "rel", glyph: "↑" }, "\\downarrow": { cls: "rel", glyph: "↓" }, "\\updownarrow": { cls: "rel", glyph: "↕" },
  "\\Uparrow": { cls: "rel", glyph: "⇑" }, "\\Downarrow": { cls: "rel", glyph: "⇓" }, "\\nearrow": { cls: "rel", glyph: "↗" },
  "\\searrow": { cls: "rel", glyph: "↘" }, "\\leadsto": { cls: "rel", glyph: "⇝" }, "\\impliedby": { cls: "rel", glyph: "⟸" },
};

/** What \\not before a relation writes, when the relation has a crossed sign of its own. */
const NEGATED: Readonly<Record<string, string>> = {
  "=": "\\ne", "\\in": "\\notin", "\\mid": "\\nmid", "\\parallel": "\\nparallel", "\\subseteq": "\\nsubseteq",
  "\\supseteq": "\\nsupseteq", "\\le": "\\nleq", "\\ge": "\\ngeq", "<": "\\nless", ">": "\\ngtr", "\\sim": "\\nsim",
  "\\cong": "\\ncong", "\\equiv": "\\nequiv",
};

/** The canonical operator for \\not followed by a written operator: its crossed sign, or "\\not" and the operator. */
export function negatedOp(written: string): string | undefined {
  const base = canonicalOp(written);
  if (base === undefined) return undefined;
  return NEGATED[base] ?? "\\not" + base;
}

/** A long solidus, drawn through the glyph before it. */
const NOT_SLASH = "\u{338}";

/** Class and glyph of a canonical operator; "\\not" before one is drawn with a slash through it. */
export function opInfo(op: string): OpInfo | undefined {
  const own = OPS[op];
  if (own !== undefined) return own;
  if (op.startsWith("\\not")) {
    const base = OPS[op.slice(4)];
    if (base !== undefined) return { cls: "rel", glyph: base.glyph + NOT_SLASH };
  }
  return undefined;
}

const OP_ALIASES: Record<string, string> = {
  "\\leq": "\\le", "\\geq": "\\ge", "\\neq": "\\ne", "\\rightarrow": "\\to", "\\leftarrow": "\\gets",
  "\\ast": "*", "\\colon": ":", "\\land": "\\wedge", "\\lor": "\\vee", "\\owns": "\\ni",
  "\\smallsetminus": "\\setminus", "\\vartriangleleft": "\\lhd", "\\vartriangleright": "\\rhd",
  "\\trianglelefteq": "\\unlhd", "\\trianglerighteq": "\\unrhd", "\\vDash": "\\models",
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

/** Delimiters only \\left and \\right take: elsewhere these commands are arrows or symbols. */
export const SIZED_DELIMS: Readonly<Record<string, string>> = {
  "\\uparrow": "↑", "\\downarrow": "↓", "\\updownarrow": "↕", "\\Uparrow": "⇑", "\\Downarrow": "⇓",
  "\\Updownarrow": "⇕", "\\backslash": "\\", "\\lgroup": "⟮", "\\rgroup": "⟯", "\\lmoustache": "⎰",
  "\\rmoustache": "⎱", "\\llbracket": "⟦", "\\rrbracket": "⟧",
};

/** The delimiter after \\left or \\right: any delimiter, the sized-only ones, and < > for angle brackets. */
export function sizedDelim(written: string): string | undefined {
  if (written === "<") return "\\langle";
  if (written === ">") return "\\rangle";
  return canonicalDelim(written) ?? (written in SIZED_DELIMS ? written : undefined);
}

/** The glyph a canonical delimiter is drawn with; "" for none. */
export function delimGlyph(d: string): string | undefined {
  return DELIMS[d] ?? SIZED_DELIMS[d];
}

export const OPEN_DELIMS: ReadonlySet<string> = new Set(["(", "[", "\\{", "\\langle", "\\lfloor", "\\lceil"]);
export const CLOSE_DELIMS: ReadonlySet<string> = new Set([")", "]", "\\}", "\\rangle", "\\rfloor", "\\rceil"]);
/** Delimiters that open or close by position: an absolute value or a norm. */
export const BAR_DELIMS: ReadonlySet<string> = new Set(["|", "\\|"]);

export const FUNCS: ReadonlySet<string> = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth",
  "ln", "log", "lg", "exp", "det", "dim", "ker", "deg", "gcd", "arg", "max", "min", "sup", "inf", "Pr", "hom",
]);

/** A function name as drawn and spoken: \\operatorname{arg\\,max} is "arg max"; other commands in it are dropped. */
export function funcText(name: string): string {
  return name.replace(/\\(?:[,:;!> ]|quad|qquad|thinspace|enspace)/g, " ").replace(/\\[A-Za-z]+|[\\{}]/g, "").replace(/\s+/g, " ").trim();
}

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
  bigvee: { glyph: "⋁", textual: false, integral: false }, bigwedge: { glyph: "⋀", textual: false, integral: false },
  bigsqcup: { glyph: "⨆", textual: false, integral: false }, biguplus: { glyph: "⨄", textual: false, integral: false },
  bigodot: { glyph: "⨀", textual: false, integral: false }, iiiint: { glyph: "⨌", textual: false, integral: true },
  oiint: { glyph: "∯", textual: false, integral: true }, oiiint: { glyph: "∰", textual: false, integral: true },
};

/** Named functions whose scripts go under and over in display style, as \\max_{x} does. */
export const LIMIT_FUNCS: ReadonlySet<string> = new Set(["max", "min", "sup", "inf", "det", "gcd", "Pr"]);

export const SPACES: Readonly<Record<string, number>> = {
  "\\,": 3 / 18, "\\:": 4 / 18, "\\;": 5 / 18, "\\!": -3 / 18, "\\quad": 1, "\\qquad": 2,
  "~": 1 / 3, "\\ ": 1 / 3, "\\enspace": 0.5, "\\thinspace": 3 / 18, "\\>": 4 / 18, "\\medspace": 4 / 18,
  "\\thickspace": 5 / 18, "\\negthinspace": -3 / 18, "\\negmedspace": -4 / 18, "\\negthickspace": -5 / 18,
};

/** Commands that take a dimension: \\hspace{1em} braced, \\kern2pt and \\mkern-3mu bare. */
export const DIMENSION_SPACES: ReadonlySet<string> = new Set(["\\hspace", "\\kern", "\\mkern", "\\hskip", "\\mskip"]);

const UNITS: Readonly<Record<string, number>> = { em: 1, ex: 0.43, pt: 0.1, mu: 1 / 18, mm: 0.285, cm: 2.85, in: 7.23, pc: 1.2, bp: 0.1 };
/** A dimension such as "1em" or "-3mu": a number and one of the TeX units. */
export const DIMENSION = /^\s*(-?(?:\d+\.?\d*|\.\d+))\s*(em|ex|pt|mu|mm|cm|in|pc|bp)/;

/** The width in em of a space command as the tree stores it, such as "\\quad" or "\\hspace{2em}", held to -4 .. 20. */
export function spaceWidth(command: string): number {
  const fixed = SPACES[command];
  if (fixed !== undefined) return fixed;
  const m = /^\\[a-z]+\*?\{?(.*?)\}?\s*$/.exec(command);
  const dim = m ? DIMENSION.exec(m[1] ?? "") : null;
  if (!dim) return 0;
  const width = Number(dim[1]) * (UNITS[dim[2] ?? ""] ?? 0);
  return Number.isFinite(width) ? Math.max(-4, Math.min(width, 20)) : 0;
}

/** Commands that change only size or style hints; the parser drops them. */
export const IGNORED: ReadonlySet<string> = new Set([
  "\\limits", "\\nolimits", "\\displaystyle", "\\textstyle", "\\scriptstyle", "\\scriptscriptstyle",
  "\\big", "\\Big", "\\bigg", "\\Bigg", "\\bigl", "\\bigr", "\\Bigl", "\\Bigr", "\\biggl", "\\biggr",
  "\\Biggl", "\\Biggr", "\\bigm", "\\Bigm", "\\biggm", "\\Biggm", "\\nonumber", "\\notag", "\\allowbreak",
  "\\displaylimits", "\\strut", "\\mathstrut", "\\nobreak", "\\relax",
]);

/** Commands whose one braced argument only places or names, and draws nothing: they are read and set aside. */
export const SILENT_ARG: ReadonlySet<string> = new Set(["\\label", "\\leftroot", "\\uproot"]);

export const MATRIX_ENVS: ReadonlySet<MatrixEnv> = new Set([
  "matrix", "pmatrix", "bmatrix", "Bmatrix", "vmatrix", "Vmatrix", "cases", "dcases", "rcases", "array", "smallmatrix",
  "subarray",
]);
export const ALIGN_ENVS: ReadonlySet<AlignEnv> = new Set([
  "align", "align*", "aligned", "split", "gather", "gather*", "gathered", "equation", "equation*", "multline",
  "multline*", "alignat", "alignat*", "alignedat", "flalign", "flalign*",
]);
/** Environments that take one braced argument after \\begin: the column spec of an array, the pair count of alignat. */
export const ENV_ARGUMENT: ReadonlySet<string> = new Set(["array", "subarray", "alignat", "alignat*", "alignedat"]);
export const FONTS: ReadonlySet<FontStyle> = new Set([
  "mathrm", "mathbf", "mathit", "mathbb", "mathcal", "mathsf", "mathfrak", "mathscr", "boldsymbol", "mathtt",
]);
export const FONT_ALIASES: Readonly<Record<string, FontStyle>> = {
  bm: "boldsymbol", pmb: "boldsymbol", Bbb: "mathbb", mathnormal: "mathit", mathbfit: "boldsymbol",
};
export const FRACS: ReadonlySet<string> = new Set(["frac", "tfrac", "dfrac", "cfrac"]);
export const BINOMS: ReadonlySet<string> = new Set(["binom", "dbinom", "tbinom"]);
export const TEXT_COMMANDS: ReadonlySet<string> = new Set([
  "text", "textrm", "mbox", "hbox", "textbf", "textit", "textsf", "texttt", "textnormal", "textup", "emph", "textmd",
]);

/**
 * Accents and decorations, by command name: what is drawn, and where. stretch means it grows to the body's width.
 * "box" is a frame, "strike" a slash through, "none" draws nothing and keeps the space (a phantom).
 */
export interface AccentInfo {
  readonly glyph: string;
  readonly place: "over" | "under" | "box" | "strike" | "none";
  readonly stretch: boolean;
}
export const ACCENTS: Readonly<Record<string, AccentInfo>> = {
  hat: { glyph: "ˆ", place: "over", stretch: false }, widehat: { glyph: "ˆ", place: "over", stretch: true },
  check: { glyph: "ˇ", place: "over", stretch: false }, widecheck: { glyph: "ˇ", place: "over", stretch: true },
  tilde: { glyph: "˜", place: "over", stretch: false }, widetilde: { glyph: "˜", place: "over", stretch: true },
  bar: { glyph: "¯", place: "over", stretch: false }, vec: { glyph: "→", place: "over", stretch: false },
  dot: { glyph: "˙", place: "over", stretch: false }, ddot: { glyph: "¨", place: "over", stretch: false },
  dddot: { glyph: "⋯", place: "over", stretch: false }, breve: { glyph: "˘", place: "over", stretch: false },
  acute: { glyph: "´", place: "over", stretch: false }, grave: { glyph: "ˋ", place: "over", stretch: false },
  mathring: { glyph: "˚", place: "over", stretch: false },
  overline: { glyph: "‾", place: "over", stretch: true }, underline: { glyph: "_", place: "under", stretch: true },
  overrightarrow: { glyph: "→", place: "over", stretch: true }, overleftarrow: { glyph: "←", place: "over", stretch: true },
  overleftrightarrow: { glyph: "↔", place: "over", stretch: true },
  underrightarrow: { glyph: "→", place: "under", stretch: true }, underleftarrow: { glyph: "←", place: "under", stretch: true },
  overbrace: { glyph: "⏞", place: "over", stretch: true }, underbrace: { glyph: "⏟", place: "under", stretch: true },
  overparen: { glyph: "⏜", place: "over", stretch: true }, underparen: { glyph: "⏝", place: "under", stretch: true },
  boxed: { glyph: "□", place: "box", stretch: true }, cancel: { glyph: "╱", place: "strike", stretch: true },
  bcancel: { glyph: "╲", place: "strike", stretch: true }, xcancel: { glyph: "╳", place: "strike", stretch: true },
  phantom: { glyph: "", place: "none", stretch: false }, hphantom: { glyph: "", place: "none", stretch: false },
  vphantom: { glyph: "", place: "none", stretch: false },
};

/** Commands that set one thing over or under another; an x-arrow draws an arrow that grows under its labels. */
export const STACKS: Readonly<Record<string, { readonly arrow?: string }>> = {
  overset: {}, underset: {}, stackrel: {},
  xrightarrow: { arrow: "\\to" }, xleftarrow: { arrow: "\\gets" }, xRightarrow: { arrow: "\\Rightarrow" },
  xLeftarrow: { arrow: "\\Leftarrow" }, xleftrightarrow: { arrow: "\\leftrightarrow" },
  xLeftrightarrow: { arrow: "\\Leftrightarrow" }, xmapsto: { arrow: "\\mapsto" },
  xhookrightarrow: { arrow: "\\hookrightarrow" }, xtwoheadrightarrow: { arrow: "\\twoheadrightarrow" },
};

export const MATRIX_DELIMS: Readonly<Record<MatrixEnv, readonly [string, string]>> = {
  matrix: [".", "."], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["\\{", "\\}"],
  vmatrix: ["|", "|"], Vmatrix: ["\\|", "\\|"], cases: ["\\{", ""], dcases: ["\\{", ""], rcases: [".", "\\}"],
  array: [".", "."], smallmatrix: [".", "."], subarray: [".", "."],
};
