/** The tree as plain spoken words, for screen readers: "x squared plus two x plus one". */
import { splitInlineMath } from "./inline.ts";
import { parseTolerant } from "./parse.ts";
import {
  ACCENT_WORDS, BAR_WORDS, BIGOP_WORDS, CUSTOM_FUNC_WORDS, FENCE_WORDS, FONT_WORDS, FUNC_WORDS, OP_WORDS, PREFIX_WORDS,
  SET_WORDS, STACK_WORDS, numberWords, ordinalWord, symbolWords,
} from "./speech-words.ts";
import { funcText } from "./symbols.ts";
import type {
  AccentNode, BigOpNode, FencedNode, MathNode, MatrixNode, RowNode, ScriptsNode, StackNode,
} from "./tree.ts";

/** Only English is spoken for now; a new locale is a new word table. */
export type SpeechLocale = "en";

/**
 * "exact" (the default) is for screen readers: every grouping said, with end markers, so nothing is ambiguous.
 * "teacher" is how a teacher says it aloud, for narration only: "y equals x squared over two", "the derivative of x
 * squared is two x", "the integral from zero to one of x squared, d x". It falls back to the exact words wherever
 * the short form could be heard two ways, such as a sum under a fraction bar.
 */
export type SpeechStyle = "exact" | "teacher";

export interface SpeechOptions {
  readonly locale: SpeechLocale;
  readonly style?: SpeechStyle;
}

/** Plain words for a tree, such as "the integral from zero to one of x squared d x". */
export function toSpeech(tree: MathNode, options: SpeechOptions = { locale: "en" }): string {
  void options.locale;
  return tidy(speak(tree, options.style === "teacher" ? { teacher: true } : {}));
}

/**
 * A sentence with mathematics between dollar signs, as words: the prose kept, each formula said in the chosen style.
 * "Here is the graph of $y = \frac{x^2}{2}$." in the teacher style is "Here is the graph of y equals x squared over two."
 */
export function textToSpeech(text: string, options: SpeechOptions = { locale: "en" }): string {
  // The pages' own splitter (inline.ts): a money amount such as "$5 and $6" stays words; a lone $ stays text.
  // A voice never gets a dollar sign: money is said as "5 dollars", any other lone sign is left out.
  const prose = (s: string): string => s.replace(/\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)/g, "$1 dollars").replace(/\$/g, "");
  const said = splitInlineMath(text).map((p) => (p.math ? " " + toSpeech(parseTolerant(p.text).tree, options) + " " : prose(p.text)));
  return said.join("").replace(/\s+/g, " ").replace(/ ([,.;:!?])/g, "$1").trim();
}

/** Where a node sits: inside a set's braces a colon reads "such that", under a limit an arrow "approaches". */
interface Ctx {
  readonly inSet?: boolean;
  readonly underLimit?: boolean;
  /** Under a big operator or \max, or after a quantifier: \in reads "in", as in "the sum over i in S". */
  readonly bound?: boolean;
  /** The row goes on from a line above, so a leading + is "plus", not "positive". Only the row's own items see it. */
  readonly continues?: boolean;
  /** Said as a teacher says it aloud (SpeechStyle "teacher"). */
  readonly teacher?: boolean;
}

/** Spaces collapsed, no space before a comma, semicolon or colon, and no doubled commas. */
function tidy(text: string): string {
  return text.replace(/\s+/g, " ").replace(/ ([,;:])/g, "$1").replace(/,(,)+/g, ",").replace(/[\s,]+$/, "").trim();
}

const join = (...parts: string[]): string => parts.filter((p) => p !== "").join(" ");

const isOperand = (n: MathNode | undefined): boolean =>
  n !== undefined && n.kind !== "space" && !(n.kind === "op" && n.cls !== "postfix");

/** The items of a row or group without spaces, or the node alone. */
function solid(node: MathNode): MathNode[] {
  const items = node.kind === "row" ? node.items : node.kind === "group" ? node.body.items : [node];
  return items.filter((n) => n.kind !== "space");
}

/** One plain item: a short reading needs no end marker. */
function isSimple(node: MathNode): boolean {
  if (node.kind === "row" || node.kind === "group") {
    const items = solid(node);
    return items.length === 1 && items[0] !== undefined && isSimple(items[0]);
  }
  if (node.kind === "styled") return isSimple(node.body);
  return node.kind === "number" || node.kind === "ident" || node.kind === "symbol" || node.kind === "text";
}

/** A relation ends a big operator's body; a separating bar does not. */
const isRelation = (n: MathNode | undefined): boolean => n?.kind === "op" && n.cls === "rel" && n.op !== "\\mid";

/** A name that takes what follows as its argument: \sin, \max_{x}, \underset{x}{\max}. */
const isFunc = (n: MathNode): boolean =>
  n.kind === "func" || (n.kind === "scripts" && n.base.kind === "func") || (n.kind === "stack" && n.base.kind === "func");

const isBigop = (n: MathNode): boolean =>
  n.kind === "bigop" || (n.kind === "scripts" && n.base.kind === "bigop") || (n.kind === "stack" && n.base.kind === "bigop");

function speak(node: MathNode, c: Ctx): string {
  switch (node.kind) {
    case "row": return items(node.items, c);
    case "group": return items(node.body.items, c);
    case "number": return numberWords(node.value);
    case "ident": return node.name === node.name.toLowerCase() ? node.name : "capital " + node.name;
    case "symbol": return symbolWords(node.name);
    case "op": return opWord(node.op, node.role, c, false);
    case "scripts": return scripts(node, c);
    case "frac": return (c.teacher ? teacherFrac(node.num, node.den, c) : undefined) ?? derivative(node.num, node.den, c) ?? (isSimple(node.num) && isSimple(node.den)
      ? join("the fraction", speak(node.num, c), "over", speak(node.den, c))
      : join("the fraction with numerator", speak(node.num, c), "and denominator", speak(node.den, c) + ", end fraction"));
    case "binom": return isSimple(node.top) && isSimple(node.bottom)
      ? join(speak(node.top, c), "choose", speak(node.bottom, c))
      : join("the binomial coefficient with top", speak(node.top, c) + ", and bottom", speak(node.bottom, c) + ", end binomial");
    case "sqrt": return root(node.body, node.index, c);
    case "bigop": return bigop(node, c);
    case "func": return node.custom ? customFunc(node.name) : FUNC_WORDS[node.name] ?? node.name;
    case "fenced": return fenced(node, c);
    case "text": return textWords(node.text, c);
    case "matrix": return matrix(node, c, undefined);
    case "align": return lines(node.rows, c);
    case "space": return "";
    case "styled": return styled(node.font, node.body, c);
    case "accent": return accent(node, c);
    case "stack": return stack(node, c);
    case "color": {
      const name = node.color.startsWith("#") ? "colour" : node.color.split("!")[0] ?? "colour";
      return join("in " + name + ":", speak(node.body, c) + ", end " + name);
    }
    case "tag": return node.starred ? "labelled " + textWords(node.text, c) : "equation " + textWords(node.text, c);
    case "error": return "error, " + errorWords(node.message);
  }
}

/** A parse error in words: a command is said by its name, as "unknown command foo", never with its backslash. */
function errorWords(message: string): string {
  return message.replace(/\\([A-Za-z]+)/g, "$1").replace(/\\/g, "backslash ");
}

/** Text as words; math written inside it between dollar signs is spoken as math. */
function textWords(text: string, c: Ctx = {}): string {
  const parts = text.split("$");
  return parts.map((p, i) => (i % 2 === 1 ? speak(parseTolerant(p).tree, c.teacher ? { teacher: true } : {}) : p.replace(/\\([%$&#_{}])/g, "$1").replace(/\\[A-Za-z]+/g, " ").replace(/[{}]/g, ""))).join(" ").trim();
}

function customFunc(name: string): string {
  const text = funcText(name);
  return CUSTOM_FUNC_WORDS[text] ?? text;
}

function opWord(op: string, role: string | undefined, c: Ctx, prefix: boolean): string {
  if (op === "\\mid") return BAR_WORDS[role ?? "divides"] ?? "divides";
  if (op === ":" && c.inSet) return "such that";
  if (op === "\\in" && (c.inSet || c.bound)) return "in";
  if (op === "\\to" && c.underLimit) return c.teacher ? "goes to" : "approaches";
  if (prefix) return PREFIX_WORDS[op] ?? OP_WORDS[op] ?? op;
  const word = OP_WORDS[op];
  if (word !== undefined) return word;
  if (op.startsWith("\\not")) return "not " + (OP_WORDS[op.slice(4)] ?? op.slice(5)).replace(/^is /, "");
  return op.replace(/^\\/, "");
}

/** A row in reading order. A big operator takes the rest of the row, up to a relation, as its body. */
function items(list: readonly MathNode[], outer: Ctx): string {
  const out: string[] = [];
  const continues = outer.continues === true;
  let c: Ctx = { ...outer, continues: false };
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item === undefined) continue;
    const before = list[i - 1];
    const next = list[i + 1];
    if (item.kind === "symbol" && (item.name === "forall" || item.name === "exists" || item.name === "nexists")) c = { ...c, bound: true };
    if (item.kind === "op" && (item.op === ":" || (item.cls === "rel" && item.op !== "\\in"))) c = { ...c, bound: outer.bound === true };
    if (item.kind === "symbol" && item.name === "nabla" && next !== undefined) {
      if (next.kind === "op" && (next.op === "\\cdot" || next.op === "\\times")) {
        out.push(next.op === "\\cdot" ? "the divergence of" : "the curl of");
        i++;
        continue;
      }
      if (isOperand(next)) {
        out.push("the gradient of");
        continue;
      }
    }
    if (item.kind === "scripts" && item.base.kind === "symbol" && item.base.name === "nabla" && !item.sub && item.sup && isOperand(next)) {
      const p = solid(item.sup);
      if (p.length === 1 && p[0]?.kind === "number" && p[0].value === "2") {
        out.push("the Laplacian of");
        continue;
      }
    }
    if (item.kind === "op") {
      const prefix = item.cls === "bin" && (i === 0 ? !continues : !isOperand(before));
      // A teacher says "the derivative of x squared is two x", but "y equals x squared".
      const is = c.teacher === true && item.op === "=" && !prefix && out.join(" ").startsWith("the ");
      out.push(is ? "is" : opWord(item.op, item.role, c, prefix));
    } else if (isBigop(item)) {
      let end = i + 1;
      while (end < list.length && !isRelation(list[end])) end++;
      const body = c.teacher ? integrandWords(item, list.slice(i + 1, end), c) : items(list.slice(i + 1, end), c);
      out.push(join(speak(item, c), body === "" ? "" : "of", body));
      i = end - 1;
    } else if (c.teacher && (isFunc(item) || isFunctionName(item)) && list[i + 1]?.kind === "fenced" && (list[i + 1] as FencedNode).left === "(" && (list[i + 1] as FencedNode).right === ")") {
      // f(x) is "f of x"; a longer argument ends on a pause: "f of x plus h, minus f of x".
      const body = (list[i + 1] as FencedNode).body;
      out.push(join(speak(item, c), "of", speak(body, c) + (isShort(body) ? "" : ",")));
      i++;
    } else if (isFunc(item) && isOperand(list[i + 1])) {
      const next = list[i + 1];
      const arg = next?.kind === "fenced" && next.left === "(" && isSimple(next.body) ? speak(next.body, c) : speak(next as MathNode, c);
      // \det before a grid that already says "the determinant of" is said once.
      const saidTwice = item.kind === "func" && item.name === "det" && arg.startsWith("the determinant of ");
      out.push(saidTwice ? arg : join(speak(item, c), "of", arg));
      i++;
    } else {
      out.push(speak(item, c));
    }
  }
  return out.filter((p) => p !== "").join(" ");
}

/** Letters a teacher reads as functions before a bracket: f(x) is "f of x", but a(b + c) stays a product. */
const FUNCTION_LETTERS = new Set(["f", "g", "h", "F", "G", "H"]);

/** f, g or h, or one of them with primes, as in f'(x). */
function isFunctionName(n: MathNode): boolean {
  if (n.kind === "ident") return FUNCTION_LETTERS.has(n.name);
  return n.kind === "scripts" && n.base.kind === "ident" && FUNCTION_LETTERS.has(n.base.name) && !n.sub && !n.sup && (n.primes ?? 0) > 0;
}

/**
 * A short term a teacher says without a pause: at most three plain items, a power or subscript of a plain item, or a
 * negated one, with no operator between them: x, 2x, x squared, minus x, pi r squared.
 */
function isShort(node: MathNode): boolean {
  const list = solid(node);
  if (list.length === 0 || list.length > 3) return false;
  return list.every((n, k) =>
    isSimple(n)
    || (n.kind === "op" && n.op === "-" && k === 0 && list.length > 1)
    || (n.kind === "scripts" && isSimple(n.base) && (!n.sub || isSimple(n.sub)) && (!n.sup || isSimple(n.sup)))
    || (n.kind === "accent" && isSimple(n.body)));
}

/** True when a part holds something a short fraction reading cannot carry: a fraction, a big operator or a relation. */
function heavy(node: MathNode): boolean {
  return solid(node).some((n) => n.kind === "frac" || n.kind === "bigop" || isBigop(n) || n.kind === "matrix" || n.kind === "align" || isRelation(n));
}

const FRACTION_WORDS: Readonly<Record<string, readonly [string, string]>> = {
  "2": ["half", "halves"], "3": ["third", "thirds"], "4": ["quarter", "quarters"],
};

/** A small fraction of whole numbers as a teacher says it: "a half", "three quarters", "two fifths". */
function numberFraction(top: string, bottom: string): string | undefined {
  if (!/^[1-9][0-9]?$/.test(top) || !/^([2-9]|10)$/.test(bottom)) return undefined;
  const ord = ordinalWord(bottom);
  const names = FRACTION_WORDS[bottom] ?? (ord === undefined ? undefined : [ord, ord + "s"] as const);
  if (names === undefined) return undefined;
  return top === "1" ? "a " + names[0] : numberWords(top) + " " + names[1];
}

/**
 * A fraction as a teacher reads it: "a half", "x squared over two", "x plus one, all over two", "d y by d x", or "the
 * derivative of". Undefined where the short form could be heard two ways; the exact words are said then.
 */
function teacherFrac(num: MathNode, den: MathNode, c: Ctx): string | undefined {
  const top = solid(num);
  const below = solid(den);
  const a = top.length === 1 ? top[0] : undefined;
  const b = below.length === 1 ? below[0] : undefined;
  if (a?.kind === "number" && b?.kind === "number") {
    const said = numberFraction(a.value, b.value);
    if (said !== undefined) return said;
  }
  const d = teacherDerivative(top, below, c);
  if (d !== undefined) return d;
  if (differential(top[0]) !== undefined) return undefined;
  if (isShort(den) && isShort(num)) return join(speak(num, c), "over", speak(den, c));
  if (isShort(den) && !heavy(num)) return join(speak(num, c) + ",", "all over", speak(den, c));
  return undefined;
}

/** d over d x, d y over d x and their powers, as a teacher says them; undefined for anything else. */
function teacherDerivative(top: readonly MathNode[], below: readonly MathNode[], c: Ctx): string | undefined {
  const d = differential(top[0]);
  if (!d || below.length !== 2) return undefined;
  const dx = differential(below[0]);
  let v = below[1];
  let order = 1;
  if (!dx || dx.order !== 1 || dx.partial !== d.partial || !v) return undefined;
  if (v.kind === "scripts" && v.sup && !v.sub && !v.primes) {
    const p = solid(v.sup);
    if (p.length !== 1 || p[0]?.kind !== "number" || !/^[1-9]$/.test(p[0].value)) return undefined;
    order = Number(p[0].value);
    v = v.base;
  }
  if (order !== d.order || !(v.kind === "ident" || v.kind === "symbol")) return undefined;
  const x = speak(v, c);
  const rest = top.slice(1);
  if (d.partial) {
    if (d.order !== 1) return undefined;
    return rest.length === 0 ? "the partial derivative with respect to " + x + " of" : rest.length === 1 && isShort(rest[0] as MathNode) ? join("partial", items(rest, c), "by partial", x) : undefined;
  }
  const power = d.order === 1 ? "" : d.order === 2 ? " squared" : d.order === 3 ? " cubed" : " to the " + (ordinalWord(String(d.order)) ?? numberWords(String(d.order)));
  if (rest.length === 0) return "the " + (ORDER_WORDS[d.order] ?? "") + "derivative of";
  if (rest.length !== 1 || !isShort(rest[0] as MathNode)) return undefined;
  return join("d" + power, items(rest, c), "by d", x + power);
}

const INTEGRALS = new Set(["int", "iint", "iiint", "oint"]);

/** An integral's body with a pause before its d x, as a teacher says it: "x squared, d x". */
function integrandWords(op: MathNode, body: readonly MathNode[], c: Ctx): string {
  const base = op.kind === "bigop" ? op : op.kind === "scripts" || op.kind === "stack" ? op.base : op;
  const list = body.filter((n) => n.kind !== "space");
  const last = list[list.length - 1];
  const dee = list[list.length - 2];
  const isD = dee !== undefined && ((dee.kind === "ident" && dee.name === "d") || (dee.kind === "styled" && dee.font === "mathrm" && dee.body.kind === "ident" && dee.body.name === "d"));
  if (base.kind !== "bigop" || !INTEGRALS.has(base.name.replace(/^\\/, "")) || !isD || last === undefined || list.length < 3) return items(body, c);
  return items(list.slice(0, -2), c) + ", d " + speak(last, c) + ",";
}

const SUPERSCRIPT_OPS: Readonly<Record<string, string>> = { "*": "star", "+": "plus", "-": "minus", "\\times": "times", "\\perp": "perp", "\\dagger": "dagger" };

/** What a superscript says after its base. */
function power(sup: MathNode, base: MathNode, c: Ctx): string {
  const parts = solid(sup);
  const only = parts.length === 1 ? parts[0] : undefined;
  if (only?.kind === "number" && only.value === "2") return "squared";
  if (only?.kind === "number" && only.value === "3") return "cubed";
  if (only?.kind === "op" && only.op === "\\circ") return "degrees";
  if (only?.kind === "symbol" && (only.name === "top" || only.name === "intercal")) return "transpose";
  if (only?.kind === "styled" && only.font === "mathsf" && only.body.kind === "ident" && only.body.name === "T") return "transpose";
  if (only?.kind === "symbol" && only.name === "prime") return "prime";
  if (only?.kind === "symbol" && only.name === "complement") return "complement";
  if (only?.kind === "op") {
    if (c.underLimit && only.op === "+") return "from the right";
    if (c.underLimit && only.op === "-") return "from the left";
    return "superscript " + (SUPERSCRIPT_OPS[only.op] ?? opWord(only.op, undefined, c, false));
  }
  const minusOne = parts.length === 2 && parts[0]?.kind === "op" && parts[0].op === "-" && parts[1]?.kind === "number" && parts[1].value === "1";
  if (minusOne && base.kind !== "number") return "inverse";
  if (c.teacher) {
    if (only?.kind === "number" && /^[0-9]+$/.test(only.value) && ordinalWord(only.value) !== undefined) return "to the " + ordinalWord(only.value);
    if (only?.kind === "ident" && only.name === "T" && base.kind === "ident" && base.name !== base.name.toLowerCase()) return "transpose";
    if (only !== undefined && isSimple(only)) return "to the " + speak(only, c);
    if (only?.kind === "frac" && only.num.kind !== "frac") {
      const n = solid(only.num);
      const dn = solid(only.den);
      const said = n.length === 1 && dn.length === 1 && n[0]?.kind === "number" && dn[0]?.kind === "number" ? numberFraction(n[0].value, dn[0].value) : undefined;
      if (said !== undefined) return "to the power of " + said;
    }
    if (parts.length === 3 && parts[0]?.kind === "number" && parts[1]?.kind === "op" && parts[1].op === "/" && parts[2]?.kind === "number") {
      const said = numberFraction(parts[0].value, parts[2].value);
      if (said !== undefined) return "to the power of " + said;
    }
    const neg = parts.length === 2 && parts[0]?.kind === "op" && parts[0].op === "-" && parts[1] !== undefined && isSimple(parts[1]);
    if (neg) return "to the minus " + speak(parts[1] as MathNode, c);
    if (isShort(sup)) return "to the " + speak(sup, c);
  }
  if (only?.kind === "fenced" && only.left === "(" && only.right === ")") return join("derivative of order", speak(only.body, c) + (isSimple(only.body) ? "" : ", end order"));
  return isSimple(sup) ? "to the power of " + speak(sup, c) : "to the power of " + speak(sup, c) + ", end power";
}

const PRIMES = ["", "prime", "double prime", "triple prime"];

/** The bounds of an evaluation: "from a to b", or "at x equals one". */
function bounds(sub: MathNode | undefined, sup: MathNode | undefined, c: Ctx): string {
  if (sub && sup) return join("evaluated from", speak(sub, c), "to", speak(sup, c));
  if (sub) return join("evaluated at", speak(sub, c));
  return sup ? join("evaluated at", speak(sup, c)) : "evaluated";
}

function scripts(node: ScriptsNode, c: Ctx): string {
  const primes = node.primes ?? 0;
  const base = node.base;
  if (base.kind === "func" && base.name === "log" && node.sub && !node.sup && primes === 0) {
    return join("the log base", speak(node.sub, c) + (isSimple(node.sub) ? "" : ", end base"));
  }
  if (base.kind === "op" && base.role === "at") return ", " + bounds(node.sub, node.sup, c);
  if (base.kind === "fenced" && (node.sub || node.sup) && primes === 0) {
    const evaluated = (base.left === "." && base.right === "|") || (base.left === "[" && base.right === "]" && node.sub !== undefined && node.sup !== undefined);
    if (evaluated) return join(speak(base.body, c) + ",", bounds(node.sub, node.sup, c));
  }
  if (c.teacher && base.kind === "fenced" && base.left === "(" && base.right === ")" && node.sup && !node.sub && primes === 0 && !isShort(base.body)) {
    return join(speak(base.body, c) + ",", "all", power(node.sup, base, c));
  }
  if (base.kind === "accent" && (base.name.endsWith("brace") || base.name.endsWith("paren"))) {
    const label = base.name.startsWith("under") ? node.sub : node.sup;
    const where = base.name.startsWith("under") ? "under" : "over";
    return join(speak(base.body, c) + ",", "with a brace " + where + " it", label ? "labelled " + speak(label, c) + "," : "");
  }
  if ((base.kind === "func" && (base.limits || base.name === "max" || base.name === "min" || base.name === "sup" || base.name === "inf")) && node.sub && !node.sup && primes === 0) {
    return join(speak(base, c), "over", speak(node.sub, { ...c, bound: true }) + (isSimple(node.sub) ? "" : ","));
  }
  return join(
    speak(base, c),
    primes === 0 ? "" : PRIMES[primes] ?? numberWords(String(primes)) + " primes",
    node.sub ? (isSimple(node.sub) ? "sub " + speak(node.sub, c) : "sub " + speak(node.sub, c) + ", end sub") : "",
    node.sup ? power(node.sup, base, c) : "",
  );
}

/** d, \\mathrm{d} or \\partial, or one of them to a whole power: the top of a derivative. */
function differential(n: MathNode | undefined): { partial: boolean; order: number } | undefined {
  if (!n) return undefined;
  if (n.kind === "ident" && n.name === "d") return { partial: false, order: 1 };
  if (n.kind === "styled" && n.font === "mathrm" && n.body.kind === "ident" && n.body.name === "d") return { partial: false, order: 1 };
  if (n.kind === "symbol" && n.name === "partial") return { partial: true, order: 1 };
  if (n.kind === "scripts" && n.sup && !n.sub && !n.primes) {
    const base = differential(n.base);
    const p = solid(n.sup);
    const only = p.length === 1 ? p[0] : undefined;
    if (base && base.order === 1 && only?.kind === "number" && /^[1-9]$/.test(only.value)) return { partial: base.partial, order: Number(only.value) };
  }
  return undefined;
}

const ORDER_WORDS = ["", "", "second ", "third "];

/**
 * A fraction that is a derivative, in words: \\frac{dy}{dx} is "the derivative of y with respect to x", \\frac{d}{dx}
 * "the derivative with respect to x of", and \\partial with powers "the second partial derivative of". Undefined
 * when the fraction is not one.
 */
function derivative(num: MathNode, den: MathNode, c: Ctx): string | undefined {
  const top = solid(num);
  const d = differential(top[0]);
  if (!d) return undefined;
  const below = solid(den);
  if (below.length === 0 || below.length % 2 !== 0) return undefined;
  const vars: string[] = [];
  let total = 0;
  for (let k = 0; k < below.length; k += 2) {
    const dk = differential(below[k]);
    const v = below[k + 1];
    if (!dk || dk.order !== 1 || dk.partial !== d.partial || !v) return undefined;
    let name = v;
    let order = 1;
    if (v.kind === "scripts" && v.sup && !v.sub && !v.primes) {
      const p = solid(v.sup);
      if (p.length !== 1 || p[0]?.kind !== "number" || !/^[1-9]$/.test(p[0].value)) return undefined;
      order = Number(p[0].value);
      name = v.base;
    }
    if (!(name.kind === "ident" || name.kind === "symbol" || name.kind === "styled" || (name.kind === "scripts" && !name.sup))) return undefined;
    const word = speak(name, c);
    if (!vars.includes(word)) vars.push(word);
    total += order;
  }
  if (total !== d.order) return undefined;
  const ord = ORDER_WORDS[d.order] ?? (ordinalWord(String(d.order)) ?? numberWords(String(d.order)) + "th") + " ";
  const what = "the " + ord + (d.partial ? "partial " : "") + "derivative";
  const wrt = "with respect to " + vars.join(" and ");
  const rest = top.slice(1);
  if (rest.length === 0) return join(what, wrt, "of");
  const target = items(rest, c);
  return join(what, "of", target + (rest.length === 1 && isSimple(rest[0] as MathNode) ? "" : ","), wrt);
}

function root(body: MathNode, index: MathNode | undefined, c: Ctx): string {
  const value = index?.kind === "number" ? index.value : undefined;
  const name = index === undefined || value === "2" ? "the square root of"
    : value === "3" ? "the cube root of"
      : value !== undefined && ordinalWord(value) !== undefined ? "the " + ordinalWord(value) + " root of"
        : "the root with index " + speak(index, c) + " of";
  return join(name, speak(body, c) + (isSimple(body) ? "" : ", end root"));
}

function bigop(node: BigOpNode, c: Ctx): string {
  const name = BIGOP_WORDS[node.name] ?? node.name;
  const limit = node.name === "lim" || node.name === "limsup" || node.name === "liminf";
  const lower = node.lower ? speak(node.lower, { ...c, underLimit: limit, bound: true }) : "";
  const upper = node.upper ? speak(node.upper, c) : "";
  if (limit) return join(name, lower === "" ? "" : "as " + lower);
  if (lower !== "" && upper !== "") return join(name, "from", lower, "to", upper);
  if (lower !== "") return join(name, "over", lower);
  return upper !== "" ? join(name, "up to", upper) : name;
}

const NAMED_FENCES: Readonly<Record<string, string>> = {
  "|": "the absolute value of", "\\|": "the norm of", "\\lfloor": "the floor of", "\\lceil": "the ceiling of",
};
const NAMED_ENDS: Readonly<Record<string, string>> = {
  "|": "end absolute value", "\\|": "end norm", "\\lfloor": "end floor", "\\lceil": "end ceiling",
};

function fenced(node: FencedNode, c: Ctx): string {
  const inner = solid(node.body);
  const only = inner.length === 1 ? inner[0] : undefined;
  if (only?.kind === "matrix" && (only.env === "array" || only.env === "matrix")) return matrix(only, c, node);
  const named = NAMED_FENCES[node.left];
  const closed = node.right !== "" && node.right !== ".";
  if (named !== undefined && closed) {
    return join(named, speak(node.body, c) + (isSimple(node.body) ? "" : ", " + (NAMED_ENDS[node.left] ?? "end")));
  }
  if (node.left === "\\{" && node.right === "\\}") return setBraces(node.body, c);
  const first = inner[0];
  if (node.left === "(" && first?.kind === "op" && first.op === "\\mod") return join("modulo", items(inner.slice(1), c));
  return join(FENCE_WORDS[node.left] ?? "", speak(node.body, c), closed ? FENCE_WORDS[node.right] ?? "" : "");
}

/** \{ x \mid x > 0 \} is "the set of all x such that x is greater than zero"; \{1, 2\} "the set one, two". */
function setBraces(body: RowNode, c: Ctx): string {
  const inner = { ...c, inSet: true };
  const builder = body.items.some((n) => n.kind === "op" && ((n.op === "\\mid" && n.role === "set") || n.op === ":"));
  return join(builder ? "the set of all" : "the set", speak(body, inner) + ", end set");
}

/** A cell that is one relation joins its neighbours without a comma: "x plus y equals six". */
const loneRelation = (cell: RowNode): boolean => {
  const items = solid(cell);
  return items.length === 1 && items[0]?.kind === "op" && items[0].cls === "rel";
};

function rowWords(r: readonly RowNode[], c: Ctx): string {
  let out = "";
  r.forEach((cell, j) => {
    const words = speak(cell, c) || "blank";
    const glue = j === 0 ? "" : loneRelation(cell) || loneRelation(r[j - 1] as RowNode) ? " " : ", ";
    out += glue + words;
  });
  return out;
}

const count = (n: number): string => numberWords(String(n));

/** Where the vertical rules of an array stand: "after column two". */
function ruleWords(columns: string | undefined, hlines: readonly number[] | undefined, rows: number): string {
  const out: string[] = [];
  let col = 0;
  for (const ch of Array.from(columns ?? "")) {
    if (ch === "|") out.push(col === 0 ? "a vertical line before column one" : "a vertical line after column " + count(col));
    else if (ch === "l" || ch === "c" || ch === "r") col++;
  }
  for (const k of hlines ?? []) out.push(k === 0 ? "a horizontal line above row one" : k >= rows ? "a horizontal line below the last row" : "a horizontal line after row " + count(k));
  return out.length === 0 ? "" : "with " + out.join(" and ");
}

/** A grid in words. A fence around a plain matrix or array names it: brackets a matrix, bars a determinant. */
function matrix(node: MatrixNode, c: Ctx, fence: FencedNode | undefined): string {
  const rows = node.rows.map((r) => rowWords(r, c));
  const plain = node.env.endsWith("matrix") && node.env !== "Vmatrix" && !(node.columns ?? "").includes("|") && (node.hlines ?? []).length === 0;
  if (c.teacher && plain) {
    const cols = Math.max(0, ...node.rows.map((r) => r.length));
    const bar = node.env === "vmatrix" || (fence?.left === "|" && fence.right === "|");
    const head = (bar ? "the determinant of the " : "the ") + count(node.rows.length) + " by " + count(cols) + " matrix";
    // A big grid is named by its size alone; its entries are on the screen.
    if (node.rows.length > 3 || cols > 3) return head;
    // The pause after the last row ends the grid before whatever follows it.
    return head + " with rows " + rows.slice(0, -1).join("; ") + (rows.length > 1 ? "; and " : "") + (rows[rows.length - 1] ?? "") + ",";
  }
  if (node.env === "subarray") return rows.join(" and ");
  if (node.env === "cases" || node.env === "dcases" || (fence?.left === "\\{" && (fence.right === "." || fence.right === ""))) {
    return "cases: " + rows.map((r, i) => "case " + count(i + 1) + ", " + r).join("; ") + "; end cases";
  }
  if (node.env === "rcases") return "cases joined by a brace on the right: " + rows.map((r, i) => "case " + count(i + 1) + ", " + r).join("; ") + "; end cases";
  const size = count(node.rows.length) + " by " + count(Math.max(0, ...node.rows.map((r) => r.length)));
  const bar = node.env === "vmatrix" || (fence?.left === "|" && fence.right === "|");
  const ruled = (node.columns ?? "").includes("|");
  const what = node.env === "array" && fence === undefined ? "array" : ruled ? "augmented matrix" : "matrix";
  const head = (bar ? "the determinant of the " : node.env === "Vmatrix" ? "the norm of the " : "the ") + size + " " + what;
  const rules = ruleWords(node.columns, node.hlines, node.rows.length);
  return join(head, rules) + ": " + rows.map((r, i) => "row " + count(i + 1) + ": " + r).join("; ") + "; end " + what;
}

/** Lines of a derivation: each named, a tag said at its end. One line alone is said as it is. */
function lines(rows: readonly (readonly RowNode[])[], c: Ctx): string {
  const said = rows.map((r, i) => {
    const tag = r.flatMap((cell) => cell.items.filter((n) => n.kind === "tag"));
    const first = r.findIndex((cell) => cell.items.some((n) => n.kind !== "space" && n.kind !== "tag"));
    const body = r.map((cell, j) => items(cell.items.filter((n) => n.kind !== "tag"), { ...c, continues: j > first || (j === first && i > 0) })).filter((w) => w !== "").join(" ");
    return join(body, tag.map((t) => ", " + speak(t, c)).join(" "));
  });
  if (said.length === 1) return said[0] ?? "";
  return said.map((r, i) => "line " + count(i + 1) + ": " + r).join("; ");
}

function styled(font: string, body: MathNode, c: Ctx): string {
  const letter = body.kind === "ident" ? body.name : undefined;
  const letters = solid(body);
  if (font === "mathrm" && letters.length > 1 && letters.every((n) => n.kind === "ident")) return letters.map((n) => (n.kind === "ident" ? n.name : "")).join("");
  if (font === "mathbb" && letter !== undefined && SET_WORDS[letter] !== undefined) return SET_WORDS[letter] ?? "";
  const words = speak(body, c);
  const prefix = FONT_WORDS[font];
  return prefix ? prefix + " " + words : words;
}

function accent(node: AccentNode, c: Ctx): string {
  const words = speak(node.body, c);
  if (node.name === "phantom" || node.name === "hphantom" || node.name === "vphantom") return "";
  const w = ACCENT_WORDS[node.name] ?? { after: node.name };
  const simple = isSimple(node.body);
  if (w.before !== undefined) return join(w.before, words + (simple ? "" : ", end " + (w.end ?? w.before)));
  return simple ? join(words, w.after ?? "") : join(w.after ?? "", "over", words + ", end " + (w.end ?? w.after ?? ""));
}

function stack(node: StackNode, c: Ctx): string {
  const over = node.over ? speak(node.over, c) : "";
  const under = node.under ? speak(node.under, { ...c, bound: node.base.kind === "func" || node.base.kind === "bigop" }) : "";
  const arrow = STACK_WORDS[node.command];
  // The label under the arrow is said as "with ... under it", so a label that is itself a place word
  // ("below") is never doubled, as "below below" was.
  if (arrow !== undefined) return join(arrow, over === "" ? "" : "labelled " + over + (under === "" ? "" : ","), under === "" ? "" : "with " + under + " under it,");
  const base = speak(node.base, c);
  const plainOver = node.over ? solid(node.over) : [];
  const def = plainOver.length === 1 && plainOver[0]?.kind === "text" && /^def/.test(plainOver[0].text.trim());
  if (def && node.base.kind === "op" && node.base.op === "=") return "is defined as";
  if ((node.base.kind === "func" || node.base.kind === "bigop") && under !== "" && over === "") return join(base, "over", under + ",");
  return join(base + ",", over === "" ? "" : "with " + over + " above", under === "" ? "" : (over === "" ? "with " : "and ") + under + " below");
}
