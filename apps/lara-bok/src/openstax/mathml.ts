/**
 * MathML to LaTeX for the subset OpenStax's books use: presentation MathML (mi, mn, mo, mtext,
 * mrow, mstyle, msup, msub, msubsup, mfrac, msqrt, mroot, mover, munder, munderover, mtable,
 * mfenced, menclose, mspace, mmultiscripts, mpadded, mphantom, semantics). Nothing is dropped
 * silently: an element of another name has its content converted and its name counted; a
 * character with no LaTeX here is kept as it is and counted; an approximation (an enclosure
 * other than a strike or a box) is counted too. The counts go into a Tally the caller reads.
 */
import { isElement, textOf, type XmlElement, type XmlNode } from "./xml.ts";

/** What a conversion could not convert exactly, by name, with how often. */
export interface Tally {
  /** Math elements converted, all told. */
  converted: number;
  /** Elements of a name not handled here: their content is converted, the element itself is not. */
  elements: Map<string, number>;
  /** Characters with no LaTeX here, kept as they are. */
  symbols: Map<string, number>;
  /** Constructs rendered approximately ("menclose notation=bottom left"). */
  approximated: Map<string, number>;
}

export function newTally(): Tally {
  return { converted: 0, elements: new Map(), symbols: new Map(), approximated: new Map() };
}

const bump = (m: Map<string, number>, k: string, by = 1): void => {
  m.set(k, (m.get(k) ?? 0) + by);
};

/** Adds one tally into another. */
export function addTally(into: Tally, t: Tally): void {
  into.converted += t.converted;
  for (const [k, v] of t.elements) bump(into.elements, k, v);
  for (const [k, v] of t.symbols) bump(into.symbols, k, v);
  for (const [k, v] of t.approximated) bump(into.approximated, k, v);
}

/** Unicode to LaTeX, for characters in math. A command ends with a space so a letter after it stays apart. */
const SYMBOLS: Readonly<Record<string, string>> = {
  "\u2212": "-", "\u2013": "-", "\u2014": "-", "\u00d7": "\\times ", "\u00b7": "\\cdot ", "\u22c5": "\\cdot ", "\u2219": "\\cdot ", "\u2022": "\\bullet ",
  "\u00f7": "\\div ", "\u00b1": "\\pm ", "\u2213": "\\mp ", "\u2264": "\\le ", "\u2265": "\\ge ", "\u2260": "\\ne ", "\u2248": "\\approx ",
  "\u2243": "\\simeq ", "\u2261": "\\equiv ", "\u2192": "\\to ", "\u2190": "\\leftarrow ", "\u2194": "\\leftrightarrow ", "\u21d2": "\\Rightarrow ",
  "\u21d4": "\\Leftrightarrow ", "\u27f6": "\\longrightarrow ", "\u219b": "\\not\\to ", "\u221e": "\\infty ", "\u222b": "\\int ", "\u222c": "\\iint ",
  "\u222d": "\\iiint ", "\u222e": "\\oint ", "\u2211": "\\sum ", "\u220f": "\\prod ", "\u2202": "\\partial ", "\u2207": "\\nabla ", "\u2208": "\\in ",
  "\u2209": "\\notin ", "\u2282": "\\subset ", "\u2286": "\\subseteq ", "\u2283": "\\supset ", "\u2287": "\\supseteq ", "\u222a": "\\cup ", "\u2229": "\\cap ",
  "\u2205": "\\emptyset ", "\u211d": "\\mathbb{R}", "\u2115": "\\mathbb{N}", "\u2124": "\\mathbb{Z}", "\u211a": "\\mathbb{Q}", "\u2102": "\\mathbb{C}",
  "\u2032": "'", "\u2033": "''", "\u2034": "'''", "\u2218": "\\circ ", "\u00b0": "^{\\circ}", "\u00ba": "^{\\circ}", "\u3008": "\\langle ", "\u27e8": "\\langle ",
  "\u3009": "\\rangle ", "\u27e9": "\\rangle ", "\u2016": "\\| ", "\u2026": "\\ldots ", "\u22ef": "\\cdots ", "\u22ee": "\\vdots ", "\u2221": "\\measuredangle ",
  "\u2220": "\\angle ", "\u2234": "\\therefore ", "\u2113": "\\ell ", "\u2206": "\\Delta ", "\u2217": "*", "\u00b3": "^{3}", "\u00b2": "^{2}",
  "\u200b": "", "\u00a0": " ", "\u201c": "``", "\u201d": "''", "\u2018": "`", "\u2019": "'", "\u00a2": "\\text{\u00a2}", "\u00a5": "\\text{\u00a5}", "\u2205 ": "\\emptyset ",
  "\u02dc": "\\sim ", "\u00af": "\\overline{\\ }", "\u0395": "E", "\u0391": "A", "\u039f": "O", "\u2245": "\\cong ", "\u221d": "\\propto ", "\u2200": "\\forall ",
  "\u2203": "\\exists ", "\u00ac": "\\neg ", "\u2227": "\\wedge ", "\u2228": "\\vee ", "\u22a5": "\\perp ", "\u2225": "\\parallel ", "\u221a": "\\surd ",
  "\u2329": "\\langle ", "\u232a": "\\rangle ", "\u25e6": "\\circ ", "\u223c": "\\sim ", "\u230a": "\\lfloor ", "\u230b": "\\rfloor ", "\u2308": "\\lceil ", "\u2309": "\\rceil ",
  "\u2215": "/", "\u2044": "/", "\u2061": "", "\u2062": "", "\u2063": "", "\u2064": "",
};
const GREEK: Readonly<Record<string, string>> = {
  "\u03b1": "alpha", "\u03b2": "beta", "\u03b3": "gamma", "\u03b4": "delta", "\u03b5": "varepsilon", "\u03f5": "epsilon", "\u03b6": "zeta", "\u03b7": "eta",
  "\u03b8": "theta", "\u03d1": "vartheta", "\u03b9": "iota", "\u03ba": "kappa", "\u03bb": "lambda", "\u03bc": "mu", "\u03bd": "nu", "\u03be": "xi", "\u03c0": "pi",
  "\u03c1": "rho", "\u03c3": "sigma", "\u03c2": "varsigma", "\u03c4": "tau", "\u03c5": "upsilon", "\u03c6": "varphi", "\u03d5": "phi", "\u03c7": "chi", "\u03c8": "psi",
  "\u03c9": "omega", "\u0393": "Gamma", "\u0394": "Delta", "\u0398": "Theta", "\u039b": "Lambda", "\u039e": "Xi", "\u03a0": "Pi", "\u03a3": "Sigma", "\u03a6": "Phi",
  "\u03a8": "Psi", "\u03a9": "Omega", "\u03a5": "Upsilon",
};
/** ASCII characters LaTeX reads as commands, in math. */
const ASCII_MATH: Readonly<Record<string, string>> = { "{": "\\{", "}": "\\}", "%": "\\%", "#": "\\#", "&": "\\&", $: "\\$", _: "\\_", "~": "\\sim ", "^": "\\wedge ", "\\": "\\backslash " };

/** Words an mi may hold that LaTeX has as an operator. */
const FUNCTIONS = new Set(["sin", "cos", "tan", "sec", "csc", "cot", "log", "ln", "lim", "det", "exp", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "coth", "max", "min", "gcd", "sup", "inf", "lg", "arg", "deg", "dim", "ker", "Pr", "liminf", "limsup"]);
const OPERATOR_NAMES = new Set(["sech", "csch", "arcsec", "arccsc", "arccot", "cis", "proj", "comp", "curl", "div", "sgn", "Var", "lcm", "Re", "Im"]);

/** One character in math as LaTeX; a character with none is kept and counted. */
function mathChar(ch: string, tally: Tally): string {
  if (ch >= " " && ch <= "~") return ASCII_MATH[ch] ?? ch;
  const s = SYMBOLS[ch];
  if (s !== undefined) return s;
  const g = GREEK[ch];
  if (g !== undefined) return "\\" + g + " ";
  if (/\s/u.test(ch)) return " ";
  bump(tally.symbols, ch);
  return ch;
}

/** A run of characters in math. */
export function mathText(text: string, tally: Tally): string {
  let out = "";
  for (const ch of text) out += mathChar(ch, tally);
  return out;
}

const TEXT_ESCAPES: Readonly<Record<string, string>> = { "\\": "\\textbackslash{}", "{": "\\{", "}": "\\}", $: "\\$", "&": "\\&", "#": "\\#", "^": "\\^{}", _: "\\_", "%": "\\%", "~": "\\~{}" };

/** Text inside \text{}: LaTeX's special characters escaped, the rest as it is. */
function textEscape(text: string): string {
  return text.replace(/[\\{}$&#^_%~]/gu, (c) => TEXT_ESCAPES[c] ?? c).replace(/\u200b/gu, "").replace(/\u00a0/gu, " ");
}

const elementKids = (el: XmlElement): XmlElement[] => el.children.filter(isElement);

/** A group for a script or an argument: braces unless it is one character or one command. */
function group(s: string): string {
  const t = s.trim();
  return "{" + t + "}";
}

/** A base for a script: braced when empty, so the script has something to sit on. */
function base(s: string): string {
  const t = s.trim();
  return t === "" ? "{}" : t;
}

const ACCENTS_OVER: Readonly<Record<string, string>> = {
  "\u00af": "overline", "\u203e": "overline", "_": "overline", "\u2015": "overline", "-": "overline", "\u2212": "overline",
  "\u2192": "vec", "\u20d7": "vec", "\u27f6": "overrightarrow", "^": "hat", "\u02c6": "hat", "\u0302": "hat", "\u02dc": "tilde", "~": "tilde", "\u0303": "tilde",
  "\u02d9": "dot", "\u0307": "dot", "\u00a8": "ddot", "\u0308": "ddot", "\u23de": "overbrace", "\ufe37": "overbrace", "\u2194": "overleftrightarrow",
};
const ACCENTS_UNDER: Readonly<Record<string, string>> = { "\u23df": "underbrace", "\ufe38": "underbrace", "_": "underline", "\u00af": "underline", "\u2015": "underline" };
const BIG = /^\\(?:sum|prod|int|iint|iiint|oint|lim|max|min|sup|inf|liminf|limsup|bigcup|bigcap) ?$/u;

const FENCE: Readonly<Record<string, string>> = { "{": "\\{", "}": "\\}", "<": "\\langle ", ">": "\\rangle ", "||": "\\|", "\u2016": "\\|", "\u3008": "\\langle ", "\u3009": "\\rangle ", "\u27e8": "\\langle ", "\u27e9": "\\rangle " };

function emLength(v: string | undefined): number {
  const m = /^([\d.]+)\s*(em|ex|px|pt)?$/u.exec((v ?? "").trim());
  if (m === null) return 0;
  const n = Number.parseFloat(m[1]!);
  return m[2] === "ex" ? n / 2 : m[2] === "px" || m[2] === "pt" ? n / 16 : n;
}

/** One MathML node as LaTeX. */
export function toLatex(node: XmlNode, tally: Tally): string {
  if (typeof node === "string") return node.trim() === "" ? "" : mathText(node.trim(), tally);
  const el = node;
  const kidsLatex = (): string => el.children.map((c) => toLatex(c, tally)).join("");
  const nth = (i: number): string => {
    const k = elementKids(el)[i];
    return k === undefined ? "" : toLatex(k, tally);
  };
  const variant = el.attrs.mathvariant;
  // A bracket has no bold or double-struck form a reader needs: it stays a plain bracket, so it pairs.
  const styled = (s: string): string => /^\s*[()[\]|]\s*$/u.test(s) ? s : (variant === "bold" || variant === "bold-italic" ? "\\mathbf{" + s.trim() + "}" : variant === "double-struck" ? "\\mathbb{" + s.trim() + "}" : s);
  tally.converted++;
  switch (el.local) {
    case "math": case "mrow": case "mpadded": case "maction": case "merror":
      return kidsLatex();
    case "mstyle": {
      const inner = kidsLatex();
      return variant === "bold" || variant === "bold-italic" || el.attrs.fontweight === "bold" ? "\\mathbf{" + inner.trim() + "}" : inner;
    }
    case "semantics": {
      const k = elementKids(el)[0];
      return k === undefined ? "" : toLatex(k, tally);
    }
    case "annotation": case "annotation-xml": case "maligngroup": case "malignmark": case "none": case "mprescripts":
      return "";
    case "mi": {
      const t = textOf(el).trim();
      if (t === "") return "";
      const word = /^[A-Za-z]{2,}$/u.test(t);
      if (word && FUNCTIONS.has(t)) return "\\" + t + " ";
      if (word && OPERATOR_NAMES.has(t)) return "\\operatorname{" + t + "} ";
      if (word && t.length > 2) return styled("\\mathrm{" + t + "}");
      if (variant === "normal" && /^[A-Za-z]$/u.test(t)) return "\\mathrm{" + t + "}";
      return styled(mathText(t, tally));
    }
    case "mn":
      return styled(mathText(textOf(el).trim(), tally));
    case "mo": {
      const t = textOf(el).trim();
      if (FUNCTIONS.has(t)) return "\\" + t + " ";
      return styled(mathText(t, tally));
    }
    case "ms":
      return "\\text{\"" + textEscape(textOf(el)) + "\"}";
    case "mtext": {
      const raw = textOf(el);
      const t = raw.replace(/\u200b/gu, "");
      if (t.trim() === "") return t.length > 0 ? "\\ " : "";
      // A function name set as text ("sin", "lim") is the operator.
      if (FUNCTIONS.has(t.trim())) return "\\" + t.trim() + " ";
      // Text with no letter is a symbol or a number set as text: read it as math.
      if (!/\p{L}{2,}/u.test(t)) return mathText(t.trim(), tally);
      // A space at either end is kept outside the braces, where the tidy step cannot take it.
      const lead = /^\s/u.test(t) ? "\\ " : "";
      const trail = /\s$/u.test(t) ? "\\ " : "";
      return lead + "\\text{" + textEscape(t.trim()) + "}" + trail;
    }
    case "mspace": {
      if (el.attrs.linebreak === "newline") return " ";
      const w = emLength(el.attrs.width);
      return w >= 1 ? "\\quad " : " ";
    }
    case "msup": {
      const sup = nth(1).trim();
      if (/^'+$/u.test(sup)) return base(nth(0)) + sup;
      return base(nth(0)) + "^" + group(sup);
    }
    case "msub":
      return base(nth(0)) + "_" + group(nth(1));
    case "msubsup":
      return base(nth(0)) + "_" + group(nth(1)) + "^" + group(nth(2));
    case "mfrac":
      return el.attrs.bevelled === "true" ? group(nth(0)) + "/" + group(nth(1)) : "\\frac" + group(nth(0)) + group(nth(1));
    case "msqrt":
      return "\\sqrt" + group(kidsLatex());
    case "mroot":
      return "\\sqrt[" + nth(1).trim() + "]" + group(nth(0));
    case "mover": {
      const [b, o] = elementKids(el);
      const ot = o === undefined ? "" : textOf(o).trim();
      const acc = ACCENTS_OVER[ot];
      if (acc !== undefined && o !== undefined && (o.local === "mo" || o.local === "mi" || o.local === "mtext")) {
        tally.converted++;
        return "\\" + acc + group(nth(0));
      }
      const bl = nth(0);
      if (BIG.test(bl)) return bl.trim() + "^" + group(nth(1));
      return "\\overset" + group(nth(1)) + group(bl);
    }
    case "munder": {
      const [, u] = elementKids(el);
      const ut = u === undefined ? "" : textOf(u).trim();
      const acc = ACCENTS_UNDER[ut];
      if (acc !== undefined && u !== undefined && (u.local === "mo" || u.local === "mi" || u.local === "mtext")) {
        tally.converted++;
        return "\\" + acc + group(nth(0));
      }
      const bl = nth(0);
      if (BIG.test(bl) || /^\\lim/u.test(bl.trim())) return bl.trim() + "_" + group(nth(1));
      if (/^\\underbrace/u.test(bl.trim()) || /^\\overbrace/u.test(bl.trim())) return bl.trim() + "_" + group(nth(1));
      return "\\underset" + group(nth(1)) + group(bl);
    }
    case "munderover": {
      const bl = nth(0);
      if (BIG.test(bl) || bl.trim() === "") return base(bl).trim() + "_" + group(nth(1)) + "^" + group(nth(2));
      return "\\overset" + group(nth(2)) + "{\\underset" + group(nth(1)) + group(bl) + "}";
    }
    case "mtable": {
      const rows = elementKids(el).filter((r) => r.local === "mtr" || r.local === "mlabeledtr");
      const cells = rows.map((r) => elementKids(r).filter((c) => c.local === "mtd").map((c) => trimLatex(toLatex(c, tally))));
      const cols = Math.max(1, ...cells.map((r) => r.length));
      for (const r of rows) tally.converted += 1 + elementKids(r).length;
      return "\\begin{array}{" + "l".repeat(cols) + "}" + cells.map((r) => r.join(" & ")).join(" \\\\ ") + "\\end{array}";
    }
    case "mtr": case "mlabeledtr":
      return elementKids(el).map((c) => trimLatex(toLatex(c, tally))).join(" & ");
    case "mtd":
      return kidsLatex();
    case "mfenced": {
      const open = el.attrs.open ?? "(";
      const close = el.attrs.close ?? ")";
      const seps = (el.attrs.separators ?? ",").replace(/\s/gu, "");
      const parts = elementKids(el).map((k) => toLatex(k, tally));
      const joined = parts.map((p, i) => (i === 0 ? p : (seps === "" ? "" : mathText(seps[Math.min(i - 1, seps.length - 1)]!, tally)) + p)).join("");
      return (FENCE[open] ?? mathText(open, tally)) + joined + (FENCE[close] ?? mathText(close, tally));
    }
    case "menclose": {
      const n = (el.attrs.notation ?? "longdiv").trim();
      const inner = kidsLatex().trim();
      if (/strike/u.test(n)) return "\\cancel{" + inner + "}";
      if (n === "box" || n === "roundedbox") return "\\boxed{" + inner + "}";
      bump(tally.approximated, "menclose notation=" + n);
      return inner;
    }
    case "mphantom":
      return "\\phantom{" + kidsLatex().trim() + "}";
    case "mmultiscripts": {
      const ks = elementKids(el);
      const pre = ks.findIndex((k) => k.local === "mprescripts");
      const post = (pre < 0 ? ks.slice(1) : ks.slice(1, pre)).map((k) => toLatex(k, tally));
      const preS = pre < 0 ? [] : ks.slice(pre + 1).map((k) => toLatex(k, tally));
      const scripts = (xs: string[]): string => {
        let s = "";
        for (let i = 0; i + 1 < xs.length + 1; i += 2) {
          if ((xs[i] ?? "").trim() !== "") s += "_" + group(xs[i]!);
          if ((xs[i + 1] ?? "").trim() !== "") s += "^" + group(xs[i + 1]!);
        }
        return s;
      };
      const b = ks[0] === undefined ? "" : toLatex(ks[0], tally);
      return (preS.length > 0 ? "{}" + scripts(preS) : "") + base(b) + scripts(post);
    }
    default:
      tally.converted--;
      bump(tally.elements, el.local);
      return kidsLatex();
  }
}

/**
 * LaTeX with its spaces at either end cut, and a control space cut with them: "x\\ " trimmed is
 * "x", never "x\\", whose lone backslash would take the next character.
 */
export function trimLatex(s: string): string {
  const t = s.trim();
  const lone = /\\+$/u.exec(t)?.[0].length ?? 0;
  return lone % 2 === 1 ? t.slice(0, -1).trimEnd() : t;
}

/** A math element as LaTeX, spaces tidied; display when the element says so. */
export function mathToLatex(math: XmlElement, tally: Tally): { latex: string; display: boolean } {
  const latex = toLatex(math, tally).replace(/\s+/gu, " ").replace(/ ([}_^)\],.;:!?'])/gu, "$1").replace(/([{(\[]) /gu, "$1");
  return { latex: trimLatex(latex), display: math.attrs.display === "block" };
}
