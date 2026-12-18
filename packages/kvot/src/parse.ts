/** LaTeX math subset to the kvot tree. One parser serves strict and tolerant use: it always recovers, and strict use fails on the first recorded error. */
import {
  ALIGN_ENVS, BAR_DELIMS, BIG_OPS, CLOSE_DELIMS, FONTS, FRACS, FUNCS, IGNORED, MATRIX_ENVS, OPEN_DELIMS,
  OPS, SPACES, TEXT_COMMANDS, canonicalDelim, canonicalOp, symbolName,
} from "./symbols.ts";
import type {
  AlignEnv, BarRole, ErrorNode, FontStyle, FracStyle, MathNode, MatrixEnv, RowNode, TextNode,
} from "./tree.ts";
import { serialise } from "./serialise.ts";
import { ERROR_COMMAND, unescapeArg } from "./error-form.ts";

export interface ParseError {
  readonly message: string;
  /** Offsets into the source, in UTF-16 code units; end is exclusive. */
  readonly start: number;
  readonly end: number;
  /** 1-based. */
  readonly line: number;
  readonly column: number;
}

export type ParseResult =
  | { readonly ok: true; readonly tree: RowNode }
  | { readonly ok: false; readonly error: ParseError; readonly errors: readonly ParseError[] };

export interface TolerantResult {
  /** Always a tree; unreadable parts are error nodes in place. */
  readonly tree: RowNode;
  readonly errors: readonly ParseError[];
}

export interface ParseOptions {
  /**
   * Read \\kvoterror{message}{source} as a stored error node. Only for text that serialise wrote, as in a round
   * trip; typed input is read with this off, so a person cannot write an error node, by accident or on purpose:
   * there \\kvoterror is an unknown command like any other.
   */
  readonly trusted?: boolean;
}

/** Parse strictly: any error fails the whole formula. */
export function parse(source: string, options: ParseOptions = {}): ParseResult {
  const { tree, errors } = parseTolerant(source, options);
  const first = errors[0];
  return first ? { ok: false, error: first, errors } : { ok: true, tree };
}

/**
 * Parse so that a half-written formula still gives a tree to show. It never throws: nesting deeper than
 * MAX_DEPTH becomes one error node, "formula nested too deeply", holding the rest of that level.
 */
export function parseTolerant(source: string, options: ParseOptions = {}): TolerantResult {
  const parser = new Parser(source, { trusted: options.trusted === true });
  const tree = parser.parseTop();
  return { tree, errors: parser.errors };
}

/** How deep groups, fences, arguments and environments may nest before the parser stops descending. */
export const MAX_DEPTH = 300;


interface ParserOptions {
  /** Bar positions that must open an absolute value: used to write the other reading of an ambiguous run. */
  readonly forceOpen?: ReadonlySet<number>;
  /** Off inside the parse that writes an alternative, so one reading does not spawn another. */
  readonly alternatives?: boolean;
  /** The stored error form is read only when this is set; see ParseOptions. */
  readonly trusted?: boolean;
}

/** The bars of one nesting level, in order, with each bar's index into its level. */
interface BarIndex {
  readonly at: Map<number, { readonly level: number; readonly index: number }>;
  readonly levels: number[][];
}

const AMBIGUOUS_DOUBT = 0.4;
/** A run of bars longer than this is not re-read for an alternative, so marking stays cheap. */
const MAX_AMBIGUOUS_SPAN = 200;

type TokKind = "cmd" | "char" | "eof";
interface Tok { readonly kind: TokKind; readonly value: string; readonly start: number; readonly end: number }
/** "arg" marks a one-token argument, such as \\frac\\mid: it stops nothing, and a bar in it is "divides" as in {\\mid}. */
type CloserKind = "brace" | "right" | "plain" | "bar" | "cell" | "optarg" | "arg";
interface Closer {
  readonly kind: CloserKind;
  /** The error message when the closer is missing; a written error with this message closes the container. */
  readonly missing?: string;
  /** The opening delimiter, for fences and bars. */
  readonly left?: string;
  /** The fence follows a name, as in P(A|B): a bar inside reads as "given". */
  readonly given?: boolean;
}

const OP_CHARS = new Set(["+", "-", "*", "/", "=", "<", ">", ":", ",", ";", "!"]);
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isLetter = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z]$/.test(c);

function isOperand(node: MathNode | undefined): boolean {
  if (!node) return false;
  if (node.kind === "op") return node.cls === "postfix";
  return node.kind !== "space";
}

/** A name a bracket after it can belong to: P(A|B), E[X|Y], f(x|\theta), \Pr(A|B). */
function isName(node: MathNode | undefined): boolean {
  if (!node) return false;
  if (node.kind === "ident" || node.kind === "func" || node.kind === "styled") return true;
  if (node.kind === "symbol") return /^[A-Za-z]+$/.test(node.name) && node.name !== "infty";
  return node.kind === "scripts" && isName(node.base);
}

const BAR_TOKENS = new Set(["|", "\\vert", "\\lvert", "\\rvert"]);
const OPENS_BAR = new Set(["\\lvert", "\\lVert"]);
const CLOSES_BAR = new Set(["\\rvert", "\\rVert"]);

class Parser {
  readonly errors: ParseError[] = [];
  private pos = 0;
  private ids = 0;
  private readonly closers: Closer[] = [];
  private depth = 0;
  private bars: BarIndex | undefined;

  constructor(private readonly src: string, private readonly options: ParserOptions = {}) {}

  parseTop(): RowNode {
    const items = this.parseItems();
    return this.row(items);
  }

  private id(): string {
    return "n" + this.ids++;
  }

  private row(items: MathNode[]): RowNode {
    return { kind: "row", items, id: this.id() };
  }

  private collapse(items: MathNode[]): MathNode {
    return items.length === 1 && items[0] ? items[0] : this.row(items);
  }

  // Tokens

  private skip(p: number): number {
    const s = this.src;
    while (p < s.length) {
      const c = s[p];
      if (c === "%") {
        while (p < s.length && s[p] !== "\n") p++;
      } else if (c === " " || c === "\t" || c === "\n" || c === "\r") {
        p++;
      } else break;
    }
    return p;
  }

  private peek(): Tok {
    return this.tokAt(this.pos);
  }

  private tokAt(from: number): Tok {
    const s = this.src;
    const p = this.skip(from);
    if (p >= s.length) return { kind: "eof", value: "", start: p, end: p };
    const c = s[p] ?? "";
    if (c !== "\\") return { kind: "char", value: c, start: p, end: p + 1 };
    if (p + 1 >= s.length) return { kind: "cmd", value: "\\", start: p, end: p + 1 };
    let q = p + 1;
    while (isLetter(s[q])) q++;
    if (q === p + 1) q = p + 2;
    return { kind: "cmd", value: s.slice(p, q), start: p, end: q };
  }

  private take(): Tok {
    const t = this.peek();
    this.pos = t.end;
    return t;
  }

  private is(t: Tok, kind: TokKind, value: string): boolean {
    return t.kind === kind && t.value === value;
  }

  // Errors

  private record(message: string, start: number, end: number): void {
    const before = this.src.slice(0, start);
    const line = before.split("\n").length;
    const column = start - before.lastIndexOf("\n");
    this.errors.push({ message, start, end, line, column });
  }

  private error(message: string, start: number, end: number): ErrorNode {
    this.record(message, start, end);
    return { kind: "error", message, source: this.src.slice(start, end), start, end, id: this.id() };
  }

  /** Consume one token and report it. */
  private stray(message: string): ErrorNode {
    const t = this.take();
    return this.error(message, t.start, t.end);
  }

  // Rows

  private stops(t: Tok, items: readonly MathNode[]): boolean {
    if (t.kind === "eof") return true;
    const delim = canonicalDelim(t.value);
    if (delim !== undefined && BAR_DELIMS.has(delim) && this.closers.at(-1)?.kind === "bar") {
      if (CLOSES_BAR.has(t.value)) return true;
      if (OPENS_BAR.has(t.value) || this.options.forceOpen?.has(t.start)) return false;
      return isOperand(items.at(-1));
    }
    if (this.isStoredError(t)) {
      const message = this.storedMissing();
      if (message !== undefined && this.closers.some((c) => c.missing === message)) return true;
    }
    for (const c of this.closers) {
      if (c.kind === "brace" && this.is(t, "char", "}")) return true;
      if (c.kind === "right" && this.is(t, "cmd", "\\right")) return true;
      if (c.kind === "optarg" && this.is(t, "char", "]")) return true;
      if (c.kind === "plain" && delim !== undefined && CLOSE_DELIMS.has(delim)) return true;
      if (c.kind === "cell" && (this.is(t, "char", "&") || this.is(t, "cmd", "\\\\") || this.is(t, "cmd", "\\end"))) return true;
    }
    return false;
  }

  private parseItems(): MathNode[] {
    const items: MathNode[] = [];
    for (;;) {
      const t = this.peek();
      if (this.stops(t, items)) return items;
      const before = this.pos;
      this.parseItem(items);
      if (this.pos === before) items.push(this.stray("unexpected input"));
    }
  }

  /** An error for a container's missing closer: read back from its written form when that comes next, else made here. */
  private missing(items: MathNode[], message: string, at: number): void {
    items.push(this.storedMissing() === message ? this.storedError() : this.error(message, at, at));
  }

  /** The message of a written error with an empty source at the current position, without consuming it. */
  private storedMissing(): string | undefined {
    if (!this.isStoredError(this.peek())) return undefined;
    const save = this.pos;
    const errors = this.errors.length;
    try {
      this.take();
      const message = this.rawBraced(ERROR_COMMAND);
      const source = this.rawBraced(ERROR_COMMAND);
      return typeof message === "string" && source === "" ? unescapeArg(message) : undefined;
    } finally {
      this.pos = save;
      this.errors.length = errors;
    }
  }

  /** Run one level deeper, or give the rest of this level as one error node when too deep. */
  private deeper<T extends MathNode | null>(read: () => T): T | MathNode {
    if (this.depth >= MAX_DEPTH) {
      if (this.isStoredError(this.peek())) return this.storedError();
      return this.tooDeep();
    }
    this.depth++;
    try {
      return read();
    } finally {
      this.depth--;
    }
  }

  /** Skip to the close brace that ends this level (or the end), keeping the skipped text. */
  private tooDeep(): ErrorNode {
    const s = this.src;
    const start = this.skip(this.pos);
    let q = start;
    let open = 0;
    for (; q < s.length; q++) {
      const c = s[q];
      if (c === "\\") {
        q++;
        continue;
      }
      if (c === "{") open++;
      else if (c === "}" && open-- === 0) break;
    }
    q = Math.min(q, s.length);
    if (q === start) q = this.tokAt(start).end;
    this.pos = q;
    return this.error("formula nested too deeply", start, q);
  }

  private within(closer: Closer): MathNode[] {
    this.closers.push(closer);
    try {
      return this.parseItems();
    } finally {
      this.closers.pop();
    }
  }

  private parseItem(items: MathNode[]): void {
    const t = this.peek();
    if (t.kind === "char" && (t.value === "^" || t.value === "_" || t.value === "'")) {
      const empty: MathNode = { kind: "group", body: this.row([]), id: this.id() };
      this.attachScripts(empty, items);
      return;
    }
    const atom = this.parseAtom(items);
    if (!atom) return;
    if (atom.kind === "space" || atom.kind === "error") items.push(atom);
    else this.attachScripts(atom, items);
  }

  // Scripts

  private attachScripts(base: MathNode, items: MathNode[]): void {
    let sub: MathNode | undefined;
    let sup: MathNode | undefined;
    let primes = 0;
    const extra: ErrorNode[] = [];
    for (;;) {
      const t = this.peek();
      if (t.kind === "cmd" && IGNORED.has(t.value)) {
        this.take();
        continue;
      }
      if (t.kind !== "char") break;
      if (t.value === "'") {
        this.take();
        if (sup || base.kind === "bigop") extra.push(this.error("a prime must come before a superscript", t.start, t.end));
        else primes++;
      } else if (t.value === "^" || t.value === "_") {
        this.take();
        const errorsBefore = this.errors.length;
        const arg = this.parseArg();
        const taken = t.value === "^" ? sup : sub;
        if (taken) {
          this.errors.length = errorsBefore;
          extra.push(this.error(t.value === "^" ? "double superscript" : "double subscript", t.start, this.pos));
        }
        else if (t.value === "^") sup = arg;
        else sub = arg;
      } else break;
    }
    if (!sub && !sup && primes === 0) items.push(base);
    else if (base.kind === "bigop") {
      items.push({ ...base, ...(sub ? { lower: sub } : {}), ...(sup ? { upper: sup } : {}) });
    } else {
      items.push({
        kind: "scripts", base, ...(sub ? { sub } : {}), ...(sup ? { sup } : {}),
        ...(primes > 0 ? { primes } : {}), id: this.id(),
      });
    }
    items.push(...extra);
  }

  /** One argument: a braced group (its row, collapsed when it holds one item) or one token. */
  private parseArg(): MathNode {
    return this.deeper(() => this.parseArgHere());
  }

  private parseArgHere(): MathNode {
    for (;;) {
      const t = this.peek();
      const missing = t.kind === "eof" || this.stops(t, []) ||
        (t.kind === "char" && ["}", "&", "^", "_", "'", ")", "]"].includes(t.value)) ||
        this.is(t, "cmd", "\\\\") || this.is(t, "cmd", "\\right") || this.is(t, "cmd", "\\end");
      if (missing) return this.error("missing argument", t.start, t.start);
      if (this.is(t, "char", "{")) {
        this.take();
        return this.collapse(this.braceBody());
      }
      if (t.kind === "char" && isDigit(t.value)) {
        this.take();
        return { kind: "number", value: t.value, id: this.id() };
      }
      if (t.kind === "char" && isLetter(t.value)) {
        this.take();
        return { kind: "ident", name: t.value, id: this.id() };
      }
      this.closers.push({ kind: "arg" });
      let atom: MathNode | null;
      try {
        atom = this.parseAtom([]);
      } finally {
        this.closers.pop();
      }
      if (atom) return atom;
    }
  }

  /** Items up to the matching close brace, which is consumed. The open brace is already taken. */
  private braceBody(): MathNode[] {
    const items = this.within({ kind: "brace", missing: "missing }" });
    const t = this.peek();
    if (this.is(t, "char", "}")) this.take();
    else this.missing(items, "missing }", t.start);
    return items;
  }

  // Atoms

  private parseAtom(items: readonly MathNode[]): MathNode | null {
    return this.deeper(() => this.parseAtomHere(items));
  }

  private parseAtomHere(items: readonly MathNode[]): MathNode | null {
    const t = this.peek();
    if (t.kind === "char") return this.charAtom(t, items);
    if (t.kind === "cmd") return this.cmdAtom(t, items);
    return this.error("unexpected end", t.start, t.end);
  }

  private charAtom(t: Tok, items: readonly MathNode[]): MathNode | null {
    const c = t.value;
    const s = this.src;
    if (isDigit(c) || (c === "." && isDigit(s[t.start + 1]))) {
      let q = t.start;
      while (isDigit(s[q])) q++;
      if (s[q] === "." && isDigit(s[q + 1])) {
        q++;
        while (isDigit(s[q])) q++;
      }
      this.pos = q;
      return { kind: "number", value: s.slice(t.start, q), id: this.id() };
    }
    if (isLetter(c)) {
      this.take();
      return { kind: "ident", name: c, id: this.id() };
    }
    if (c === "{") {
      this.take();
      return { kind: "group", body: this.row(this.braceBody()), id: this.id() };
    }
    if (c === "~") {
      this.take();
      return { kind: "space", command: "~", id: this.id() };
    }
    if (c === "|") return this.bar(t, items);
    if (c === "(" || c === "[") return this.plainFence(c, items);
    if (OP_CHARS.has(c)) {
      this.take();
      return this.op(c);
    }
    if (c === "}") return this.stray("unmatched }");
    if (c === ")" || c === "]") return this.stray("unmatched " + c);
    if (c === "&") return this.stray("& outside a matrix or alignment");
    return this.stray("unexpected character " + c);
  }

  private cmdAtom(t: Tok, items: readonly MathNode[]): MathNode | null {
    const v = t.value;
    const name = v.slice(1);
    if (IGNORED.has(v)) {
      this.take();
      return null;
    }
    if (v in SPACES) {
      this.take();
      return { kind: "space", command: v, id: this.id() };
    }
    if (FRACS.has(name)) {
      this.take();
      const num = this.parseArg();
      const den = this.parseArg();
      return { kind: "frac", style: name as FracStyle, num, den, id: this.id() };
    }
    if (v === "\\sqrt") return this.sqrt();
    if (v === "\\left") return this.sizedFence(items);
    if (this.isStoredError(t)) return this.storedError();
    if (v === "\\begin") return this.environment();
    if (TEXT_COMMANDS.has(name)) return this.text();
    if (FONTS.has(name as FontStyle)) {
      this.take();
      return { kind: "styled", font: name as FontStyle, body: this.parseArg(), id: this.id() };
    }
    if (v === "\\operatorname") {
      this.take();
      const raw = this.rawBraced("\\operatorname");
      if (typeof raw !== "string") return raw;
      return { kind: "func", name: raw.trim(), custom: true, id: this.id() };
    }
    if (FUNCS.has(name)) {
      this.take();
      return { kind: "func", name, id: this.id() };
    }
    if (name in BIG_OPS) {
      this.take();
      return { kind: "bigop", name, id: this.id() };
    }
    const delim = canonicalDelim(v);
    if (delim !== undefined) {
      if (BAR_DELIMS.has(delim)) return this.bar(t, items);
      if (OPEN_DELIMS.has(delim)) return this.plainFence(delim, items);
      return this.stray("unmatched " + v);
    }
    const op = canonicalOp(v);
    if (op !== undefined) {
      this.take();
      return this.op(op);
    }
    const sym = symbolName(name);
    if (sym !== undefined) {
      this.take();
      return { kind: "symbol", name: sym, id: this.id() };
    }
    if (v === "\\\\") return this.stray("line break outside an environment");
    if (v === "\\right") return this.stray("\\right without \\left");
    if (v === "\\end") {
      this.take();
      const raw = this.rawBraced("\\end");
      return this.error("\\end without \\begin", t.start, this.pos);
    }
    return this.stray(v === "\\" ? "lone backslash" : "unknown command " + v);
  }

  private op(written: string): MathNode {
    const op = canonicalOp(written) ?? written;
    return { kind: "op", op, cls: OPS[op]?.cls ?? "rel", ...(op === "\\mid" ? { role: this.barRole() } : {}), id: this.id() };
  }

  private sqrt(): MathNode {
    this.take();
    let index: MathNode | undefined;
    const t = this.peek();
    if (this.is(t, "char", "[")) {
      this.take();
      const items = this.within({ kind: "optarg", missing: "missing ] after the root index" });
      const close = this.peek();
      if (this.is(close, "char", "]")) this.take();
      else this.missing(items, "missing ] after the root index", close.start);
      index = this.collapse(items);
    }
    const body = this.parseArg();
    return { kind: "sqrt", body, ...(index ? { index } : {}), id: this.id() };
  }

  private plainFence(left: string, before: readonly MathNode[]): MathNode {
    this.take();
    const given = (left === "(" || left === "[") && isName(before.at(-1));
    const items = this.within({ kind: "plain", left, missing: "missing closing delimiter for " + left, ...(given ? { given } : {}) });
    const t = this.peek();
    const d = canonicalDelim(t.value);
    let right = "";
    if (d !== undefined && CLOSE_DELIMS.has(d)) {
      this.take();
      right = d;
    } else {
      this.missing(items, "missing closing delimiter for " + left, t.start);
    }
    return { kind: "fenced", left, right, sized: false, body: this.row(items), id: this.id() };
  }

  /**
   * A bar by its place. \\lvert opens and \\rvert closes. After an operand, a bar inside \\{ \\} separates a set
   * builder, inside a bracket after a name it is a conditional "given", and elsewhere it is "divides" unless an odd
   * number of bars follows on its level, as in 2|x|. Otherwise it opens an absolute value, or a norm for ||.
   */
  private bar(t: Tok, items: readonly MathNode[]): MathNode {
    if (CLOSES_BAR.has(t.value)) return this.stray("unmatched " + t.value);
    const delim = canonicalDelim(t.value);
    const positional = delim === "|" && !OPENS_BAR.has(t.value) && !this.options.forceOpen?.has(t.start);
    if (positional && isOperand(items.at(-1))) {
      const role = this.barRole();
      if (role !== "divides" || this.laterBars(t.start) % 2 === 0) {
        this.take();
        return { kind: "op", op: "\\mid", cls: "rel", role, id: this.id() };
      }
    }
    return this.barFence();
  }

  /** What a separating bar means here, from the innermost container. */
  private barRole(): BarRole {
    const c = this.closers.at(-1);
    if (c && (c.kind === "plain" || c.kind === "right")) {
      if (c.left === "\\{") return "set";
      if (c.given) return "given";
    }
    return "divides";
  }

  private barFence(): MathNode {
    const open = this.take();
    let left = canonicalDelim(open.value) ?? "|";
    if (open.value === "|" && this.src[open.end] === "|" && this.normAhead(open.end)) {
      this.pos = open.end + 1;
      left = "\\|";
    }
    const items = this.within({ kind: "bar", left, missing: "missing closing " + left });
    const t = this.peek();
    const d = canonicalDelim(t.value);
    let right = "";
    let mark: { doubt: number; alternatives: string[] } | undefined;
    const explicitLeft = OPENS_BAR.has(open.value);
    let explicitRight = false;
    if (d !== undefined && BAR_DELIMS.has(d) && !OPENS_BAR.has(t.value)) {
      this.take();
      right = d;
      explicitRight = CLOSES_BAR.has(t.value);
      if (left === "\\|" && t.value === "|" && this.src[t.end] === "|") {
        this.pos = t.end + 1;
        right = "\\|";
      } else if (left === "|" && t.value === "|") {
        mark = this.ambiguousClose(open.start, t);
      }
    } else {
      this.missing(items, "missing closing " + left, t.start);
    }
    const explicit = explicitLeft ? (explicitRight ? "both" : "left") : explicitRight ? "right" : undefined;
    return {
      kind: "fenced", left, right, sized: false, body: this.row(items), id: this.id(),
      ...(explicit ? { explicit } : {}), ...(mark ? { mark } : {}),
    };
  }

  /**
   * A bar that closes |a| but could open a nested value, as the second bar of |a|b|c|: an operand follows it and
   * exactly two bars follow on its level, within MAX_AMBIGUOUS_SPAN characters. The mark's alternative is that run
   * of bars read the other way, written with \\lvert and \\rvert.
   */
  private ambiguousClose(openStart: number, close: Tok): { doubt: number; alternatives: string[] } | undefined {
    if (this.options.alternatives === false) return undefined;
    if (this.laterBars(close.start) !== 2) return undefined;
    const last = this.laterBar(close.start, 1);
    if (last === undefined || last - openStart > MAX_AMBIGUOUS_SPAN) return undefined;
    const next = this.peek();
    const startsOperand = (next.kind === "char" && (isLetter(next.value) || isDigit(next.value) || next.value === "(" || next.value === "{")) ||
      (next.kind === "cmd" && symbolName(next.value.slice(1)) !== undefined);
    if (!startsOperand) return undefined;
    const end = this.tokAt(last).end;
    const span = this.src.slice(openStart, end);
    const other = new Parser(span, { forceOpen: new Set([close.start - openStart]), alternatives: false });
    const tree = other.parseTop();
    if (other.errors.length > 0) return undefined;
    return { doubt: AMBIGUOUS_DOUBT, alternatives: [serialise(tree, { explicitBars: true })] };
  }

  /** True when the first bar on this level after the opening || is itself part of a ||. */
  private normAhead(secondBar: number): boolean {
    const first = this.laterBar(secondBar, 0);
    return first !== undefined && this.src[first] === "|" && this.laterBar(secondBar, 1) === first + 1;
  }

  /** How many bars follow the one at the given offset, on its level. */
  private laterBars(at: number): number {
    const index = (this.bars ??= this.indexBars());
    const entry = index.at.get(at);
    return entry ? (index.levels[entry.level]?.length ?? 0) - entry.index - 1 : 0;
  }

  /** The start of the k-th bar (from 0) after the one at the given offset, on its level. */
  private laterBar(at: number, k: number): number | undefined {
    const index = (this.bars ??= this.indexBars());
    const entry = index.at.get(at);
    return entry ? index.levels[entry.level]?.[entry.index + 1 + k] : undefined;
  }

  /** One pass over the source: which level each bar sits on. Braces, brackets, \\left, \\begin and cells make levels. */
  private indexBars(): BarIndex {
    const at = new Map<number, { level: number; index: number }>();
    const levels: number[][] = [[]];
    const stack: number[] = [0];
    const fresh = (): number => {
      levels.push([]);
      return levels.length - 1;
    };
    let p = 0;
    while (p < this.src.length) {
      const t = this.tokAt(p);
      if (t.kind === "eof") break;
      p = t.end;
      const v = t.value;
      const d = canonicalDelim(v);
      if (v === "{" || v === "\\begin" || (d !== undefined && OPEN_DELIMS.has(d))) stack.push(fresh());
      else if (v === "}" || v === "\\end" || (d !== undefined && CLOSE_DELIMS.has(d))) {
        if (stack.length > 1) stack.pop();
        else stack[0] = fresh();
      } else if (v === "\\left" || v === "\\right") {
        if (v === "\\left") stack.push(fresh());
        else if (stack.length > 1) stack.pop();
        p = this.tokAt(p).end;
      } else if (v === "&" || v === "\\\\") {
        stack[stack.length - 1] = fresh();
      } else if (BAR_TOKENS.has(v)) {
        const level = stack.at(-1) ?? 0;
        const list = levels[level] ?? [];
        at.set(t.start, { level, index: list.length });
        list.push(t.start);
      }
    }
    return { at, levels };
  }

  /** The token starts a stored error form, and this parse may read one. */
  private isStoredError(t: Tok): boolean {
    return this.options.trusted === true && this.is(t, "cmd", ERROR_COMMAND);
  }

  /** \\kvoterror{message}{source}: an error node written by serialise, read back as the same error. */
  private storedError(): MathNode {
    const start = this.take().start;
    const message = this.rawBraced(ERROR_COMMAND);
    if (typeof message !== "string") return message;
    const source = this.rawBraced(ERROR_COMMAND);
    if (typeof source !== "string") return source;
    const m = unescapeArg(message);
    this.record(m, start, this.pos);
    return { kind: "error", message: m, source: unescapeArg(source), start, end: this.pos, id: this.id() };
  }

  private delimAfter(command: string, start: number): string | ErrorNode {
    const t = this.peek();
    const d = t.kind === "eof" ? undefined : canonicalDelim(t.value);
    if (d === undefined) return this.error("expected a delimiter after " + command, start, this.pos);
    this.take();
    return d;
  }

  private sizedFence(before: readonly MathNode[]): MathNode {
    const start = this.take().start;
    const left = this.delimAfter("\\left", start);
    if (typeof left !== "string") return left;
    const given = (left === "(" || left === "[") && isName(before.at(-1));
    const items = this.within({ kind: "right", left, missing: "missing \\right", ...(given ? { given } : {}) });
    const t = this.peek();
    let right = "";
    if (this.is(t, "cmd", "\\right")) {
      this.take();
      const r = this.delimAfter("\\right", t.start);
      if (typeof r === "string") right = r;
      else {
        items.push(r);
        right = ".";
      }
    } else {
      this.missing(items, "missing \\right", t.start);
    }
    return { kind: "fenced", left, right, sized: true, body: this.row(items), id: this.id() };
  }

  /** Raw text inside braces, with nested braces kept; the command is already taken. */
  private rawBraced(command: string): string | ErrorNode {
    const t = this.peek();
    if (!this.is(t, "char", "{")) return this.error("expected { after " + command, t.start, t.start);
    const s = this.src;
    let depth = 0;
    for (let q = t.start; q < s.length; q++) {
      const c = s[q];
      if (c === "\\") {
        q++;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        this.pos = q + 1;
        return s.slice(t.start + 1, q);
      }
    }
    this.pos = s.length;
    return this.error("missing } after " + command, t.start, s.length);
  }

  private text(): MathNode {
    const start = this.take().start;
    const raw = this.rawBraced(this.src.slice(start, this.pos));
    if (typeof raw !== "string") return raw;
    const node: TextNode = { kind: "text", text: raw, id: this.id() };
    return node;
  }

  private environment(): MathNode {
    const start = this.take().start;
    const errorsBefore = this.errors.length;
    /** The whole environment as one error node; errors inside it are dropped, as the tree no longer holds them. */
    const whole = (message: string): ErrorNode => {
      this.errors.length = errorsBefore;
      return this.error(message, start, this.pos);
    };
    const raw = this.rawBraced("\\begin");
    if (typeof raw !== "string") return raw;
    const env = raw.trim();
    let columns: string | undefined;
    let specError: string | undefined;
    if (env === "array") {
      const spec = this.rawBraced("\\begin{array}");
      if (typeof spec !== "string") return spec;
      columns = spec.trim();
      if (!/^[lcr|\s]*$/.test(columns)) specError = "array columns may use only l, c, r and |";
    }
    const rows: RowNode[][] = [[]];
    let ended = false;
    this.closers.push({ kind: "cell" });
    try {
      for (;;) {
        const cell = this.row(this.parseItems());
        rows.at(-1)?.push(cell);
        const t = this.peek();
        if (this.is(t, "char", "&")) {
          this.take();
        } else if (this.is(t, "cmd", "\\\\")) {
          this.take();
          rows.push([]);
        } else if (this.is(t, "cmd", "\\end")) {
          this.take();
          const endName = this.rawBraced("\\end");
          ended = true;
          if (typeof endName !== "string" || endName.trim() !== env) {
            return whole("\\begin{" + env + "} ended by a different \\end");
          }
          break;
        } else {
          break;
        }
      }
    } finally {
      this.closers.pop();
    }
    const last = rows.at(-1);
    if (rows.length > 1 && last && last.length === 1 && last[0]?.items.length === 0) rows.pop();
    if (!ended) return whole("missing \\end{" + env + "}");
    if (specError !== undefined) return whole(specError);
    if (MATRIX_ENVS.has(env as MatrixEnv)) {
      return { kind: "matrix", env: env as MatrixEnv, ...(columns !== undefined ? { columns } : {}), rows, id: this.id() };
    }
    if (ALIGN_ENVS.has(env as AlignEnv)) return { kind: "align", env: env as AlignEnv, rows, id: this.id() };
    return whole("unknown environment " + env);
  }
}

