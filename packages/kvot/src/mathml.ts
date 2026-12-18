/** The tree as presentation MathML: browsers draw it natively, and it is the accessible fallback to a layout. */
import { styleText } from "./mathml-letters.ts";
import { cssColor } from "./color.ts";
import { ACCENTS, BIG_OPS, LIMIT_FUNCS, MATRIX_DELIMS, SYMBOLS, delimGlyph, funcText, isGreek, opInfo, spaceWidth } from "./symbols.ts";
import type { AccentNode, BigOpNode, FencedNode, FontStyle, MathNode, MatrixNode, RowNode, ScriptsNode, StackNode } from "./tree.ts";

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
    case "op": return token("mo", node.role === "at" ? "|" : opInfo(node.op)?.glyph ?? node.op, c, node.role === "at" ? ' stretchy="true"' : "");
    case "scripts": return scripts(node, c);
    case "frac": {
      const style = node.style === "dfrac" ? ' displaystyle="true"' : node.style === "tfrac" ? ' displaystyle="false"' : "";
      return tag("mfrac", one(node.num, c) + one(node.den, c), style);
    }
    case "sqrt": return node.index ? tag("mroot", one(node.body, c) + one(node.index, c)) : tag("msqrt", one(node.body, c));
    case "bigop": return bigop(node, c);
    case "func": return token("mi", funcText(node.name), {});
    case "fenced": return fenced(node, c);
    case "text": return token("mtext", node.text, {}, TEXT_VARIANT[node.command ?? ""] ?? "");
    case "matrix": return matrix(node, c);
    case "align": return align(node.env, node.rows, c);
    case "space": return '<mspace width="' + Number(spaceWidth(node.command).toFixed(3)) + 'em"/>';
    case "styled": return one(node.body, { font: node.font });
    case "binom": {
      const style = node.style === "dbinom" ? ' displaystyle="true"' : node.style === "tbinom" ? ' displaystyle="false"' : "";
      return tag("mrow", delim("(", "prefix", true) + tag("mfrac", one(node.top, c) + one(node.bottom, c), ' linethickness="0"' + style) + delim(")", "postfix", true));
    }
    case "accent": return accent(node, c);
    case "stack": return stack(node, c);
    case "color": {
      const color = cssColor(node.color);
      return tag(color !== undefined ? "mstyle" : "mrow", rowItems(node.body.items, c), color !== undefined ? ' mathcolor="' + color + '"' : "");
    }
    case "tag": return token("mtext", node.starred ? node.text : "(" + node.text + ")", {});
    case "error": return tag("merror", tag("mtext", escapeXml(node.source !== "" ? node.source : node.message)));
  }
}

/** Text written with \\textbf and kin keeps its look. */
const TEXT_VARIANT: Readonly<Record<string, string>> = {
  textbf: ' mathvariant="bold"', textit: ' mathvariant="italic"', emph: ' mathvariant="italic"',
  textsf: ' mathvariant="sans-serif"', texttt: ' mathvariant="monospace"',
};

function accent(node: AccentNode, c: Ctx): string {
  const body = one(node.body, c);
  const info = ACCENTS[node.name];
  if (!info || info.place === "none") return tag("mphantom", body);
  if (info.place === "box") return tag("menclose", body, ' notation="box"');
  if (info.place === "strike") {
    const notation = node.name === "bcancel" ? "downdiagonalstrike" : node.name === "xcancel" ? "updiagonalstrike downdiagonalstrike" : "updiagonalstrike";
    return tag("menclose", body, ' notation="' + notation + '"');
  }
  const mark = tag("mo", escapeXml(info.glyph), ' stretchy="' + String(info.stretch) + '"');
  return info.place === "over" ? tag("mover", body + mark, ' accent="true"') : tag("munder", body + mark, ' accentunder="true"');
}

function stack(node: StackNode, c: Ctx): string {
  const base = node.base.kind === "op" && node.command.startsWith("x")
    ? tag("mo", escapeXml(opInfo(node.base.op)?.glyph ?? "→"), ' stretchy="true"')
    : one(node.base, c);
  const over = node.over ? one(node.over, c) : undefined;
  const under = node.under ? one(node.under, c) : undefined;
  if (over !== undefined && under !== undefined) return tag("munderover", base + under + over);
  if (under !== undefined) return tag("munder", base + under);
  return over !== undefined ? tag("mover", base + over) : base;
}

/** Aligned lines: right, left column pairs; gather and equation centred; multline as one centred column. */
function align(env: string, rows: readonly (readonly RowNode[])[], c: Ctx): string {
  const centred = /^(gather|equation|multline)/.test(env);
  const width = Math.max(0, ...rows.map((r) => r.length));
  const aligns = centred ? [] : Array.from({ length: width }, (_, j) => (j % 2 === 0 ? "right" : "left"));
  return table(rows, c, aligns, ' displaystyle="true"');
}

function primes(n: number): string {
  return tag("mo", "′".repeat(n));
}

function scripts(node: ScriptsNode, c: Ctx): string {
  const base = one(node.base, c);
  const b = node.base;
  const brace = b.kind === "accent" && /^(over|under)(brace|paren)$/.test(b.name);
  const limits = b.kind === "func" && (b.limits === true || (!b.custom && LIMIT_FUNCS.has(b.name)));
  if ((brace || limits) && !node.primes) {
    const under = node.sub ? one(node.sub, c) : undefined;
    const over = node.sup ? one(node.sup, c) : undefined;
    if (under !== undefined && over !== undefined) return tag("munderover", base + under + over);
    if (under !== undefined) return tag("munder", base + under);
    if (over !== undefined) return tag("mover", base + over);
  }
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
  const glyph = delimGlyph(d);
  if (d === "" || d === "." || glyph === undefined || glyph === "") return "";
  return tag("mo", escapeXml(glyph), ' fence="true" form="' + form + '" stretchy="' + String(sized) + '"');
}

function fenced(node: FencedNode, c: Ctx): string {
  return tag("mrow", delim(node.left, "prefix", node.sized) + rowItems(node.body.items, c) + delim(node.right, "postfix", node.sized));
}

const ALIGN: Readonly<Record<string, string>> = { l: "left", c: "center", r: "right" };

/** A table; a \\tag in a line becomes the line's label, so the line is an mlabeledtr. */
function table(rows: readonly (readonly RowNode[])[], c: Ctx, align: readonly string[], attrs = ""): string {
  const columnalign = align.length > 0 ? ' columnalign="' + align.join(" ") + '"' : "";
  const body = rows.map((r) => {
    const label = r.flatMap((cell) => cell.items.filter((n) => n.kind === "tag"));
    const cells = r.map((cell) => tag("mtd", rowItems(cell.items.filter((n) => n.kind !== "tag"), c))).join("");
    return label.length > 0 ? tag("mlabeledtr", tag("mtd", label.map((t) => el(t, c)).join("")) + cells) : tag("mtr", cells);
  }).join("");
  return tag("mtable", body, columnalign + attrs);
}

/** Rules between columns from an array spec, and between rows from \\hline, as MathML line attributes. */
function lines(node: MatrixNode): string {
  let out = "";
  if (node.columns !== undefined && node.columns.includes("|")) {
    const gaps: string[] = [];
    let seen = 0;
    for (const ch of node.columns) {
      if (ch === "l" || ch === "c" || ch === "r") {
        if (seen > 0) gaps.push("none");
        seen++;
      } else if (ch === "|" && seen > 0 && gaps.length === seen - 1) gaps.push("solid");
    }
    const inner = gaps.slice(0, Math.max(0, seen - 1));
    if (inner.includes("solid")) out += ' columnlines="' + inner.join(" ") + '"';
    const edge = node.columns.trim();
    if (edge.startsWith("|") || edge.endsWith("|")) out += ' frame="solid"';
  }
  const inside = (node.hlines ?? []).filter((k) => k > 0 && k < node.rows.length);
  if (inside.length > 0) {
    out += ' rowlines="' + Array.from({ length: Math.max(0, node.rows.length - 1) }, (_, i) => (inside.includes(i + 1) ? "solid" : "none")).join(" ") + '"';
  }
  if ((node.hlines ?? []).some((k) => k <= 0 || k >= node.rows.length) && !out.includes("frame")) out += ' frame="solid"';
  return out;
}

function matrix(node: MatrixNode, c: Ctx): string {
  const [left, right] = MATRIX_DELIMS[node.env];
  const cases = node.env === "cases" || node.env === "dcases" || node.env === "rcases";
  const align = cases ? ["left", "left"]
    : node.columns !== undefined ? [...node.columns].flatMap((ch) => (ALIGN[ch] ? [ALIGN[ch]] : [])) : [];
  const style = node.env === "smallmatrix" || node.env === "subarray" ? ' displaystyle="false" scriptlevel="1"' : node.env === "dcases" ? ' displaystyle="true"' : "";
  return tag("mrow", delim(left, "prefix", true) + table(node.rows, c, align, lines(node) + style) + delim(right, "postfix", true));
}
