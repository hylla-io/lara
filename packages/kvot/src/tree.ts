/** The one typed tree every kvot function reads and writes. Plain data: safe to clone and send. */

/** A handwriting reader's uncertainty about one node. */
export interface DoubtMark {
  /** 0 means sure, 1 means a guess. */
  readonly doubt: number;
  /** Other readings, each as LaTeX. */
  readonly alternatives?: readonly string[];
}

interface Base {
  /** Stable within one parse; layout reports it on every placed item. */
  readonly id?: string;
  readonly mark?: DoubtMark;
}

export type OpClass = "bin" | "rel" | "punct" | "postfix";
export type FracStyle = "frac" | "tfrac" | "dfrac";
export type MatrixEnv = "matrix" | "pmatrix" | "bmatrix" | "Bmatrix" | "vmatrix" | "Vmatrix" | "cases" | "array";
/** What a separating bar (\\mid, or | after an operand) means: set builder, conditional, or divides. */
export type BarRole = "set" | "given" | "divides";
export type AlignEnv = "align" | "align*" | "aligned";
export type FontStyle = "mathrm" | "mathbf" | "mathit" | "mathbb" | "mathcal" | "mathsf";

export interface RowNode extends Base { readonly kind: "row"; readonly items: readonly MathNode[] }
export interface NumberNode extends Base { readonly kind: "number"; readonly value: string }
/** One Latin letter. */
export interface IdentNode extends Base { readonly kind: "ident"; readonly name: string }
/** An ordinary symbol written as a command: Greek letters, \infty, \partial. name has no backslash. */
export interface SymbolNode extends Base { readonly kind: "symbol"; readonly name: string }
/** An operator; op is its canonical LaTeX, such as "+" or "\\le". role is set on \\mid only, read from its place. */
export interface OpNode extends Base { readonly kind: "op"; readonly op: string; readonly cls: OpClass; readonly role?: BarRole }
/** Braces written by the author. */
export interface GroupNode extends Base { readonly kind: "group"; readonly body: RowNode }
export interface ScriptsNode extends Base {
  readonly kind: "scripts";
  readonly base: MathNode;
  readonly sub?: MathNode;
  readonly sup?: MathNode;
  readonly primes?: number;
}
export interface FracNode extends Base { readonly kind: "frac"; readonly style: FracStyle; readonly num: MathNode; readonly den: MathNode }
export interface SqrtNode extends Base { readonly kind: "sqrt"; readonly body: MathNode; readonly index?: MathNode }
/** \sum, \int, \lim and kin; name has no backslash. Its body is what follows it in the row. */
export interface BigOpNode extends Base { readonly kind: "bigop"; readonly name: string; readonly lower?: MathNode; readonly upper?: MathNode }
/** A named function such as \sin; custom is set for \operatorname. */
export interface FuncNode extends Base { readonly kind: "func"; readonly name: string; readonly custom?: true }
/** Delimiters around a row. sized is true for \left ... \right. "" means the closing one is missing, "." an empty \left. or \right. */
export interface FencedNode extends Base {
  readonly kind: "fenced";
  readonly left: string;
  readonly right: string;
  readonly sized: boolean;
  readonly body: RowNode;
  /**
   * The bar sides written as \\lvert, \\rvert, \\lVert or \\rVert. Such a side opens or closes whatever its place,
   * where a plain | is read by its place, so serialise writes it the same way. A form, not a meaning: equalShape
   * does not compare it.
   */
  readonly explicit?: "left" | "right" | "both";
}
export interface TextNode extends Base { readonly kind: "text"; readonly text: string }
/** A grid. cases is drawn with a left brace and left-aligned cells; array has columns, its spec such as "cl" or "c|c". */
export interface MatrixNode extends Base {
  readonly kind: "matrix";
  readonly env: MatrixEnv;
  readonly columns?: string;
  readonly rows: readonly (readonly RowNode[])[];
}
export interface AlignNode extends Base { readonly kind: "align"; readonly env: AlignEnv; readonly rows: readonly (readonly RowNode[])[] }
/** A spacing command, such as "\\," or "\\quad". */
export interface SpaceNode extends Base { readonly kind: "space"; readonly command: string }
export interface StyledNode extends Base { readonly kind: "styled"; readonly font: FontStyle; readonly body: MathNode }
/**
 * Text the parser could not read; source is kept. LaTeX output writes it as \\kvoterror{message}{source}
 * (\\, { and } escaped by a backslash), which a trusted parse reads back as the same error node. Typed input is
 * not trusted, so a person cannot write one.
 */
export interface ErrorNode extends Base {
  readonly kind: "error";
  readonly message: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

export type MathNode =
  | RowNode | NumberNode | IdentNode | SymbolNode | OpNode | GroupNode | ScriptsNode | FracNode
  | SqrtNode | BigOpNode | FuncNode | FencedNode | TextNode | MatrixNode | AlignNode | SpaceNode
  | StyledNode | ErrorNode;

export type MathKind = MathNode["kind"];

/** Children of a node in reading order. */
export function childrenOf(node: MathNode): MathNode[] {
  switch (node.kind) {
    case "row": return [...node.items];
    case "group": return [node.body];
    case "scripts": return [node.base, ...(node.sub ? [node.sub] : []), ...(node.sup ? [node.sup] : [])];
    case "frac": return [node.num, node.den];
    case "sqrt": return [...(node.index ? [node.index] : []), node.body];
    case "bigop": return [...(node.lower ? [node.lower] : []), ...(node.upper ? [node.upper] : [])];
    case "fenced": return [node.body];
    case "matrix": case "align": return node.rows.flat();
    case "styled": return [node.body];
    default: return [];
  }
}
