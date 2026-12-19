/**
 * A spoken form of LaTeX for a formula's accessible name: "x squared plus 1 over 2", not
 * "x^2+\\frac{1}{2}". It covers the common cases (fractions, roots, powers, subscripts, Greek
 * letters, relations, the usual functions); anything else is read by its command name.
 */

type Token =
  | { readonly kind: "cmd"; readonly name: string }
  | { readonly kind: "char"; readonly ch: string }
  | { readonly kind: "num"; readonly text: string }
  | { readonly kind: "word"; readonly text: string };

/** Commands whose braced argument is plain words, read as written. */
const TEXT_COMMANDS = new Set(["text", "textbf", "textit", "mathrm", "operatorname", "mbox"]);

function tokenize(latex: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < latex.length) {
    const c = latex[i]!;
    if (c === "\\") {
      const m = /^\\([A-Za-z]+|.)/.exec(latex.slice(i));
      const name = m?.[1] ?? "";
      i += 1 + name.length;
      const text = TEXT_COMMANDS.has(name) ? /^\s*\{([^{}]*)\}/.exec(latex.slice(i)) : null;
      if (text) {
        // Words, and any $…$ formula inside them read as maths ("\mbox{if $x<-1$}" in a case).
        for (const [k, piece] of text[1]!.split("$").entries()) {
          if (k % 2 === 1) out.push(...tokenize(piece));
          else if (piece.trim() !== "") out.push({ kind: "word", text: piece.trim() });
        }
        i += text[0].length;
        continue;
      }
      // An environment is named once by its word: "cases", then "end cases".
      const env = name === "begin" || name === "end" ? /^\s*\{([A-Za-z*]+)\}/.exec(latex.slice(i)) : null;
      if (env) {
        out.push({ kind: "word", text: (name === "end" ? "end " : "") + env[1]!.replace("*", "") });
        i += env[0].length;
        continue;
      }
      out.push({ kind: "cmd", name });
      // A space after a word command only ends the name.
      if (/^[A-Za-z]/.test(name)) while (latex[i] === " ") i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = /^[0-9]*\.?[0-9]+|^[0-9]+/.exec(latex.slice(i));
      const text = m?.[0] ?? c;
      out.push({ kind: "num", text });
      i += text.length;
      continue;
    }
    if (!/\s/.test(c)) out.push({ kind: "char", ch: c });
    i++;
  }
  return out;
}

const GREEK = new Set([
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi",
  "pi", "rho", "sigma", "tau", "upsilon", "phi", "varphi", "chi", "psi", "omega",
]);

const WORDS: Readonly<Record<string, string>> = {
  cdot: "times", times: "times", div: "divided by", pm: "plus or minus", mp: "minus or plus",
  le: "is less than or equal to", leq: "is less than or equal to", ge: "is greater than or equal to", geq: "is greater than or equal to",
  ne: "is not equal to", neq: "is not equal to", approx: "is approximately equal to", equiv: "is equivalent to", sim: "is similar to",
  infty: "infinity", to: "goes to", rightarrow: "goes to", Rightarrow: "implies", implies: "implies", iff: "if and only if",
  sin: "sine", cos: "cosine", tan: "tangent", cot: "cotangent", sec: "secant", csc: "cosecant", log: "log", ln: "natural log", exp: "exp",
  lim: "the limit", sum: "the sum", prod: "the product", int: "the integral", partial: "partial", nabla: "nabla",
  in: "in", notin: "not in", subset: "subset of", cup: "union", cap: "intersection", forall: "for all", exists: "there exists",
  degree: "degrees", circ: "degrees", ldots: "dot dot dot", cdots: "dot dot dot", dots: "dot dot dot", angle: "angle", perp: "is perpendicular to",
  parallel: "is parallel to", "{": "open brace", "}": "close brace", "%": "percent", "&": "and", "#": "number", "$": "dollar",
};

const SILENT = new Set(["left", "right", "displaystyle", "textstyle", ",", ";", ":", "!", " ", "quad", "qquad", "big", "Big", "bigl", "bigr", "Bigl", "Bigr", "limits"]);
const AS_TEXT = new Set(["text", "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "operatorname", "textbf", "textit", "boldsymbol", "mathbb", "mathcal"]);

const CHARS: Readonly<Record<string, string>> = {
  "+": "plus", "-": "minus", "=": "equals", "<": "is less than", ">": "is greater than", "(": "open paren", ")": "close paren",
  "[": "open bracket", "]": "close bracket", "|": "bar", "/": "over", "*": "times", ",": "comma", "!": "factorial", "'": "prime", ":": "colon",
};

const ORDINAL: Readonly<Record<string, string>> = { "2": "square", "3": "cube", "4": "fourth", "5": "fifth" };

class Reader {
  private i = 0;
  private readonly tokens: Token[];
  constructor(tokens: readonly Token[]) {
    this.tokens = [...tokens];
  }

  /** Words up to the end, or up to the closing brace of the group being read. */
  list(stop?: string): string[] {
    const out: string[] = [];
    while (this.i < this.tokens.length) {
      const t = this.tokens[this.i]!;
      if (stop !== undefined && t.kind === "char" && t.ch === stop) {
        this.i++;
        return out;
      }
      out.push(...this.item());
    }
    return out;
  }

  /** One argument: a braced group, or a single token. */
  private arg(): string[] {
    const t = this.tokens[this.i];
    if (!t) return [];
    if (t.kind === "char" && t.ch === "{") {
      this.i++;
      return this.list("}");
    }
    if (t.kind === "num") {
      // A bare digit argument takes one digit only: x^23 is x to the 2, then 3.
      this.i++;
      if (t.text.length > 1) {
        this.tokens.splice(this.i, 0, { kind: "num", text: t.text.slice(1) });
        return [t.text[0]!];
      }
      return [t.text];
    }
    return this.item();
  }

  /** An optional [..] argument, as text. */
  private optional(): string[] | null {
    const t = this.tokens[this.i];
    if (!(t && t.kind === "char" && t.ch === "[")) return null;
    this.i++;
    return this.list("]");
  }

  private item(): string[] {
    const t = this.tokens[this.i++]!;
    if (t.kind === "num" || t.kind === "word") return [t.text];
    if (t.kind === "char") {
      if (t.ch === "{") return this.list("}");
      if (t.ch === "^") return power(this.arg());
      if (t.ch === "_") return ["sub", ...grouped(this.arg())];
      if (t.ch === "}" || t.ch === "&" || t.ch === "~") return [];
      return [CHARS[t.ch] ?? t.ch];
    }
    const name = t.name;
    if (SILENT.has(name)) return [];
    if (name === "frac" || name === "dfrac" || name === "tfrac") {
      const top = this.arg();
      const bottom = this.arg();
      if (top.length === 1 && bottom.length === 1) return [top[0]!, "over", bottom[0]!];
      return ["the fraction", ...top, "over", ...bottom, "end fraction"];
    }
    if (name === "sqrt") {
      const index = this.optional();
      const body = this.arg();
      const n = index?.join(" ") ?? "2";
      const root = ORDINAL[n] !== undefined ? "the " + ORDINAL[n] + " root of" : "the root " + n + " of";
      return [root, ...grouped(body, "end root")];
    }
    if (AS_TEXT.has(name)) return this.arg();
    if (GREEK.has(name)) return [name.replace(/^var/, "")];
    if (GREEK.has(name.toLowerCase())) return ["capital " + name.toLowerCase()];
    if (name === "\\") return ["new line"];
    return [WORDS[name] ?? name];
  }
}

function grouped(words: readonly string[], end = "end"): string[] {
  return words.length <= 1 ? [...words] : [...words, end];
}

function power(exp: readonly string[]): string[] {
  const e = exp.join(" ");
  if (e === "2") return ["squared"];
  if (e === "3") return ["cubed"];
  if (e === "prime") return ["prime"];
  if (exp.length === 1) return ["to the power", e];
  return ["to the power", ...exp, "end power"];
}

/** The words a screen reader should say for the formula. Never empty for a non-empty input. */
export function latexSpeech(latex: string): string {
  const words = new Reader(tokenize(latex)).list().filter((w) => w !== "");
  const spoken = words.join(" ").replace(/\s+/g, " ").trim();
  return spoken === "" ? latex.trim() : spoken;
}
