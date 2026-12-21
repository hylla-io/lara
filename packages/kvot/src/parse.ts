/** LaTeX math subset to the kvot tree. One parser serves strict and tolerant use: it always recovers, and strict use fails on the first recorded error. */
import {
  ACCENTS, ALIGN_ENVS, BAR_DELIMS, BIG_OPS, BINOMS, CLOSE_DELIMS, DIMENSION, DIMENSION_SPACES, ENV_ARGUMENT, FONTS,
  FONT_ALIASES, FRACS, FUNCS, IGNORED, MATRIX_ENVS, OPEN_DELIMS, SILENT_ARG, SPACES, STACKS, TEXT_COMMANDS,
  canonicalDelim, canonicalOp, negatedOp, opInfo, sizedDelim, symbolName,
} from "./symbols.ts";
import type {
  AlignEnv, BarRole, BinomStyle, ErrorNode, FontStyle, FracStyle, MathNode, MatrixEnv, RowNode, TextNode,
} from "./tree.ts";
import { serialise } from "./serialise.ts";
import { ERROR_COMMAND, unescapeArg } from "./error-form.ts";
import { UNICODE_SPACES, charAt, describeChar, readUnicode, type UnicodeRead } from "./unicode.ts";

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

/** "latex" is a Unicode character that stands for more than one token, such as ℝ for \\mathbb{R}: its value is that LaTeX. */
type TokKind = "cmd" | "char" | "latex" | "eof";
interface Tok {
  readonly kind: TokKind;
  readonly value: string;
  readonly start: number;
  readonly end: number;
  /** Set when the token is a Unicode character read through UNICODE_COMMANDS. */
  readonly uni?: UnicodeRead;
}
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

/** An unknown one-capital command after an operand, as in A\\B: set difference, written with a bare backslash. */
const SET_DIFFERENCE = /^\\[A-Z]$/;

const OP_CHARS = new Set(["+", "-", "*", "/", "=", "<", ">", ":", ",", ";", "!", ".", "?"]);
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isLetter = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z]$/.test(c);

function isOperand(node: MathNode | undefined): boolean {
  if (!node) return false;
  if (node.kind === "op") return node.cls === "postfix";
  return node.kind !== "space";
}

/** The last item that is not a space: a bar after "x \\," still follows x. */
function lastSolid(items: readonly MathNode[]): MathNode | undefined {
  for (let k = items.length - 1; k >= 0; k--) if (items[k]?.kind !== "space") return items[k];
  return undefined;
}

/** A colour as xcolor names it: a name, a name mixed with a percentage ("blue!50", "red!30!black"), or a hex form. */
const COLOR_NAME = /^[A-Za-z]+(?:![0-9]{1,3}(?:![A-Za-z]+)?)?$/;
const HEX_COLOR = /^#?[0-9A-Fa-f]{6}$/;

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

/** A text argument's words and its $…$ formulas, in order; null when it holds none (an escaped \\$ is a dollar sign). */
function textMathParts(raw: string): { readonly math: boolean; readonly text: string }[] | null {
  const out: { math: boolean; text: string }[] = [];
  let words = "";
  let found = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "\\") {
      words += raw.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === "$") {
      const end = raw.indexOf("$", i + 1);
      if (end > i + 1) {
        out.push({ math: false, text: words });
        out.push({ math: true, text: raw.slice(i + 1, end) });
        words = "";
        found = true;
        i = end;
        continue;
      }
    }
    words += c;
  }
  out.push({ math: false, text: words });
  return found ? out : null;
}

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
      } else if (c === " " || c === "\t" || c === "\n" || c === "\r" || (c !== undefined && UNICODE_SPACES.has(c))) {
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
    if (c !== "\\") return c.charCodeAt(0) < 0x80 ? { kind: "char", value: c, start: p, end: p + 1 } : this.unicodeTok(p);
    if (p + 1 >= s.length) return { kind: "cmd", value: "\\", start: p, end: p + 1 };
    let q = p + 1;
    while (isLetter(s[q])) q++;
    if (q === p + 1) q = p + 2;
    return { kind: "cmd", value: s.slice(p, q), start: p, end: q };
  }

  /** A character beyond ASCII: what UNICODE_COMMANDS reads it as, or the character itself (a whole code point). */
  private unicodeTok(p: number): Tok {
    const u = readUnicode(this.src, p);
    if (u === undefined) {
      const c = charAt(this.src, p);
      return { kind: "char", value: c, start: p, end: p + c.length };
    }
    const at = { start: p, end: u.end, uni: u };
    switch (u.kind) {
      case "token": return { kind: u.command ? "cmd" : "char", value: u.value, ...at };
      case "script": return { kind: "char", value: u.mark, ...at };
      case "primes": return { kind: "char", value: "'", ...at };
      case "root": return { kind: "cmd", value: "\\sqrt", ...at };
      case "latex": return { kind: "latex", value: u.latex, ...at };
    }
  }

  /** LaTeX from the Unicode table, read on its own and spliced in; ok is false when it does not read. */
  private reread(latex: string): { readonly items: MathNode[]; readonly ok: boolean } {
    const inner = new Parser(latex);
    inner.ids = this.ids;
    inner.depth = this.depth + 1;
    const tree = inner.parseTop();
    this.ids = inner.ids;
    return { items: [...tree.items], ok: inner.errors.length === 0 };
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
      return isOperand(lastSolid(items));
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

  /**
   * Scripts and primes after a base. Two repairs read what course text writes, where LaTeX itself stops: a second
   * subscript joins the first (a_{x}_{y} reads as a_{x y}), and primes after a braced superscript are primes on the
   * whole (x^{2}'' reads as {x^{2}}''). A prime after a bare superscript (x^2') and a second superscript stay errors:
   * there the writer may have meant x'^2, or x^{a^b} rather than x^{ab}.
   */
  private attachScripts(first: MathNode, items: MathNode[]): void {
    let base = first;
    let sub: MathNode | undefined;
    let sup: MathNode | undefined;
    let primes = 0;
    let supBraced = false;
    let subClean = false;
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
        const count = t.uni?.kind === "primes" ? t.uni.count : 1;
        if (base.kind === "bigop" || (sup && !supBraced)) {
          extra.push(this.error("a prime must come before a superscript", t.start, t.end));
        } else if (sup) {
          const whole: MathNode = {
            kind: "scripts", base, ...(sub ? { sub } : {}), sup, ...(primes > 0 ? { primes } : {}), id: this.id(),
          };
          base = { kind: "group", body: this.row([whole]), id: this.id() };
          sub = undefined;
          sup = undefined;
          supBraced = false;
          primes = count;
        } else primes += count;
      } else if (t.value === "^" || t.value === "_") {
        const errorsBefore = this.errors.length;
        let braced = false;
        let arg: MathNode;
        if (t.uni?.kind === "script") {
          this.take();
          arg = this.uniScript(t, t.uni);
        } else {
          this.take();
          braced = this.is(this.peek(), "char", "{");
          arg = this.parseArg();
        }
        const clean = this.errors.length === errorsBefore;
        const taken = t.value === "^" ? sup : sub;
        if (taken && t.value === "_" && subClean && clean && sub) {
          sub = this.row([...(sub.kind === "row" ? sub.items : [sub]), ...(arg.kind === "row" ? arg.items : [arg])]);
        } else if (taken) {
          this.errors.length = errorsBefore;
          extra.push(this.error(t.value === "^" ? "double superscript" : "double subscript", t.start, this.pos));
        } else if (t.value === "^") {
          sup = arg;
          supBraced = braced;
        } else {
          sub = arg;
          subClean = clean;
        }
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

  /** A run of Unicode superscript or subscript characters, such as ²³ or ₁₂: its LaTeX read as one argument. */
  private uniScript(t: Tok, u: Extract<UnicodeRead, { kind: "script" }>): MathNode {
    const { items, ok } = this.reread(u.body);
    if (!ok) return this.error("unreadable " + (u.mark === "^" ? "superscript" : "subscript") + " characters", t.start, t.end);
    return this.collapse(items);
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
    if (t.kind === "latex") {
      this.take();
      const { items: read, ok } = this.reread(t.value);
      return ok ? this.collapse(read) : this.error("unreadable character " + describeChar(this.src.slice(t.start, t.end)), t.start, t.end);
    }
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
    return this.stray("unexpected character " + describeChar(c));
  }

  private cmdAtom(t: Tok, items: readonly MathNode[]): MathNode | null {
    const v = t.value;
    const name = v.slice(1);
    if (IGNORED.has(v)) {
      this.take();
      return null;
    }
    if (SILENT_ARG.has(v)) {
      this.take();
      const raw = this.rawBraced(v);
      return typeof raw === "string" ? null : raw;
    }
    if (v in SPACES) {
      this.take();
      return { kind: "space", command: v, id: this.id() };
    }
    if (DIMENSION_SPACES.has(v)) return this.dimensionSpace(v);
    if (v === "\\middle") return this.middle();
    if (v === "\\not") return this.negated();
    if (v === "\\pmod" || v === "\\pod") return this.pmod(v);
    if (v === "\\tag") return this.tag();
    if (v === "\\substack") return this.substack();
    if (v === "\\color" || v === "\\textcolor") return this.color(v);
    if (BINOMS.has(name)) {
      this.take();
      const top = this.parseArg();
      const bottom = this.parseArg();
      return { kind: "binom", style: name as BinomStyle, top, bottom, id: this.id() };
    }
    if (name in ACCENTS) {
      this.take();
      return { kind: "accent", name, body: this.parseArg(), id: this.id() };
    }
    if (name in STACKS) return this.stack(name);
    if (FRACS.has(name)) {
      this.take();
      const num = this.parseArg();
      const den = this.parseArg();
      return { kind: "frac", style: name as FracStyle, num, den, id: this.id() };
    }
    if (t.uni?.kind === "root") return this.unicodeRoot(t.uni.index);
    if (v === "\\sqrt") return this.sqrt();
    if (v === "\\left") return this.sizedFence(items);
    if (this.isStoredError(t)) return this.storedError();
    if (v === "\\begin") return this.environment();
    if (TEXT_COMMANDS.has(name)) return this.text(name);
    const font = FONTS.has(name as FontStyle) ? (name as FontStyle) : FONT_ALIASES[name];
    if (font !== undefined) {
      this.take();
      return { kind: "styled", font, body: this.parseArg(), id: this.id() };
    }
    if (v === "\\operatorname") {
      this.take();
      const star = this.is(this.peek(), "char", "*");
      if (star) this.take();
      const raw = this.rawBraced(star ? "\\operatorname*" : "\\operatorname");
      if (typeof raw !== "string") return raw;
      return { kind: "func", name: raw.trim(), custom: true, ...(star ? { limits: true as const } : {}), id: this.id() };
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
    if (SET_DIFFERENCE.test(v) && isOperand(lastSolid(items)) && lastSolid(items)?.kind !== "error") {
      // A\B written for A \setminus B: the backslash is the sign, and the letter is read next as itself.
      this.pos = t.start + 1;
      return this.op("\\setminus");
    }
    return this.stray(v === "\\" ? "lone backslash" : "unknown command " + v);
  }

  /**
   * √x, √2.5, √(x+1), ∛8: a root over the next atom; a whole number, or the inside of round brackets, as one
   * body, so √(x+1) is \sqrt{x+1}.
   */
  private unicodeRoot(index: string | undefined): MathNode {
    this.take();
    const at = index !== undefined ? { index: { kind: "number", value: index, id: this.id() } as MathNode } : {};
    const t = this.peek();
    let body: MathNode;
    if (t.kind === "char" && isDigit(t.value)) {
      body = this.charAtom(t, []) ?? this.error("missing argument", t.start, t.start);
    } else if (this.is(t, "char", "(")) {
      const fence = this.parseAtom([]) ?? this.error("missing argument", t.start, t.start);
      body = fence.kind === "fenced" && fence.right === ")" ? this.collapse([...fence.body.items]) : fence;
    } else {
      body = this.parseArg();
    }
    return { kind: "sqrt", body, ...at, id: this.id() };
  }

  private op(written: string): MathNode {
    const op = canonicalOp(written) ?? written;
    return { kind: "op", op, cls: opInfo(op)?.cls ?? "rel", ...(op === "\\mid" ? { role: this.barRole() } : {}), id: this.id() };
  }

  /** \\hspace{1em}, \\hspace*{1em}, or a bare dimension after \\kern, \\mkern, \\hskip, \\mskip. */
  private dimensionSpace(command: string): MathNode {
    const start = this.take().start;
    if (command === "\\hspace") {
      const star = this.src[this.pos] === "*";
      if (star) this.pos++;
      const raw = this.rawBraced(command);
      if (typeof raw !== "string") return raw;
      if (!DIMENSION.test(raw)) return this.error("expected a dimension such as 1em", start, this.pos);
      return { kind: "space", command: command + (star ? "*" : "") + "{" + raw.trim() + "}", id: this.id() };
    }
    const m = DIMENSION.exec(this.src.slice(this.pos));
    if (!m) return this.error("expected a dimension after " + command, start, this.pos);
    this.pos += m[0].length;
    return { kind: "space", command: command + (m[1] ?? "") + (m[2] ?? ""), id: this.id() };
  }

  /** \\middle| inside \\left ... \\right separates as a bar does there; \\middle\\| is parallel, \\middle/ a slash. */
  private middle(): MathNode {
    const start = this.take().start;
    const d = this.delimAfter("\\middle", start);
    if (typeof d !== "string") return d;
    if (d === "|") return { kind: "op", op: "\\mid", cls: "rel", role: this.barRole(), id: this.id() };
    if (d === "\\|") return { kind: "op", op: "\\parallel", cls: "rel", id: this.id() };
    if (d === "/") return { kind: "op", op: "/", cls: "bin", id: this.id() };
    return this.error("\\middle takes |, \\| or /", start, this.pos);
  }

  /** \\not before a relation: its crossed sign. Before anything else it is an error, and what follows is kept. */
  private negated(): MathNode {
    const start = this.take().start;
    const t = this.peek();
    if (this.is(t, "cmd", "\\exists")) {
      this.take();
      return { kind: "symbol", name: "nexists", id: this.id() };
    }
    const op = t.kind === "eof" ? undefined : negatedOp(t.value);
    if (op === undefined || opInfo(op)?.cls !== "rel") return this.error("\\not must come before a relation", start, this.pos);
    this.take();
    return { kind: "op", op, cls: "rel", id: this.id() };
  }

  /** \\pmod{n} is a quad and (mod n); \\pod{n} a quad and (n). */
  private pmod(command: string): MathNode {
    this.take();
    const arg = this.parseArg();
    const inner: MathNode[] = command === "\\pmod" ? [{ kind: "op", op: "\\mod", cls: "bin", id: this.id() }] : [];
    inner.push(...(arg.kind === "row" ? arg.items : [arg]));
    // A missing } belongs to the argument as written, not to the parentheses this command adds: it goes after them.
    const last = inner.at(-1);
    const open = last?.kind === "error" && last.message === "missing }" && last.source === "" ? inner.pop() : undefined;
    const fence: MathNode = { kind: "fenced", left: "(", right: ")", sized: false, body: this.row(inner), id: this.id() };
    const group: MathNode = { kind: "group", body: this.row([{ kind: "space", command: "\\quad", id: this.id() }, fence]), id: this.id() };
    return open ? this.row([group, open]) : group;
  }

  private tag(): MathNode {
    this.take();
    const starred = this.src[this.pos] === "*";
    if (starred) this.pos++;
    const raw = this.rawBraced(starred ? "\\tag*" : "\\tag");
    if (typeof raw !== "string") return raw;
    return { kind: "tag", text: raw.trim(), ...(starred ? { starred: true as const } : {}), id: this.id() };
  }

  /** \\substack{a \\\\ b}: centred rows, read as a subarray with one centred column. */
  private substack(): MathNode {
    const start = this.take().start;
    if (!this.is(this.peek(), "char", "{")) return this.error("expected { after \\substack", start, this.pos);
    this.take();
    const rows: RowNode[][] = [];
    this.closers.push({ kind: "brace", missing: "missing }" });
    this.closers.push({ kind: "cell" });
    try {
      for (;;) {
        rows.push([this.row(this.parseItems())]);
        const t = this.peek();
        if (this.is(t, "cmd", "\\\\")) {
          this.take();
          continue;
        }
        if (this.is(t, "char", "}")) {
          this.take();
          break;
        }
        if (t.kind === "eof") return this.error("missing }", start, this.pos);
        const stray = this.stray(this.is(t, "char", "&") ? "& in \\substack" : "unexpected input");
        rows.push([this.row([stray])]);
      }
    } finally {
      this.closers.pop();
      this.closers.pop();
    }
    return { kind: "matrix", env: "subarray", columns: "c", rows, id: this.id() };
  }

  /** \\color{c} colours the rest of its group; \\textcolor{c}{x} its argument. A colour model may only be HTML. */
  private color(command: string): MathNode {
    const start = this.take().start;
    let model: string | undefined;
    if (this.is(this.peek(), "char", "[")) {
      const close = this.src.indexOf("]", this.pos);
      if (close < 0) return this.error("missing ] after the colour model", start, this.src.length);
      model = this.src.slice(this.skip(this.pos) + 1, close).trim();
      this.pos = close + 1;
    }
    const raw = this.rawBraced(command);
    if (typeof raw !== "string") return raw;
    const name = raw.trim();
    const ok = model === undefined ? COLOR_NAME.test(name) || /^#[0-9A-Fa-f]{6}$/.test(name) : model === "HTML" && HEX_COLOR.test(name);
    if (!ok) return this.error("unknown colour " + (model !== undefined ? "[" + model + "]" : "") + name, start, this.pos);
    const color = model === "HTML" ? "#" + name.replace(/^#/, "").toLowerCase() : name;
    if (command === "\\textcolor") {
      const arg = this.parseArg();
      const body = arg.kind === "row" ? arg : this.row([arg]);
      return { kind: "color", command: "textcolor", color, body, id: this.id() };
    }
    return { kind: "color", command: "color", color, body: this.row(this.parseItems()), id: this.id() };
  }

  /** \\overset{a}{b}, \\underset{a}{b}, \\stackrel{a}{b}; an x-arrow takes [under] and {over}. */
  private stack(name: string): MathNode {
    this.take();
    const arrow = STACKS[name]?.arrow;
    if (arrow !== undefined) {
      let under: MathNode | undefined;
      if (this.is(this.peek(), "char", "[")) {
        this.take();
        const items = this.within({ kind: "optarg", missing: "missing ] after the arrow's lower label" });
        const close = this.peek();
        if (this.is(close, "char", "]")) this.take();
        else this.missing(items, "missing ] after the arrow's lower label", close.start);
        under = this.collapse(items);
      }
      const over = this.parseArg();
      const base: MathNode = { kind: "op", op: arrow, cls: "rel", id: this.id() };
      return { kind: "stack", command: name, base, over, ...(under ? { under } : {}), id: this.id() };
    }
    const first = this.parseArg();
    const base = this.parseArg();
    const place = name === "underset" ? { under: first } : { over: first };
    return { kind: "stack", command: name, base, ...place, id: this.id() };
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

  /**
   * A left brace whose closer never comes, over an array or other grid: the brace of cases, as course text writes
   * f(x)=\\left\\{\\begin{array}…\\end{array} or \\{\\begin{array}…\\end{array} with no \\right. It is read as
   * \\left\\{ … \\right. and so written back.
   */
  private casesBrace(left: string, items: readonly MathNode[], next: Tok): boolean {
    if (left !== "\\{" || this.isStoredError(next)) return false;
    const first = items.find((item) => item.kind !== "space");
    return first !== undefined && (first.kind === "matrix" || first.kind === "align");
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
    } else if (this.casesBrace(left, items, t)) {
      return { kind: "fenced", left, right: ".", sized: true, body: this.row(items), id: this.id() };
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
    if (positional && isOperand(lastSolid(items))) {
      const role = this.barRole();
      if (role !== "divides" || this.laterBars(t.start) % 2 === 0) {
        this.take();
        const next = this.peek();
        const at = role === "divides" && next.kind === "char" && (next.value === "_" || next.value === "^");
        return { kind: "op", op: "\\mid", cls: "rel", role: at ? "at" : role, id: this.id() };
      }
    }
    return this.barFence();
  }

  /** What a separating bar means here, from the innermost container. */
  private barRole(): BarRole {
    const c = this.closers.at(-1);
    if (c && (c.kind === "plain" || c.kind === "right")) {
      if (c.left === "\\{" || c.left === "\\langle") return "set";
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
    const d = t.kind === "eof" ? undefined : sizedDelim(t.value);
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
    } else if (this.casesBrace(left, items, t)) {
      right = ".";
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

  private text(name: string): MathNode {
    const start = this.take().start;
    const raw = this.rawBraced(this.src.slice(start, this.pos));
    if (typeof raw !== "string") return raw;
    const command = name === "text" ? undefined : name;
    const words = (text: string): TextNode => ({ kind: "text", text, ...(command !== undefined ? { command } : {}), id: this.id() });
    // Maths inside the text, as "\mbox{if $x<-1$}" in a cases environment: the $…$ parts are maths again.
    const parts = textMathParts(raw);
    if (parts === null) return words(raw);
    const items: MathNode[] = [];
    for (const part of parts) {
      if (!part.math) {
        if (part.text !== "") items.push(words(part.text));
        continue;
      }
      const inner = new Parser(part.text, this.options);
      inner.ids = this.ids;
      inner.depth = this.depth + 1;
      const tree = inner.parseTop();
      this.ids = inner.ids;
      // A formula inside the text that does not read stays the text it was.
      if (inner.errors.length > 0) return words(raw);
      items.push(tree);
    }
    return this.row(items);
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
    if (ENV_ARGUMENT.has(env)) {
      const spec = this.rawBraced("\\begin{" + env + "}");
      if (typeof spec !== "string") return spec;
      columns = spec.trim();
      const array = env === "array" || env === "subarray";
      if (array && !/^[lcr|\s]*$/.test(columns)) specError = "array columns may use only l, c, r and |";
      if (!array && !/^[0-9]+$/.test(columns)) specError = env + " takes a number of column pairs";
    }
    const rows: RowNode[][] = [[]];
    const hlines: number[] = [];
    const ruled = MATRIX_ENVS.has(env as MatrixEnv);
    let ended = false;
    this.closers.push({ kind: "cell" });
    try {
      for (;;) {
        while (ruled && rows.at(-1)?.length === 0 && (this.is(this.peek(), "cmd", "\\hline") || this.is(this.peek(), "cmd", "\\hdashline"))) {
          this.take();
          if (hlines.at(-1) !== rows.length - 1) hlines.push(rows.length - 1);
        }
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
      return {
        kind: "matrix", env: env as MatrixEnv, ...(columns !== undefined ? { columns } : {}),
        ...(hlines.length > 0 ? { hlines } : {}), rows, id: this.id(),
      };
    }
    if (ALIGN_ENVS.has(env as AlignEnv)) {
      return { kind: "align", env: env as AlignEnv, ...(columns !== undefined ? { columns } : {}), rows, id: this.id() };
    }
    return whole("unknown environment " + env);
  }
}

