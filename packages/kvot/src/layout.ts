/** Lay a tree out as positioned boxes on a baseline. Units are em; x grows right, y grows down, the formula baseline is y = 0. */
import type { GlyphFont, GlyphSource, MathStyle } from "./glyphs.ts";
import {
  ACCENTS, BIG_OPS, LIMIT_FUNCS, MATRIX_DELIMS, SYMBOLS, delimGlyph, funcText, isGreek, opInfo, spaceWidth,
} from "./symbols.ts";
import { cssColor } from "./color.ts";
import type { AccentNode, BigOpNode, FontStyle, MathNode, MatrixNode, AlignNode, RowNode, StackNode } from "./tree.ts";

export type PlacedKind = "glyph" | "rule" | "radical" | "delimiter";

/**
 * One drawn thing. Its baseline is at (x, y); it covers x .. x + width and y - height .. y + depth.
 * Sizes are final, already multiplied by scale; scale tells a renderer the size of the style it sits in.
 */
export interface PlacedItem {
  readonly kind: PlacedKind;
  readonly symbol?: string;
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly nodeId: string;
  /**
   * The outline of a stretched delimiter or a wide accent (a brace, an arrow, a wide hat, a strike), as SVG path data
   * in em with its origin at (x, y) and y growing down, to be stroked with width stroke. A renderer that draws it
   * needs no font glyph at that size; one that does not can draw symbol stretched to the item's box.
   */
  readonly path?: string;
  readonly stroke?: number;
  /** A CSS colour such as "#d00000", from \color or \textcolor; absent means the text colour. */
  readonly color?: string;
}

export interface MathLayout {
  readonly items: readonly PlacedItem[];
  readonly width: number;
  /** Above the baseline. */
  readonly height: number;
  /** Below the baseline. */
  readonly depth: number;
}

export interface LayoutOptions {
  readonly glyphs: GlyphSource;
  /** Display style: big operators get limits above and below, fractions stay large. */
  readonly display?: boolean;
}

export function layoutMath(tree: MathNode, options: LayoutOptions): MathLayout {
  const box = new Layouter(options.glyphs).node(tree, { style: options.display ? "display" : "text" }, "0");
  return { items: box.items, width: box.width, height: box.height, depth: box.depth };
}

interface Box { width: number; height: number; depth: number; items: PlacedItem[] }
interface Ctx { readonly style: MathStyle; readonly font?: GlyphFont }

const SCALE: Record<MathStyle, number> = { display: 1, text: 1, script: 0.7, scriptscript: 0.5 };
const AXIS = 0.25;
const RULE = 0.04;
/** The height of an x: accents made for a lowercase letter are raised by what a body stands above it. */
const X_HEIGHT = 0.44;
const FONT_OF: Record<FontStyle, GlyphFont> = {
  mathrm: "upright", mathbf: "bold", mathit: "italic", mathbb: "double-struck", mathcal: "script", mathsf: "sans",
  mathfrak: "fraktur", mathscr: "script", boldsymbol: "bold-italic", mathtt: "monospace",
};
const TEXT_FONT: Readonly<Record<string, GlyphFont>> = {
  textbf: "bold", textit: "italic", emph: "italic", textsf: "sans", texttt: "monospace",
};

const scriptStyle = (s: MathStyle): MathStyle => (s === "display" || s === "text" ? "script" : "scriptscript");
const fracStyle = (s: MathStyle): MathStyle => (s === "display" ? "text" : s === "text" ? "script" : "scriptscript");
const roomy = (s: MathStyle): boolean => s === "display" || s === "text";

/** The space, in em at the style's scale, between a base and its superscript, and inside a root's sign. */
const SCRIPT_KERN = 0.05;

function empty(): Box {
  return { width: 0, height: 0, depth: 0, items: [] };
}

/** Put a box's items into another at an offset. */
function put(into: Box, box: Box, dx: number, dy: number): void {
  for (const it of box.items) into.items.push({ ...it, x: it.x + dx, y: it.y + dy });
  into.height = Math.max(into.height, box.height - dy);
  into.depth = Math.max(into.depth, box.depth + dy);
}

/** Boxes side by side; a number is a kern. */
function hbox(parts: readonly (Box | number)[]): Box {
  const out = empty();
  let x = 0;
  for (const p of parts) {
    if (typeof p === "number") x += p;
    else {
      put(out, p, x, 0);
      x += p.width;
    }
  }
  out.width = x;
  return out;
}

function kern(width: number): Box {
  return { width, height: 0, depth: 0, items: [] };
}

function shifted(box: Box, dy: number): Box {
  const out = empty();
  put(out, box, 0, dy);
  out.width = box.width;
  out.height = box.height - dy;
  out.depth = box.depth + dy;
  return out;
}

/** A rule from (x, top) to (x + width, bottom), as an item whose baseline is its middle. */
function ruleItem(x: number, top: number, width: number, bottom: number, scale: number, nodeId: string): PlacedItem {
  const mid = (top + bottom) / 2;
  return { kind: "rule", x, y: mid, scale, width, height: mid - top, depth: bottom - mid, nodeId };
}

/** An error is drawn as its source, "?" when empty, cut to ERROR_GLYPHS characters with an ellipsis. */
export const ERROR_GLYPHS = 24;

function errorText(source: string): string {
  if (source === "") return "?";
  const chars = Array.from(source);
  return chars.length <= ERROR_GLYPHS ? source : chars.slice(0, ERROR_GLYPHS).join("") + "…";
}

type ColumnAlign = "l" | "c" | "r";

/** An array spec read into column alignments and the number of rules at each column boundary (0 is the left edge). */
function readColumns(columns: string | undefined): { aligns: ColumnAlign[]; rules: number[] } {
  const aligns: ColumnAlign[] = [];
  const rules: number[] = [0];
  for (const c of Array.from(columns ?? "")) {
    if (c === "l" || c === "c" || c === "r") {
      aligns.push(c);
      rules.push(0);
    } else if (c === "|") rules[rules.length - 1] = (rules[rules.length - 1] ?? 0) + 1;
  }
  return { aligns, rules };
}

/** How a grid sets its cells: style, alignment of each cell, gaps, and rules. */
interface GridSpec {
  readonly style: MathStyle;
  readonly align: (row: number, col: number, cols: number, rows: number) => ColumnAlign;
  /** The gap after column j, before scaling. */
  readonly colGap: (j: number) => number;
  readonly rowGap: number;
  /** A cell after an alignment point starts as if an ordinary item stood before it, so = there is spaced. */
  readonly leadingOrd: (j: number) => boolean;
  readonly rules?: readonly number[];
  readonly hlines?: readonly number[];
  /** Pad on both sides, so a rule at the edge does not touch a cell. */
  readonly pad?: number;
}

type Spacing = "ord" | "bin" | "rel" | "punct" | "op" | "open";

const isAtBar = (n: MathNode): boolean => n.kind === "op" && n.role === "at";

function classOf(n: MathNode): Spacing {
  if (n.kind === "op") return n.cls === "postfix" || isAtBar(n) ? "ord" : n.cls;
  if (n.kind === "func" || n.kind === "bigop") return "op";
  if (n.kind === "scripts") return isAtBar(n.base) ? "ord" : classOf(n.base) === "op" ? "op" : "ord";
  if (n.kind === "stack") return classOf(n.base);
  if (n.kind === "fenced") return "open";
  return "ord";
}

/** A number to three places, for path data. */
const f = (n: number): string => String(Math.round(n * 1000) / 1000);

/**
 * A delimiter's outline in a box of width w from top (negative, above the baseline) to bottom; undefined when it has
 * no drawn shape here, so the glyph stands alone.
 */
function delimPath(glyph: string, w: number, top: number, bottom: number): string | undefined {
  const mid = (top + bottom) / 2;
  const h = bottom - top;
  const r = Math.min(0.12 * h, 0.3);
  const mirror = (x: number): number => w - x;
  const brace = (x: (v: number) => number): string =>
    "M" + f(x(0.8 * w)) + " " + f(top) + "Q" + f(x(0.45 * w)) + " " + f(top) + " " + f(x(0.45 * w)) + " " + f(top + r) +
    "L" + f(x(0.45 * w)) + " " + f(mid - r) + "Q" + f(x(0.45 * w)) + " " + f(mid) + " " + f(x(0.15 * w)) + " " + f(mid) +
    "Q" + f(x(0.45 * w)) + " " + f(mid) + " " + f(x(0.45 * w)) + " " + f(mid + r) + "L" + f(x(0.45 * w)) + " " + f(bottom - r) +
    "Q" + f(x(0.45 * w)) + " " + f(bottom) + " " + f(x(0.8 * w)) + " " + f(bottom);
  const id = (x: number): number => x;
  const line = (x1: number, y1: number, x2: number, y2: number): string => "M" + f(x1) + " " + f(y1) + "L" + f(x2) + " " + f(y2);
  const head = (x: number, tip: number, dir: 1 | -1): string => {
    const a = Math.min(0.3 * w, 0.2);
    return "M" + f(x - a) + " " + f(tip + dir * a) + "L" + f(x) + " " + f(tip) + "L" + f(x + a) + " " + f(tip + dir * a);
  };
  switch (glyph) {
    case "(": case "⟮": return "M" + f(0.8 * w) + " " + f(top) + "Q" + f(0.05 * w) + " " + f(mid) + " " + f(0.8 * w) + " " + f(bottom);
    case ")": case "⟯": return "M" + f(0.2 * w) + " " + f(top) + "Q" + f(0.95 * w) + " " + f(mid) + " " + f(0.2 * w) + " " + f(bottom);
    case "[": return "M" + f(0.75 * w) + " " + f(top) + "L" + f(0.3 * w) + " " + f(top) + "L" + f(0.3 * w) + " " + f(bottom) + "L" + f(0.75 * w) + " " + f(bottom);
    case "]": return "M" + f(0.25 * w) + " " + f(top) + "L" + f(0.7 * w) + " " + f(top) + "L" + f(0.7 * w) + " " + f(bottom) + "L" + f(0.25 * w) + " " + f(bottom);
    case "⟦": return delimPath("[", w, top, bottom) + line(0.5 * w, top, 0.5 * w, bottom);
    case "⟧": return delimPath("]", w, top, bottom) + line(0.5 * w, top, 0.5 * w, bottom);
    case "{": return brace(id);
    case "}": return brace(mirror);
    case "|": return line(w / 2, top, w / 2, bottom);
    case "‖": return line(0.35 * w, top, 0.35 * w, bottom) + line(0.65 * w, top, 0.65 * w, bottom);
    case "⟨": return "M" + f(0.8 * w) + " " + f(top) + "L" + f(0.2 * w) + " " + f(mid) + "L" + f(0.8 * w) + " " + f(bottom);
    case "⟩": return "M" + f(0.2 * w) + " " + f(top) + "L" + f(0.8 * w) + " " + f(mid) + "L" + f(0.2 * w) + " " + f(bottom);
    case "⌊": return "M" + f(0.3 * w) + " " + f(top) + "L" + f(0.3 * w) + " " + f(bottom) + "L" + f(0.8 * w) + " " + f(bottom);
    case "⌋": return "M" + f(0.7 * w) + " " + f(top) + "L" + f(0.7 * w) + " " + f(bottom) + "L" + f(0.2 * w) + " " + f(bottom);
    case "⌈": return "M" + f(0.3 * w) + " " + f(bottom) + "L" + f(0.3 * w) + " " + f(top) + "L" + f(0.8 * w) + " " + f(top);
    case "⌉": return "M" + f(0.7 * w) + " " + f(bottom) + "L" + f(0.7 * w) + " " + f(top) + "L" + f(0.2 * w) + " " + f(top);
    case "/": return line(0.9 * w, top, 0.1 * w, bottom);
    case "\\": return line(0.1 * w, top, 0.9 * w, bottom);
    case "↑": return line(w / 2, bottom, w / 2, top) + head(w / 2, top, 1);
    case "↓": return line(w / 2, top, w / 2, bottom) + head(w / 2, bottom, -1);
    case "↕": return line(w / 2, top, w / 2, bottom) + head(w / 2, top, 1) + head(w / 2, bottom, -1);
    case "⇑": return line(0.35 * w, bottom, 0.35 * w, top) + line(0.65 * w, bottom, 0.65 * w, top) + head(w / 2, top, 1);
    case "⇓": return line(0.35 * w, top, 0.35 * w, bottom) + line(0.65 * w, top, 0.65 * w, bottom) + head(w / 2, bottom, -1);
    case "⇕": return line(0.35 * w, top, 0.35 * w, bottom) + line(0.65 * w, top, 0.65 * w, bottom) + head(w / 2, top, 1) + head(w / 2, bottom, -1);
    default: return undefined;
  }
}

/** A wide accent's outline across width w, in a band from top (above) to bottom; under is drawn the other way up. */
function widePath(glyph: string, w: number, top: number, bottom: number): string {
  const mid = (top + bottom) / 2;
  const r = Math.min(0.12, w / 6);
  const a = Math.min(0.15, w / 3);
  const arrowRight = "M" + f(w - a) + " " + f(mid - a * 0.7) + "L" + f(w) + " " + f(mid) + "L" + f(w - a) + " " + f(mid + a * 0.7);
  const arrowLeft = "M" + f(a) + " " + f(mid - a * 0.7) + "L0 " + f(mid) + "L" + f(a) + " " + f(mid + a * 0.7);
  const shaft = "M0 " + f(mid) + "L" + f(w) + " " + f(mid);
  const brace = (tips: number, point: number): string => {
    const c = (tips + point) / 2;
    return "M0 " + f(tips) + "Q0 " + f(c) + " " + f(r) + " " + f(c) + "L" + f(w / 2 - r) + " " + f(c) +
      "Q" + f(w / 2) + " " + f(c) + " " + f(w / 2) + " " + f(point) + "Q" + f(w / 2) + " " + f(c) + " " + f(w / 2 + r) + " " + f(c) +
      "L" + f(w - r) + " " + f(c) + "Q" + f(w) + " " + f(c) + " " + f(w) + " " + f(tips);
  };
  switch (glyph) {
    case "→": return shaft + arrowRight;
    case "←": return shaft + arrowLeft;
    case "↔": return shaft + arrowRight + arrowLeft;
    case "⇒": return "M0 " + f(mid - a / 3) + "L" + f(w - a / 2) + " " + f(mid - a / 3) + "M0 " + f(mid + a / 3) + "L" + f(w - a / 2) + " " + f(mid + a / 3) + arrowRight;
    case "⇐": return "M" + f(a / 2) + " " + f(mid - a / 3) + "L" + f(w) + " " + f(mid - a / 3) + "M" + f(a / 2) + " " + f(mid + a / 3) + "L" + f(w) + " " + f(mid + a / 3) + arrowLeft;
    case "⇔": return "M" + f(a / 2) + " " + f(mid - a / 3) + "L" + f(w - a / 2) + " " + f(mid - a / 3) + "M" + f(a / 2) + " " + f(mid + a / 3) + "L" + f(w - a / 2) + " " + f(mid + a / 3) + arrowRight + arrowLeft;
    case "↦": return shaft + arrowRight + "M0 " + f(mid - a * 0.7) + "L0 " + f(mid + a * 0.7);
    case "⏞": return brace(bottom, top);
    case "⏟": return brace(top, bottom);
    case "⏜": return "M0 " + f(bottom) + "Q" + f(w / 2) + " " + f(top - (bottom - top)) + " " + f(w) + " " + f(bottom);
    case "⏝": return "M0 " + f(top) + "Q" + f(w / 2) + " " + f(bottom + (bottom - top)) + " " + f(w) + " " + f(top);
    case "ˆ": return "M0 " + f(bottom) + "L" + f(w / 2) + " " + f(top) + "L" + f(w) + " " + f(bottom);
    case "ˇ": return "M0 " + f(top) + "L" + f(w / 2) + " " + f(bottom) + "L" + f(w) + " " + f(top);
    case "˜": return "M0 " + f(bottom) + "C" + f(w / 4) + " " + f(top) + " " + f(w / 4) + " " + f(top) + " " + f(w / 2) + " " + f(mid) +
      "C" + f((3 * w) / 4) + " " + f(bottom) + " " + f((3 * w) / 4) + " " + f(bottom) + " " + f(w) + " " + f(top);
    default: return shaft;
  }
}

/** The arrows an x-arrow draws, by its operator's glyph; any other glyph is drawn as a right arrow. */
const WIDE_ARROWS = new Set(["→", "←", "↔", "⇒", "⇐", "⇔", "↦"]);

class Layouter {
  constructor(private readonly glyphs: GlyphSource) {}

  node(n: MathNode, ctx: Ctx, path: string): Box {
    const id = n.id ?? path;
    const s = SCALE[ctx.style];
    switch (n.kind) {
      case "row": return this.row(n.items, ctx, path, false);
      case "group": return this.row(n.body.items, ctx, path + ".0", false);
      case "number": return this.run(n.value, ctx.font && ctx.font !== "italic" ? ctx.font : "upright", ctx, id);
      case "ident": return this.run(n.name, ctx.font ?? "italic", ctx, id);
      case "symbol": {
        const glyph = SYMBOLS[n.name] ?? n.name;
        const lower = isGreek(n.name) && n.name[0] === n.name[0]?.toLowerCase();
        return this.run(glyph, lower ? ctx.font ?? "italic" : ctx.font ?? "upright", ctx, id);
      }
      case "op": return this.run(opInfo(n.op)?.glyph ?? n.op, "upright", ctx, id);
      case "func": return this.run(funcText(n.name), "upright", ctx, id);
      case "text": return this.run(n.text, TEXT_FONT[n.command ?? ""] ?? "upright", ctx, id);
      case "error": return this.run(errorText(n.source), "upright", ctx, id);
      case "space": return kern(spaceWidth(n.command) * s);
      case "styled": return this.node(n.body, { ...ctx, font: FONT_OF[n.font] }, path + ".0");
      case "scripts": return this.scripts(n.base, n.sub, n.sup, n.primes ?? 0, ctx, path, id);
      case "frac": return this.frac(n.num, n.den, n.style, ctx, path, id, true);
      case "binom": {
        const inner = this.frac(n.top, n.bottom, n.style === "binom" ? "frac" : n.style === "dbinom" ? "dfrac" : "tfrac", ctx, path, id, false);
        return this.fence(inner, "(", ")", true, ctx, id);
      }
      case "sqrt": return this.sqrt(n.body, n.index, ctx, path, id);
      case "bigop": return this.bigop(n, ctx, path, id);
      case "fenced": {
        const body = this.row(n.body.items, ctx, path + ".0", false);
        return this.fence(body, n.left, n.right, n.sized, ctx, id);
      }
      case "matrix": return this.matrix(n, ctx, path, id);
      case "align": return this.align(n, ctx, path, id);
      case "accent": return this.accent(n, ctx, path, id);
      case "stack": return this.stack(n, ctx, path, id);
      case "color": {
        const body = this.row(n.body.items, ctx, path + ".0", false);
        const color = cssColor(n.color);
        if (color !== undefined) body.items = body.items.map((it) => (it.color === undefined ? { ...it, color } : it));
        return body;
      }
      case "tag": return this.run(n.starred ? n.text : "(" + n.text + ")", "upright", ctx, id);
    }
  }

  private glyph(symbol: string, font: GlyphFont, ctx: Ctx, id: string): Box {
    const s = SCALE[ctx.style];
    const m = this.glyphs.measure(symbol, { font, size: ctx.style });
    const width = (m.width + (font === "italic" ? m.italic ?? 0 : 0)) * s;
    const item: PlacedItem = { kind: "glyph", symbol, x: 0, y: 0, scale: s, width, height: m.height * s, depth: m.depth * s, nodeId: id };
    return { width, height: item.height, depth: item.depth, items: [item] };
  }

  /** One glyph per character, so a handwriting source can draw each. */
  private run(text: string, font: GlyphFont, ctx: Ctx, id: string): Box {
    return hbox(Array.from(text).map((c) => this.glyph(c, font, ctx, id)));
  }

  private row(items: readonly MathNode[], ctx: Ctx, path: string, leadingOrd: boolean): Box {
    const s = SCALE[ctx.style];
    const parts: (Box | number)[] = [];
    const classes = items.map(classOf);
    let last: Box | undefined;
    items.forEach((item, i) => {
      const cls = classes[i];
      const prev = i > 0 ? classes[i - 1] : leadingOrd ? "ord" : undefined;
      const next = classes[i + 1];
      const binary = cls === "bin" && prev !== undefined && prev !== "bin" && prev !== "rel" && prev !== "punct" &&
        next !== undefined && next !== "rel" && next !== "punct" && next !== "bin";
      let before = 0;
      let after = 0;
      if (roomy(ctx.style)) {
        if (binary) before = after = (4 / 18) * s;
        if (cls === "rel") {
          before = prev !== undefined ? (5 / 18) * s : 0;
          after = next !== undefined ? (5 / 18) * s : 0;
        }
        if (cls === "punct" && next !== undefined) after = (3 / 18) * s;
      }
      if (cls === "op" && (next === "ord" || next === "op")) after = (3 / 18) * s;
      const box = this.evaluationBar(item, last, ctx, path + "." + i) ?? this.node(item, ctx, path + "." + i);
      parts.push(before, box, after);
      if (item.kind !== "space") last = box;
    });
    return hbox(parts);
  }

  /** The bar of F(x) |_a^b, as tall as what it evaluates, with its bounds beside it. */
  private evaluationBar(item: MathNode, before: Box | undefined, ctx: Ctx, path: string): Box | undefined {
    if (item.kind !== "scripts" || !isAtBar(item.base)) return undefined;
    const id = item.base.id ?? item.id ?? path;
    const bar = this.delim("|", ctx, id, before);
    return this.attach(bar, item.sub, item.sup, 0, ctx, path, item.id ?? path);
  }

  /** Scripts beside a base; under and over it for a brace's label, \operatorname*, and \max and kin in display. */
  private scripts(baseNode: MathNode, sub: MathNode | undefined, sup: MathNode | undefined, primes: number, ctx: Ctx, path: string, id: string): Box {
    const base = this.node(baseNode, ctx, path + ".0");
    const brace = baseNode.kind === "accent" && (baseNode.name === "underbrace" || baseNode.name === "overbrace" ||
      baseNode.name === "underparen" || baseNode.name === "overparen");
    const limits = baseNode.kind === "func" && ctx.style === "display" && (baseNode.limits === true || (!baseNode.custom && LIMIT_FUNCS.has(baseNode.name)));
    if ((brace || limits) && primes === 0) return this.underOver(base, sub, sup, ctx, path);
    return this.attach(base, sub, sup, primes, ctx, path, id);
  }

  private attach(base: Box, sub: MathNode | undefined, sup: MathNode | undefined, primes: number, ctx: Ctx, path: string, id: string): Box {
    const s = SCALE[ctx.style];
    const sctx: Ctx = { ...ctx, style: scriptStyle(ctx.style) };
    let supBox = sup ? this.node(sup, sctx, path + ".sup") : undefined;
    if (primes > 0) {
      const p = this.run("′".repeat(primes), "upright", sctx, id);
      supBox = supBox ? hbox([p, supBox]) : p;
    }
    const subBox = sub ? this.node(sub, sctx, path + ".sub") : undefined;
    const out = empty();
    put(out, base, 0, 0);
    const supShift = supBox ? Math.max(ctx.style === "display" ? 0.41 * s : 0.36 * s, base.height - 0.25 * s, supBox.depth + 0.11 * s) : 0;
    let subShift = subBox ? Math.max(0.15 * s, base.depth + 0.05 * s, subBox.height - 0.36 * s) : 0;
    if (supBox && subBox) {
      subShift = Math.max(subShift, 0.25 * s);
      const gap = supShift - supBox.depth - (subBox.height - subShift);
      if (gap < 4 * RULE * s) subShift += 4 * RULE * s - gap;
    }
    // A superscript or a prime starts a hair past its base, so it never touches the base's last stroke.
    const supX = base.width + SCRIPT_KERN * s;
    if (supBox) put(out, supBox, supX, -supShift);
    if (subBox) put(out, subBox, base.width, subShift);
    out.width = Math.max(supBox ? supX + supBox.width : 0, base.width + (subBox?.width ?? 0)) + 0.05 * s;
    return out;
  }

  /** A box with things centred under and over it, in script style. */
  private underOver(op: Box, lower: MathNode | undefined, upper: MathNode | undefined, ctx: Ctx, path: string): Box {
    const s = SCALE[ctx.style];
    const sctx: Ctx = { ...ctx, style: scriptStyle(ctx.style) };
    const lo = lower ? this.node(lower, sctx, path + ".lower") : undefined;
    const hi = upper ? this.node(upper, sctx, path + ".upper") : undefined;
    const width = Math.max(op.width, lo?.width ?? 0, hi?.width ?? 0);
    const gap = 0.1 * s;
    const out = empty();
    put(out, op, (width - op.width) / 2, 0);
    if (hi) put(out, hi, (width - hi.width) / 2, -(op.height + gap + hi.depth));
    if (lo) put(out, lo, (width - lo.width) / 2, op.depth + gap + lo.height);
    out.width = width;
    return out;
  }

  private frac(num: MathNode, den: MathNode, kind: string, ctx: Ctx, path: string, id: string, rule: boolean): Box {
    const display = kind === "dfrac" || kind === "cfrac";
    const parent: MathStyle = display ? "display" : kind === "tfrac" && ctx.style === "display" ? "text" : ctx.style;
    const s = SCALE[parent];
    const inner: Ctx = { ...ctx, style: kind === "cfrac" ? "text" : fracStyle(parent) };
    const n = this.node(num, inner, path + ".num");
    const d = this.node(den, inner, path + ".den");
    const t = RULE * s;
    const a = AXIS * s;
    const gap = (parent === "display" ? 3 * t : t) + (rule ? 0 : 2 * t);
    const up = Math.max((parent === "display" ? 0.68 : 0.39) * s, a + t / 2 + gap + n.depth);
    const down = Math.max((parent === "display" ? 0.69 : 0.35) * s, d.height + gap + t / 2 - a);
    const pad = (rule ? 0.12 : 0.02) * s;
    const width = Math.max(n.width, d.width) + 2 * pad;
    const out = empty();
    put(out, n, (width - n.width) / 2, -up);
    put(out, d, (width - d.width) / 2, down);
    if (rule) out.items.push({ kind: "rule", x: 0, y: -a, scale: s, width, height: t / 2, depth: t / 2, nodeId: id });
    out.width = width;
    return out;
  }

  private sqrt(body: MathNode, index: MathNode | undefined, ctx: Ctx, path: string, id: string): Box {
    const s = SCALE[ctx.style];
    const b = this.node(body, ctx, path + ".body");
    const t = RULE * s;
    const gap = (ctx.style === "display" ? 0.15 : 0.1) * s;
    const m = this.glyphs.measure("√", { font: "upright", size: ctx.style });
    const signW = m.width * s;
    const height = Math.max(b.height + gap + t, m.height * s);
    const depth = Math.max(b.depth, m.depth * s);
    const out = empty();
    let x = 0;
    if (index) {
      const ix = this.node(index, { ...ctx, style: "scriptscript" }, path + ".index");
      const lift = 0.6 * (height + depth) - depth;
      put(out, ix, 0.1 * s, -(lift + ix.depth));
      x = Math.max(0, ix.width + 0.1 * s - 0.55 * signW);
    }
    out.items.push({ kind: "radical", symbol: "√", x, y: 0, scale: s, width: signW, height, depth, nodeId: id });
    // The body starts a little past the sign's rising stroke, and the bar runs a little past the body's end.
    const inset = SCRIPT_KERN * s;
    put(out, b, x + signW + inset, 0);
    out.items.push({ kind: "rule", x: x + signW, y: -(height - t / 2), scale: s, width: inset + b.width + 0.08 * s, height: t / 2, depth: t / 2, nodeId: id });
    out.height = Math.max(out.height, height);
    out.depth = Math.max(out.depth, depth);
    out.width = x + signW + inset + b.width + 0.08 * s;
    return out;
  }

  private bigop(n: BigOpNode, ctx: Ctx, path: string, id: string): Box {
    const s = SCALE[ctx.style];
    const info = BIG_OPS[n.name] ?? { glyph: n.name, textual: true, integral: false };
    const display = ctx.style === "display";
    let op: Box;
    if (info.textual) op = this.run(info.glyph, "upright", ctx, id);
    else {
      const grow = display ? 1.4 : 1;
      const m = this.glyphs.measure(info.glyph, { font: "upright", size: ctx.style });
      const k = s * grow;
      const h = m.height * k;
      const d = m.depth * k;
      const item: PlacedItem = { kind: "glyph", symbol: info.glyph, x: 0, y: 0, scale: k, width: m.width * k, height: h, depth: d, nodeId: id };
      op = shifted({ width: item.width, height: h, depth: d, items: [item] }, (h - d) / 2 - AXIS * s);
    }
    if (!(display && !info.integral)) return n.lower || n.upper ? this.attach(op, n.lower, n.upper, 0, ctx, path, id) : op;
    return this.underOver(op, n.lower, n.upper, ctx, path);
  }

  private delim(symbol: string, ctx: Ctx, id: string, target: Box | undefined): Box {
    const s = SCALE[ctx.style];
    const glyph = delimGlyph(symbol) ?? symbol;
    if (glyph === "") return kern(0.12 * s);
    const m = this.glyphs.measure(glyph, { font: "upright", size: ctx.style });
    let height = m.height * s;
    let depth = m.depth * s;
    if (target) {
      const a = AXIS * s;
      const extent = Math.max(target.height - a, target.depth + a) + 0.05 * s;
      height = Math.max(height, a + extent);
      depth = Math.max(depth, extent - a);
    }
    const width = m.width * s;
    const natural = (m.height + m.depth) * s;
    const stretched = height + depth > natural * 1.15 + 1e-9;
    const shape = stretched ? delimPath(glyph, width, -height, depth) : undefined;
    const item: PlacedItem = {
      kind: "delimiter", symbol: glyph, x: 0, y: 0, scale: s, width, height, depth, nodeId: id,
      ...(shape !== undefined ? { path: shape, stroke: RULE * s * 1.5 } : {}),
    };
    return { width, height, depth, items: [item] };
  }

  private fence(body: Box, left: string, right: string, sized: boolean, ctx: Ctx, id: string): Box {
    const target = sized ? body : undefined;
    const parts: Box[] = [];
    if (left !== "" ) parts.push(this.delim(left, ctx, id, target));
    parts.push(body);
    if (right !== "") parts.push(this.delim(right, ctx, id, target));
    return hbox(parts);
  }

  private accent(n: AccentNode, ctx: Ctx, path: string, id: string): Box {
    const s = SCALE[ctx.style];
    const info = ACCENTS[n.name] ?? { glyph: "?", place: "over", stretch: false };
    const body = this.node(n.body, ctx, path + ".0");
    const t = RULE * s;
    const out = empty();
    if (info.place === "none") {
      const width = n.name === "vphantom" ? 0 : body.width;
      const tall = n.name !== "hphantom";
      return { width, height: tall ? body.height : 0, depth: tall ? body.depth : 0, items: [] };
    }
    if (info.place === "box") {
      const p = 0.15 * s;
      put(out, body, p + t, 0);
      const top = -(body.height + p);
      const bottom = body.depth + p;
      const w = body.width + 2 * p + 2 * t;
      out.items.push(
        ruleItem(0, top - t, w, top, s, id), ruleItem(0, bottom, w, bottom + t, s, id),
        ruleItem(0, top, t, bottom, s, id), ruleItem(w - t, top, t, bottom, s, id),
      );
      out.width = w;
      out.height = Math.max(out.height, -top + t);
      out.depth = Math.max(out.depth, bottom + t);
      return out;
    }
    put(out, body, 0, 0);
    out.width = body.width;
    if (info.place === "strike") {
      const top = -body.height;
      const bottom = body.depth;
      const w = body.width;
      const shape = (n.name === "bcancel" ? "" : "M0 " + f(bottom) + "L" + f(w) + " " + f(top)) +
        (n.name === "cancel" ? "" : "M0 " + f(top) + "L" + f(w) + " " + f(bottom));
      out.items.push({ kind: "delimiter", symbol: info.glyph, x: 0, y: 0, scale: s, width: w, height: body.height, depth: body.depth, nodeId: id, path: shape, stroke: t });
      return out;
    }
    const gap = 0.08 * s;
    const over = info.place === "over";
    if (n.name === "overline" || n.name === "underline") {
      const y = over ? -(body.height + gap + t) : body.depth + gap;
      out.items.push(ruleItem(0, y, body.width, y + t, s, id));
      if (over) out.height = Math.max(out.height, body.height + gap + t);
      else out.depth = Math.max(out.depth, body.depth + gap + t);
      return out;
    }
    if (info.stretch) {
      const band = (n.name.includes("brace") ? 0.22 : n.name.includes("arrow") ? 0.2 : 0.16) * s;
      const w = Math.max(body.width, 0.4 * s);
      const top = over ? -(body.height + gap + band) : body.depth + gap;
      const bottom = top + band;
      const shape = widePath(info.glyph, w, 0, band);
      out.items.push({ kind: "delimiter", symbol: info.glyph, x: (body.width - w) / 2, y: top, scale: s, width: w, height: 0, depth: band, nodeId: id, path: shape, stroke: t });
      if (over) out.height = Math.max(out.height, -top);
      else out.depth = Math.max(out.depth, bottom);
      out.width = Math.max(out.width, w);
      return out;
    }
    const small = info.glyph === "→" || info.glyph === "⋯";
    const actx: Ctx = { ...ctx, style: small ? scriptStyle(ctx.style) : ctx.style };
    const mark = this.glyph(info.glyph, "upright", actx, id);
    const skew = n.body.kind === "ident" || (n.body.kind === "symbol" && isGreek(n.body.name)) ? 0.05 * s : 0;
    const dy = small ? -(body.height + gap + mark.depth) : -Math.max(0, body.height - X_HEIGHT * s);
    put(out, mark, (body.width - mark.width) / 2 + skew, dy);
    out.width = Math.max(body.width, mark.width);
    return out;
  }

  private stack(n: StackNode, ctx: Ctx, path: string, id: string): Box {
    const s = SCALE[ctx.style];
    if (!n.command.startsWith("x")) {
      const base = this.node(n.base, ctx, path + ".0");
      return this.underOver(base, n.under, n.over, ctx, path);
    }
    const sctx: Ctx = { ...ctx, style: scriptStyle(ctx.style) };
    const over = n.over ? this.node(n.over, sctx, path + ".over") : undefined;
    const under = n.under ? this.node(n.under, sctx, path + ".under") : undefined;
    const w = Math.max(over?.width ?? 0, under?.width ?? 0, 0.8 * s) + 0.4 * s;
    const glyph = n.base.kind === "op" ? opInfo(n.base.op)?.glyph ?? "→" : "→";
    const band = 0.2 * s;
    const a = AXIS * s;
    const shape = widePath(WIDE_ARROWS.has(glyph) ? glyph : "→", w, 0, band);
    const arrow: Box = {
      width: w, height: a + band / 2, depth: 0,
      items: [{ kind: "delimiter", symbol: glyph, x: 0, y: -a - band / 2, scale: s, width: w, height: 0, depth: band, nodeId: n.base.id ?? id, path: shape, stroke: RULE * s }],
    };
    arrow.depth = Math.max(0, -a + band / 2);
    const out = empty();
    put(out, arrow, 0, 0);
    const gap = 0.1 * s;
    if (over) put(out, over, (w - over.width) / 2, -(arrow.height + gap + over.depth));
    if (under) put(out, under, (w - under.width) / 2, arrow.depth + gap + under.height);
    out.width = w;
    return out;
  }

  private matrix(n: MatrixNode, ctx: Ctx, path: string, id: string): Box {
    const display = ctx.style === "display";
    const { aligns, rules } = readColumns(n.columns);
    let spec: GridSpec;
    const base: GridSpec = {
      style: display ? "text" : ctx.style, align: (_i, j) => aligns[j] ?? "c", colGap: () => 1, rowGap: 0.2,
      leadingOrd: () => false, ...(n.hlines ? { hlines: n.hlines } : {}),
    };
    switch (n.env) {
      case "cases": case "rcases": spec = { ...base, align: () => "l" }; break;
      case "dcases": spec = { ...base, style: ctx.style, align: () => "l" }; break;
      case "smallmatrix": spec = { ...base, style: scriptStyle(ctx.style), colGap: () => 0.5, rowGap: 0.1 }; break;
      case "subarray": spec = { ...base, style: ctx.style, colGap: () => 0.3, rowGap: 0.05 }; break;
      case "array": spec = { ...base, rules, pad: rules.some((r) => r > 0) ? 0.5 : 0 }; break;
      default: spec = base;
    }
    const grid = this.grid(n.rows, ctx, path, spec, id);
    const [l, r] = MATRIX_DELIMS[n.env];
    return l === "." && r === "." ? grid : this.fence(grid, l === "." ? "" : l, r === "." ? "" : r, true, ctx, id);
  }

  /** Lines: aligned pairs set right, left; gather and equation centred; multline first left, last right. */
  private align(n: AlignNode, ctx: Ctx, path: string, id: string): Box {
    const centred = /^(gather|equation)/.test(n.env);
    const multline = n.env.startsWith("multline");
    const pairGap = n.env.startsWith("alignat") || n.env === "alignedat" ? 0 : 1;
    const spec: GridSpec = {
      style: ctx.style,
      align: (i, j, _cols, rows) => (multline ? (rows > 1 && i === 0 ? "l" : rows > 1 && i === rows - 1 ? "r" : "c") : centred ? "c" : j % 2 === 0 ? "r" : "l"),
      colGap: (j) => (centred || multline ? 1 : j % 2 === 1 ? pairGap : 0),
      rowGap: 0.2,
      leadingOrd: (j) => !centred && !multline && j % 2 === 1,
    };
    return this.grid(n.rows, ctx, path, spec, id);
  }

  /**
   * Cells in a grid centred on the math axis. Each row sits on its own baseline, below the deepest cell above it and
   * the tallest cell in it. Rules from an array spec go midway in the column gaps, \hline rules midway between
   * rows. A \tag in a line is set apart at the line's right end.
   */
  private grid(rows: readonly (readonly RowNode[])[], ctx: Ctx, path: string, spec: GridSpec, id: string): Box {
    const cctx: Ctx = { ...ctx, style: spec.style };
    const s = SCALE[spec.style];
    const outer = SCALE[ctx.style];
    const tags: (Box | undefined)[] = [];
    const boxes = rows.map((r, i) => {
      let tag: Box | undefined;
      const cells = r.map((c, j) => {
        const kept = c.items.filter((it) => it.kind !== "tag");
        const t = c.items.find((it) => it.kind === "tag");
        if (t) tag = this.node(t, cctx, path + "." + i + "." + j + ".tag");
        return this.row(kept, cctx, path + "." + i + "." + j, spec.leadingOrd(j));
      });
      tags.push(tag);
      return cells;
    });
    const ncol = Math.max(0, ...boxes.map((r) => r.length));
    const colW = Array.from({ length: ncol }, (_, j) => Math.max(0, ...boxes.map((r) => r[j]?.width ?? 0)));
    const rowH = boxes.map((r) => Math.max(0.7 * s, ...r.map((b) => b.height)));
    const rowD = boxes.map((r) => Math.max(0.3 * s, ...r.map((b) => b.depth)));
    const rowGap = spec.rowGap * s;
    const total = rowH.reduce((acc, h, i) => acc + h + (rowD[i] ?? 0), 0) + rowGap * Math.max(0, rows.length - 1);
    const a = AXIS * outer;
    const pad = (spec.pad ?? 0) * s;
    const out = empty();
    const t = RULE * outer;
    // Where each column starts, and the x of each boundary's middle, for rules.
    const colX: number[] = [];
    let x = pad;
    for (let j = 0; j < ncol; j++) {
      colX.push(x);
      x += (colW[j] ?? 0) + (j < ncol - 1 ? spec.colGap(j) * s : 0);
    }
    const gridWidth = x + pad;
    let y = -a - total / 2;
    const rowTop: number[] = [];
    const baselines: number[] = [];
    boxes.forEach((r, i) => {
      rowTop.push(y);
      y += rowH[i] ?? 0;
      baselines.push(y);
      for (let j = 0; j < r.length; j++) {
        const w = colW[j] ?? 0;
        const b = r[j];
        if (!b) continue;
        const how = spec.align(i, j, ncol, rows.length);
        const dx = how === "r" ? w - b.width : how === "l" ? 0 : (w - b.width) / 2;
        put(out, b, (colX[j] ?? 0) + dx, y);
      }
      y += (rowD[i] ?? 0) + rowGap;
    });
    const top = -a - total / 2;
    const bottom = top + total;
    out.width = gridWidth;
    const rules = spec.rules ?? [];
    rules.forEach((count, k) => {
      if (count <= 0) return;
      const mid = k === 0 ? pad / 2 : k >= ncol ? gridWidth - pad / 2 : (colX[k] ?? 0) - (spec.colGap(k - 1) * s) / 2;
      for (let c = 0; c < count; c++) {
        const rx = mid - ((count - 1) * 2 * t) / 2 + c * 2 * t - t / 2;
        out.items.push(ruleItem(rx, top - rowGap / 2, t, bottom + rowGap / 2, outer, id));
      }
    });
    for (const k of spec.hlines ?? []) {
      const ry = k <= 0 ? top - rowGap / 2 : k >= rows.length ? bottom + rowGap / 2 : (rowTop[k] ?? 0) - rowGap / 2;
      out.items.push(ruleItem(0, ry - t / 2, gridWidth, ry + t / 2, outer, id));
    }
    const hasRules = rules.some((r) => r > 0) || (spec.hlines?.length ?? 0) > 0;
    out.height = Math.max(out.height, a + total / 2 + (hasRules ? rowGap / 2 + t : 0));
    out.depth = Math.max(out.depth, total / 2 - a + (hasRules ? rowGap / 2 + t : 0));
    const tagGap = 2 * outer;
    tags.forEach((tag, i) => {
      if (!tag) return;
      put(out, tag, gridWidth + tagGap, baselines[i] ?? 0);
      out.width = Math.max(out.width, gridWidth + tagGap + tag.width);
    });
    return out;
  }
}
