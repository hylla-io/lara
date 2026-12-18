/** The tree as plain spoken words, for screen readers: "x squared plus two x plus one". */
import {
  BAR_WORDS, BIGOP_WORDS, FENCE_WORDS, FUNC_WORDS, OP_WORDS, PREFIX_WORDS, SET_WORDS, numberWords, ordinalWord,
  symbolWords,
} from "./speech-words.ts";
import type { BigOpNode, FencedNode, MathNode, MatrixNode, RowNode, ScriptsNode } from "./tree.ts";

/** Only English is spoken for now; a new locale is a new word table. */
export type SpeechLocale = "en";

export interface SpeechOptions {
  readonly locale: SpeechLocale;
}

/** Plain words for a tree, such as "the integral from zero to one of x squared d x". */
export function toSpeech(tree: MathNode, options: SpeechOptions = { locale: "en" }): string {
  void options.locale;
  return tidy(speak(tree, {}));
}

/** Where a node sits: inside a set's braces a colon reads "such that", under a limit an arrow "approaches". */
interface Ctx {
  readonly inSet?: boolean;
  readonly underLimit?: boolean;
}

/** Spaces collapsed, and no space before a comma, semicolon or colon. */
function tidy(text: string): string {
  return text.replace(/\s+/g, " ").replace(/ ([,;:])/g, "$1").trim();
}

const join = (...parts: string[]): string => parts.filter((p) => p !== "").join(" ");

const isOperand = (n: MathNode | undefined): boolean =>
  n !== undefined && n.kind !== "space" && !(n.kind === "op" && n.cls !== "postfix");

/** One plain item: a short reading needs no end marker. */
function isSimple(node: MathNode): boolean {
  if (node.kind === "row" || node.kind === "group") {
    const items = (node.kind === "row" ? node.items : node.body.items).filter((n) => n.kind !== "space");
    return items.length === 1 && items[0] !== undefined && isSimple(items[0]);
  }
  return node.kind === "number" || node.kind === "ident" || node.kind === "symbol" || node.kind === "text";
}

/** A relation ends a big operator's body; a separating bar does not. */
const isRelation = (n: MathNode | undefined): boolean => n?.kind === "op" && n.cls === "rel" && n.op !== "\\mid";

const isFunc = (n: MathNode): boolean => n.kind === "func" || (n.kind === "scripts" && n.base.kind === "func");

function speak(node: MathNode, c: Ctx): string {
  switch (node.kind) {
    case "row": return items(node.items, c);
    case "group": return items(node.body.items, c);
    case "number": return numberWords(node.value);
    case "ident": return node.name === node.name.toLowerCase() ? node.name : "capital " + node.name;
    case "symbol": return symbolWords(node.name);
    case "op": return opWord(node.op, node.role, c, false);
    case "scripts": return scripts(node, c);
    case "frac": return isSimple(node.num) && isSimple(node.den)
      ? join("the fraction", speak(node.num, c), "over", speak(node.den, c))
      : join("the fraction with numerator", speak(node.num, c), "and denominator", speak(node.den, c) + ", end fraction");
    case "sqrt": return root(node.body, node.index, c);
    case "bigop": return bigop(node, c);
    case "func": return node.custom ? node.name : FUNC_WORDS[node.name] ?? node.name;
    case "fenced": return fenced(node, c);
    case "text": return node.text.trim();
    case "matrix": return matrix(node, c);
    case "align": return node.rows.map((r, i) => "line " + numberWords(String(i + 1)) + ": " + r.map((cell) => speak(cell, c)).join(" ")).join("; ");
    case "space": return "";
    case "styled": return styled(node.font, node.body, c);
    case "error": return "error, " + node.message;
  }
}

function opWord(op: string, role: string | undefined, c: Ctx, prefix: boolean): string {
  if (op === "\\mid") return BAR_WORDS[role ?? "divides"] ?? "divides";
  if (op === ":" && c.inSet) return "such that";
  if (op === "\\in" && c.inSet) return "in";
  if (op === "\\to" && c.underLimit) return "approaches";
  if (prefix) return PREFIX_WORDS[op] ?? OP_WORDS[op] ?? op;
  return OP_WORDS[op] ?? op;
}

/** A row in reading order. A big operator takes the rest of the row, up to a relation, as its body. */
function items(list: readonly MathNode[], c: Ctx): string {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item === undefined) continue;
    const before = list[i - 1];
    if (item.kind === "op") {
      out.push(opWord(item.op, item.role, c, item.cls === "bin" && !isOperand(before)));
    } else if (item.kind === "bigop" || (item.kind === "scripts" && item.base.kind === "bigop")) {
      let end = i + 1;
      while (end < list.length && !isRelation(list[end])) end++;
      const body = items(list.slice(i + 1, end), c);
      out.push(join(speak(item, c), body === "" ? "" : "of", body));
      i = end - 1;
    } else if (isFunc(item) && isOperand(list[i + 1])) {
      const next = list[i + 1];
      const arg = next?.kind === "fenced" && next.left === "(" && isSimple(next.body) ? speak(next.body, c) : speak(next as MathNode, c);
      out.push(join(speak(item, c), "of", arg));
      i++;
    } else {
      out.push(speak(item, c));
    }
  }
  return out.filter((p) => p !== "").join(" ");
}

function power(sup: MathNode, c: Ctx): string {
  const only = sup.kind === "row" && sup.items.length === 1 ? sup.items[0] : sup;
  if (only?.kind === "number" && only.value === "2") return "squared";
  if (only?.kind === "number" && only.value === "3") return "cubed";
  return isSimple(sup) ? "to the power of " + speak(sup, c) : "to the power of " + speak(sup, c) + ", end power";
}

const PRIMES = ["", "prime", "double prime", "triple prime"];

function scripts(node: ScriptsNode, c: Ctx): string {
  const primes = node.primes ?? 0;
  if (node.base.kind === "func" && node.base.name === "log" && node.sub && !node.sup && primes === 0) {
    return join("the log base", speak(node.sub, c) + (isSimple(node.sub) ? "" : ", end base"));
  }
  return join(
    speak(node.base, c),
    primes === 0 ? "" : PRIMES[primes] ?? numberWords(String(primes)) + " primes",
    node.sub ? (isSimple(node.sub) ? "sub " + speak(node.sub, c) : "sub " + speak(node.sub, c) + ", end sub") : "",
    node.sup ? power(node.sup, c) : "",
  );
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
  const lower = node.lower ? speak(node.lower, { ...c, underLimit: limit }) : "";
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
  const named = NAMED_FENCES[node.left];
  const closed = node.right !== "" && node.right !== ".";
  if (named !== undefined && closed) {
    return join(named, speak(node.body, c) + (isSimple(node.body) ? "" : ", " + (NAMED_ENDS[node.left] ?? "end")));
  }
  if (node.left === "\\{" && node.right === "\\}") return setBraces(node.body, c);
  return join(FENCE_WORDS[node.left] ?? "", speak(node.body, c), closed ? FENCE_WORDS[node.right] ?? "" : "");
}

/** \\{ x \\mid x > 0 \\} is "the set of all x such that x is greater than zero"; \\{1, 2\\} "the set one, two". */
function setBraces(body: RowNode, c: Ctx): string {
  const inner = { ...c, inSet: true };
  const builder = body.items.some((n) => n.kind === "op" && ((n.op === "\\mid" && n.role === "set") || n.op === ":"));
  return join(builder ? "the set of all" : "the set", speak(body, inner) + ", end set");
}

function matrix(node: MatrixNode, c: Ctx): string {
  const rows = node.rows.map((r) => r.map((cell) => speak(cell, c)).join(", "));
  if (node.env === "cases") return "cases: " + rows.map((r, i) => "case " + numberWords(String(i + 1)) + ", " + r).join("; ") + "; end cases";
  const size = numberWords(String(node.rows.length)) + " by " + numberWords(String(Math.max(0, ...node.rows.map((r) => r.length))));
  const head = (node.env === "vmatrix" ? "the determinant of the " : "the ") + size + " matrix";
  return head + ": " + rows.map((r, i) => "row " + numberWords(String(i + 1)) + ": " + r).join("; ") + "; end matrix";
}

function styled(font: string, body: MathNode, c: Ctx): string {
  const letter = body.kind === "ident" ? body.name : undefined;
  if (font === "mathbb" && letter !== undefined && SET_WORDS[letter] !== undefined) return SET_WORDS[letter] ?? "";
  const words = speak(body, c);
  if (font === "mathbb") return "double-struck " + words;
  if (font === "mathbf") return "bold " + words;
  if (font === "mathcal") return "script " + words;
  return words;
}
