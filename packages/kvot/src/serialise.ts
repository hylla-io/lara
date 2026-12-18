/** The tree back to canonical LaTeX. Doubt marks and ids are not written. */
import { errorLatex } from "./error-form.ts";
import type { MathNode, RowNode } from "./tree.ts";

export interface SerialiseOptions {
  /** Write absolute values as \\lvert ... \\rvert, so a run of bars has one reading. Off by default. */
  readonly explicitBars?: boolean;
}

/** Counts the work serialise does, so a test can bound it without a clock. */
export interface StepMeter {
  steps: number;
}

/** Internal options: openBar marks a | fence whose bars must be written explicitly (see opensAfter); the meter counts work. */
interface O extends SerialiseOptions {
  readonly openBar?: boolean;
  readonly meter?: StepMeter;
}

const isLetter = (c: string | undefined): boolean => c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
const isNumeral = (c: string | undefined): boolean => c !== undefined && ((c >= "0" && c <= "9") || c === ".");

/**
 * Joins LaTeX pieces, adding a space only where TeX would read the pieces together. It keeps what the text ends in
 * (a command name, a numeral) as it goes, so each push looks only at the new piece, never at the text so far.
 */
class Out {
  private text = "";
  private pendingSpace = false;
  private endsInCommand = false;
  private endsInNumeral = false;
  private endsInBar = false;

  constructor(private readonly meter: StepMeter | undefined) {}

  push(piece: string): void {
    if (piece === "") return;
    const first = piece[0];
    // Two plain bars side by side would read as one \\|.
    const join = (this.endsInCommand && isLetter(first)) || (this.endsInNumeral && isNumeral(first)) || (this.endsInBar && first === "|");
    if (this.text !== "" && (this.pendingSpace || join)) this.text += " ";
    this.pendingSpace = false;
    this.text += piece;
    this.endsInNumeral = isNumeral(piece[piece.length - 1]);
    this.endsInBar = piece[piece.length - 1] === "|";
    this.endsInCommand = this.commandTail(piece);
  }

  /** The piece ends in a command name: a backslash and letters. Reads only the piece's trailing letters. */
  private commandTail(piece: string): boolean {
    let k = piece.length - 1;
    while (k >= 0 && isLetter(piece[k])) k--;
    if (this.meter) this.meter.steps += piece.length - k;
    return k >= 0 && k < piece.length - 1 && piece[k] === "\\";
  }

  space(): void {
    if (this.text !== "") this.pendingSpace = true;
  }

  toString(): string {
    return this.text;
  }
}

const isOperand = (n: MathNode | undefined): boolean =>
  n !== undefined && n.kind !== "space" && !(n.kind === "op" && n.cls !== "postfix");

const takesOperand = (n: MathNode): boolean =>
  n.kind === "func" || n.kind === "bigop" || (n.kind === "scripts" && (n.base.kind === "func" || n.base.kind === "bigop"));

/**
 * The item starts with an unsized | fence after an operand. A plain | there is read by counting the bars after it,
 * and that count is not kept by serialise (a bar in an error's source, a \\mid), so both its bars are written
 * \\lvert and \\rvert, which read the same anywhere.
 */
function opensAfter(item: MathNode, before: MathNode | undefined): boolean {
  const fence = item.kind === "scripts" ? item.base : item;
  if (fence.kind !== "fenced" || fence.sized || fence.left !== "|") return false;
  return isOperand(before);
}

/** afterCell: the row follows an alignment &, so a leading relation is spaced as binary. */
function rowText(items: readonly MathNode[], o: O, afterCell = false): string {
  const out = new Out(o.meter);
  items.forEach((item, i) => {
    const binary = i === 0 ? afterCell : isOperand(items[i - 1]);
    if (item.kind === "op" && (item.cls === "bin" || item.cls === "rel") && binary) {
      out.space();
      out.push(item.op);
      out.space();
    } else if (item.kind === "op" && item.cls === "punct") {
      out.push(item.op);
      out.space();
    } else if (opensAfter(item, items[i - 1])) {
      out.push(write(item, { ...o, openBar: true }));
    } else {
      out.push(write(item, o));
      if (takesOperand(item)) out.space();
    }
  });
  return out.toString();
}

/** An argument's inside: a row gives its items, any other node itself. */
function arg(node: MathNode, o: O): string {
  return "{" + (node.kind === "row" ? rowText(node.items, o) : write(node, o)) + (endsMissing(node, "missing }") ? "" : "}");
}

/** The node is, or its row ends in, the error for a closer that was never written; then the closer is not written either. */
function endsMissing(node: MathNode, message: string): boolean {
  const last = node.kind === "row" ? node.items.at(-1) : node;
  return last?.kind === "error" && last.message === message && last.source === "";
}

function joinPieces(pieces: readonly string[], o: O): string {
  const out = new Out(o.meter);
  for (const p of pieces) out.push(p);
  return out.toString();
}

/** Rows joined by \\\\, with \\hline written before each row index listed in hlines (rows.length: after the last). */
function cells(rows: readonly (readonly RowNode[])[], o: O, hlines: readonly number[] = []): string {
  const rule = (i: number): string => (hlines.includes(i) ? "\\hline " : "");
  const body = rows.map((r, i) => rule(i) + r.map((c, j) => rowText(c.items, o, j > 0)).join(" & ").trim()).join(" \\\\ ");
  return body + (hlines.includes(rows.length) ? " \\\\ \\hline" : "");
}

/** An optional argument's inside, as a root index or an arrow's lower label. */
function inner(node: MathNode, o: O): string {
  return node.kind === "row" ? rowText(node.items, o) : write(node, o);
}

function colorSpec(color: string): string {
  return color.startsWith("#") ? "[HTML]{" + color.slice(1).toUpperCase() + "}" : "{" + color + "}";
}

/**
 * Canonical LaTeX for a tree or any node in it. An error node is written as \\kvoterror{message}{source}, so that
 * parsing the text gives back the same error node; a well-formed tree never contains one.
 */
export function serialise(node: MathNode, options: SerialiseOptions = {}): string {
  return write(node, options);
}

/** serialise with a meter that counts its work; for tests that bound the work by a count, not a clock. */
export function serialiseMetered(node: MathNode, meter: StepMeter, options: SerialiseOptions = {}): string {
  return write(node, { ...options, meter });
}

/**
 * Unsized delimiters. A side written \\lvert, \\rvert, \\lVert or \\rVert stays so. A plain bar is written plain
 * where its place alone reads it the same way, and explicitly where it would not: an opening bar with no close, one
 * after an operand, a closing bar after a non-operand, or a | closing a \\|. explicitBars writes every absolute
 * value with \\lvert and \\rvert.
 */
function barText(node: Extract<MathNode, { kind: "fenced" }>, o: O): string {
  const openBar = o.openBar === true;
  if (openBar) o = { ...o, openBar: false };
  const body = rowText(node.body.items, o);
  const allExplicit = o.explicitBars === true && node.left === "|" && node.right === "|";
  const leftWritten = node.explicit === "left" || node.explicit === "both";
  const rightWritten = node.explicit === "right" || node.explicit === "both";
  const left = leftWritten || ((allExplicit || node.right === "" || openBar) && node.left === "|") ? OPEN_FORM[node.left] ?? node.left : node.left;
  const rightFirm = allExplicit || rightWritten || openBar;
  // A plain | after an opening \\| would join a bar that follows it into one \\| close.
  const loose = rightFirm || !isOperand(node.body.items.at(-1)) || (node.left === "\\|" && node.right === "|");
  const right = loose ? CLOSE_FORM[node.right] ?? node.right : node.right;
  return joinPieces([left, body, right], o);
}

/** The bar commands that open or close whatever their place. */
const OPEN_FORM: Readonly<Record<string, string>> = { "|": "\\lvert", "\\|": "\\lVert" };
const CLOSE_FORM: Readonly<Record<string, string>> = { "|": "\\rvert", "\\|": "\\rVert" };

function write(node: MathNode, o: O): string {
  if (o.meter) o.meter.steps++;
  switch (node.kind) {
    case "row": return rowText(node.items, o);
    case "number": return node.value;
    case "ident": return node.name;
    case "symbol": return "\\" + node.name;
    case "op": return node.role === "at" ? "|" : node.op;
    case "group": return "{" + rowText(node.body.items, o) + (endsMissing(node.body, "missing }") ? "" : "}");
    case "scripts": {
      const base = node.base.kind === "row" ? "{" + rowText(node.base.items, o) + "}" : write(node.base, o);
      if (o.openBar === true) o = { ...o, openBar: false };
      return base + "'".repeat(node.primes ?? 0) + (node.sub ? "_" + arg(node.sub, o) : "") + (node.sup ? "^" + arg(node.sup, o) : "");
    }
    case "frac": return "\\" + node.style + arg(node.num, o) + arg(node.den, o);
    case "sqrt": {
      const index = node.index;
      const close = index && endsMissing(index, "missing ] after the root index") ? "" : "]";
      return "\\sqrt" + (index ? "[" + (index.kind === "row" ? rowText(index.items, o) : write(index, o)) + close : "") + arg(node.body, o);
    }
    case "bigop": return "\\" + node.name + (node.lower ? "_" + arg(node.lower, o) : "") + (node.upper ? "^" + arg(node.upper, o) : "");
    case "func": return node.custom ? "\\operatorname" + (node.limits ? "*" : "") + "{" + node.name + "}" : "\\" + node.name;
    case "fenced":
      return node.sized
        ? joinPieces(["\\left" + node.left, rowText(node.body.items, o), node.right === "" ? "" : "\\right" + node.right], o)
        : barText(node, o);
    case "text": return "\\" + (node.command ?? "text") + "{" + node.text + "}";
    case "matrix": case "align": {
      const spec = node.columns !== undefined ? "{" + node.columns + "}" : "";
      if (node.kind === "matrix" && node.env === "subarray" && node.columns === "c" && !node.hlines) {
        return "\\substack{" + cells(node.rows, o) + "}";
      }
      const hlines = node.kind === "matrix" ? node.hlines ?? [] : [];
      return "\\begin{" + node.env + "}" + spec + " " + cells(node.rows, o, hlines) + " \\end{" + node.env + "}";
    }
    case "space": return /^\\[mh]?(kern|skip)/.test(node.command) ? node.command + " " : node.command;
    case "accent": return "\\" + node.name + arg(node.body, o);
    case "stack": {
      if (node.command.startsWith("x")) {
        const close = node.under && endsMissing(node.under, "missing ] after the arrow's lower label") ? "" : "]";
        return "\\" + node.command + (node.under ? "[" + inner(node.under, o) + close : "") + arg(node.over ?? { kind: "row", items: [] }, o);
      }
      const first = node.command === "underset" ? node.under : node.over;
      return "\\" + node.command + arg(first ?? { kind: "row", items: [] }, o) + arg(node.base, o);
    }
    case "binom": return "\\" + node.style + arg(node.top, o) + arg(node.bottom, o);
    case "color":
      return node.command === "textcolor"
        ? "\\textcolor" + colorSpec(node.color) + arg(node.body, o)
        : "{\\color" + colorSpec(node.color) + " " + rowText(node.body.items, o) + "}";
    case "tag": return "\\tag" + (node.starred ? "*" : "") + "{" + node.text + "}";
    case "styled": return "\\" + node.font + arg(node.body, o);
    case "error": return errorLatex(node.message, node.source);
  }
}
