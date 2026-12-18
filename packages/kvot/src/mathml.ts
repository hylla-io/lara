/** The tree as presentation MathML: browsers draw it natively, and it is the accessible fallback to a layout. */
import { styleText } from "./mathml-letters.ts";
import { BIG_OPS, DELIMS, MATRIX_DELIMS, OPS, SPACES, SYMBOLS, isGreek } from "./symbols.ts";
import type { BigOpNode, FencedNode, FontStyle, MathNode, MatrixNode, RowNode, ScriptsNode } from "./tree.ts";

export interface MathMLOptions {
  /** "block" for a formula on its own line; inline by default. */
  readonly display?: "block" | "inline";
}

const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

/** A <math> element as a string, with every text and attribute escaped. */
export function toMathML(tree: MathNode, options: MathMLOptions = {}): string {
  const display = options.display === "block" ? ' display="block"' : "";
  const inner = tree.kind === "row" ? rowItems(tree.items, {}) : el(tree, {});
  return '<math xmlns="' + MATHML_NS + '"' + display + ">" + inner + "</math>";
}

/** The font of an enclosing \\mathbf and kin. */
interface Ctx {
  readonly font?: FontStyle;
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

const tag = (name: string, body: string, attrs = ""): string => "<" + name + attrs + ">" + body + "</" + name + ">";

/** U+2061, function application: it tells a screen reader that sin x is sine of x, not sin times x. */
const APPLY = tag("mo", "&#x2061;");

const isOperand = (n: MathNode | undefined): boolean =>
  n !== undefined && n.kind !== "space" && !(n.kind === "op" && n.cls !== "postfix");

const isFunc = (n: MathNode): boolean => n.kind === "func" || (n.kind === "scripts" && n.base.kind === "func");

function rowItems(items: readonly MathNode[], c: Ctx): string {
  return items.map((n, i) => el(n, c) + (isFunc(n) && isOperand(items[i + 1]) ? APPLY : "")).join("");
}

/** Exactly one element, as script bases, fractions and roots need. */
function one(node: MathNode, c: Ctx): string {
  if (node.kind === "row" || node.kind === "group") {
    const items = node.kind === "row" ? node.items : node.body.items;
    return items.length === 1 && items[0] !== undefined ? one(items[0], c) : tag("mrow", rowItems(items, c));
  }
  return el(node, c);
}

function token(name: "mi" | "mn" | "mo" | "mtext", text: string, c: Ctx, attrs = ""): string {
  const font = c.font;
  if (font === "mathrm" && name === "mi") attrs += ' mathvariant="normal"';
  return tag(name, escapeXml(font && font !== "mathrm" ? styleText(text, font) : text), attrs);
}

const OPERATOR_SYMBOLS = new Set(["forall", "exists", "neg", "cdots", "ldots", "dots", "vdots", "ddots", "nabla", "partial"]);

function el(node: MathNode, c: Ctx): string {
  switch (node.kind) {
    case "row": return tag("mrow", rowItems(node.items, c));
    case "group": return tag("mrow", rowItems(node.body.items, c));
    case "number": return token("mn", node.value, c);
    case "ident": return token("mi", node.name, c);
    case "symbol": {
      const glyph = SYMBOLS[node.name] ?? node.name;
      if (OPERATOR_SYMBOLS.has(node.name)) return token("mo", glyph, c);
      const upright = isGreek(node.name) && /^[A-Z]/.test(node.name) ? ' mathvariant="normal"' : "";
      return token("mi", glyph, c, upright);
    }
    case "op": return token("mo", OPS[node.op]?.glyph ?? node.op, c);
    case "scripts": return scripts(node, c);
    case "frac": {
      const style = node.style === "dfrac" ? ' displaystyle="true"' : node.style === "tfrac" ? ' displaystyle="false"' : "";
      return tag("mfrac", one(node.num, c) + one(node.den, c), style);
    }
    case "sqrt": return node.index ? tag("mroot", one(node.body, c) + one(node.index, c)) : tag("msqrt", one(node.body, c));
    case "bigop": return bigop(node, c);
    case "func": return token("mi", node.name, {});
    case "fenced": return fenced(node, c);
    case "text": return token("mtext", node.text, {});
    case "matrix": return matrix(node, c);
    case "align": return table(node.rows, c, node.rows[0]?.map((_, j) => (j % 2 === 0 ? "right" : "left")) ?? [], ' displaystyle="true"');
    case "space": return '<mspace width="' + Number((SPACES[node.command] ?? 0).toFixed(3)) + 'em"/>';
    case "styled": return one(node.body, { font: node.font });
    case "error": return tag("merror", tag("mtext", escapeXml(node.source !== "" ? node.source : node.message)));
  }
}

function primes(n: number): string {
  return tag("mo", "′".repeat(n));
}

function scripts(node: ScriptsNode, c: Ctx): string {
  const base = one(node.base, c);
  const p = node.primes ?? 0;
  const sup = node.sup ? (p > 0 ? tag("mrow", primes(p) + one(node.sup, c)) : one(node.sup, c)) : p > 0 ? primes(p) : undefined;
  const sub = node.sub ? one(node.sub, c) : undefined;
  if (sub !== undefined && sup !== undefined) return tag("msubsup", base + sub + sup);
  if (sub !== undefined) return tag("msub", base + sub);
  return sup !== undefined ? tag("msup", base + sup) : base;
}

/** Limits go under and over a sum, beside an integral. */
function bigop(node: BigOpNode, c: Ctx): string {
  const info = BIG_OPS[node.name];
  const op = tag("mo", escapeXml(info?.glyph ?? node.name), info?.textual ? ' movablelimits="true"' : "");
  const lower = node.lower ? one(node.lower, c) : undefined;
  const upper = node.upper ? one(node.upper, c) : undefined;
  const beside = info?.integral === true;
  if (lower !== undefined && upper !== undefined) return tag(beside ? "msubsup" : "munderover", op + lower + upper);
  if (lower !== undefined) return tag(beside ? "msub" : "munder", op + lower);
  if (upper !== undefined) return tag(beside ? "msup" : "mover", op + upper);
  return op;
}

/** A fence's delimiter; an unsized one keeps its size, as in TeX. "" or "." draws nothing. */
function delim(d: string, form: "prefix" | "postfix", sized: boolean): string {
  const glyph = DELIMS[d];
  if (d === "" || d === "." || glyph === undefined || glyph === "") return "";
  return tag("mo", escapeXml(glyph), ' fence="true" form="' + form + '" stretchy="' + String(sized) + '"');
}

function fenced(node: FencedNode, c: Ctx): string {
  return tag("mrow", delim(node.left, "prefix", node.sized) + rowItems(node.body.items, c) + delim(node.right, "postfix", node.sized));
}

const ALIGN: Readonly<Record<string, string>> = { l: "left", c: "center", r: "right" };

function table(rows: readonly (readonly RowNode[])[], c: Ctx, align: readonly string[], attrs = ""): string {
  const columnalign = align.length > 0 ? ' columnalign="' + align.join(" ") + '"' : "";
  const body = rows.map((r) => tag("mtr", r.map((cell) => tag("mtd", rowItems(cell.items, c))).join(""))).join("");
  return tag("mtable", body, columnalign + attrs);
}

function matrix(node: MatrixNode, c: Ctx): string {
  const [left, right] = MATRIX_DELIMS[node.env];
  const align = node.env === "cases" ? ["left", "left"]
    : node.columns !== undefined ? [...node.columns].flatMap((ch) => (ALIGN[ch] ? [ALIGN[ch]] : [])) : [];
  return tag("mrow", delim(left, "prefix", true) + table(node.rows, c, align) + delim(right, "postfix", true));
}
