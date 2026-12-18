/** The tree back to canonical LaTeX. Doubt marks and ids are not written. */
import { errorLatex } from "./error-form.ts";
import type { MathNode, RowNode } from "./tree.ts";

export interface SerialiseOptions {
  /** Write absolute values as \\lvert ... \\rvert, so a run of bars has one reading. Off by default. */
  readonly explicitBars?: boolean;
}

/** Internal: a plain | here would read as \\mid: it follows an error node, or an operand with no plain | to close it. */
interface O extends SerialiseOptions {
  readonly openBar?: boolean;
}



/** Joins LaTeX pieces, adding a space only where TeX would read the pieces together. */
class Out {
  private text = "";
  private pendingSpace = false;

  push(piece: string): void {
    if (this.pendingSpace && this.text === "") this.pendingSpace = false;
    if (piece === "") return;
    if (this.text !== "" && (this.pendingSpace || needsSeparator(this.text, piece))) this.text += " ";
    this.pendingSpace = false;
    this.text += piece;
  }

  space(): void {
    if (this.text !== "") this.pendingSpace = true;
  }

  toString(): string {
    return this.text;
  }
}

function needsSeparator(before: string, next: string): boolean {
  if (/\\[A-Za-z]+$/.test(before) && /^[A-Za-z]/.test(next)) return true;
  return /[0-9.]$/.test(before) && /^[0-9.]/.test(next);
}

const isOperand = (n: MathNode | undefined): boolean =>
  n !== undefined && n.kind !== "space" && !(n.kind === "op" && n.cls !== "postfix");

const takesOperand = (n: MathNode): boolean =>
  n.kind === "func" || n.kind === "bigop" || (n.kind === "scripts" && (n.base.kind === "func" || n.base.kind === "bigop"));

/** afterCell: the row follows an alignment &, so a leading relation is spaced as binary. */
function rowText(items: readonly MathNode[], o: O, afterCell = false): string {
  const out = new Out();
  items.forEach((item, i) => {
    const binary = i === 0 ? afterCell : isOperand(items[i - 1]);
    if (item.kind === "op" && (item.cls === "bin" || item.cls === "rel") && binary) {
      out.space();
      out.push(item.op);
      out.space();
    } else if (item.kind === "op" && item.cls === "punct") {
      out.push(item.op);
      out.space();
    } else if (item.kind === "fenced" && !item.sized && item.left === "|" && (items[i - 1]?.kind === "error" || (item.right !== "|" && isOperand(items[i - 1])))) {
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

function joinPieces(pieces: readonly string[]): string {
  const out = new Out();
  for (const p of pieces) out.push(p);
  return out.toString();
}

function cells(rows: readonly (readonly RowNode[])[], o: O): string {
  return rows.map((r) => r.map((c, j) => rowText(c.items, o, j > 0)).join(" & ").trim()).join(" \\\\ ");
}

/**
 * Canonical LaTeX for a tree or any node in it. An error node is written as \\kvoterror{message}{source}, so that
 * parsing the text gives back the same error node; a well-formed tree never contains one.
 */
export function serialise(node: MathNode, options: SerialiseOptions = {}): string {
  return write(node, options);
}

/**
 * Unsized delimiters. Bars are plain by default; \\lvert for an opening bar with no close (an error tree), and
 * \\rvert or \\rVert for a closing bar that a plain one after a non-operand would open again, so the text reads
 * back the same way. explicitBars writes every absolute value with \\lvert and \\rvert.
 */
function barText(node: Extract<MathNode, { kind: "fenced" }>, o: O): string {
  const body = rowText(node.body.items, o);
  const explicit = o.explicitBars === true && node.left === "|" && node.right === "|";
  const left = node.left === "|" && (explicit || node.right === "" || o.openBar === true) ? "\\lvert" : node.left;
  if (o.openBar === true) o = { ...o, openBar: false };
  const loose = explicit || !isOperand(node.body.items.at(-1));
  const right = node.right === "|" && loose ? "\\rvert" : node.right === "\\|" && loose && node.left !== "|" ? "\\rVert" : node.right;
  return joinPieces([left, body, right]);
}

function write(node: MathNode, o: O): string {
  switch (node.kind) {
    case "row": return rowText(node.items, o);
    case "number": return node.value;
    case "ident": return node.name;
    case "symbol": return "\\" + node.name;
    case "op": return node.op;
    case "group": return "{" + rowText(node.body.items, o) + (endsMissing(node.body, "missing }") ? "" : "}");
    case "scripts": {
      const base = node.base.kind === "row" ? "{" + rowText(node.base.items, o) + "}" : write(node.base, o);
      return base + "'".repeat(node.primes ?? 0) + (node.sub ? "_" + arg(node.sub, o) : "") + (node.sup ? "^" + arg(node.sup, o) : "");
    }
    case "frac": return "\\" + node.style + arg(node.num, o) + arg(node.den, o);
    case "sqrt": {
      const index = node.index;
      const close = index && endsMissing(index, "missing ] after the root index") ? "" : "]";
      return "\\sqrt" + (index ? "[" + (index.kind === "row" ? rowText(index.items, o) : write(index, o)) + close : "") + arg(node.body, o);
    }
    case "bigop": return "\\" + node.name + (node.lower ? "_" + arg(node.lower, o) : "") + (node.upper ? "^" + arg(node.upper, o) : "");
    case "func": return node.custom ? "\\operatorname{" + node.name + "}" : "\\" + node.name;
    case "fenced":
      return node.sized
        ? joinPieces(["\\left" + node.left, rowText(node.body.items, o), node.right === "" ? "" : "\\right" + node.right])
        : barText(node, o);
    case "text": return "\\text{" + node.text + "}";
    case "matrix": case "align": {
      const spec = node.kind === "matrix" && node.columns !== undefined ? "{" + node.columns + "}" : "";
      return "\\begin{" + node.env + "}" + spec + " " + cells(node.rows, o) + " \\end{" + node.env + "}";
    }
    case "space": return node.command;
    case "styled": return "\\" + node.font + arg(node.body, o);
    case "error": return errorLatex(node.message, node.source);
  }
}
