/** Lay a tree out as positioned boxes on a baseline. Units are em; x grows right, y grows down, the formula baseline is y = 0. */
import type { GlyphFont, GlyphSource, MathStyle } from "./glyphs.ts";
import { BIG_OPS, DELIMS, MATRIX_DELIMS, OPS, SPACES, SYMBOLS, isGreek } from "./symbols.ts";
import type { BigOpNode, FontStyle, MathNode, RowNode } from "./tree.ts";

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
const FONT_OF: Record<FontStyle, GlyphFont> = {
  mathrm: "upright", mathbf: "bold", mathit: "italic", mathbb: "double-struck", mathcal: "script", mathsf: "sans",
};

const scriptStyle = (s: MathStyle): MathStyle => (s === "display" || s === "text" ? "script" : "scriptscript");
const fracStyle = (s: MathStyle): MathStyle => (s === "display" ? "text" : s === "text" ? "script" : "scriptscript");
const roomy = (s: MathStyle): boolean => s === "display" || s === "text";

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

/** An error is drawn as its source, "?" when empty, cut to ERROR_GLYPHS characters with an ellipsis. */
export const ERROR_GLYPHS = 24;

function errorText(source: string): string {
  if (source === "") return "?";
  const chars = Array.from(source);
  return chars.length <= ERROR_GLYPHS ? source : chars.slice(0, ERROR_GLYPHS).join("") + "…";
}

type ColumnAlign = "l" | "c" | "r";

/** Column alignments: cases is left, left; array reads its spec, skipping rules and spaces. */
function columnAligns(env: string, columns: string | undefined): ColumnAlign[] {
  if (env === "cases") return ["l", "l"];
  if (env !== "array" || columns === undefined) return [];
  return Array.from(columns).filter((c): c is ColumnAlign => c === "l" || c === "c" || c === "r");
}

type Spacing = "ord" | "bin" | "rel" | "punct" | "op" | "open";

function classOf(n: MathNode): Spacing {
  if (n.kind === "op") return n.cls === "postfix" ? "ord" : n.cls;
  if (n.kind === "func" || n.kind === "bigop") return "op";
  if (n.kind === "scripts") return classOf(n.base) === "op" ? "op" : "ord";
  if (n.kind === "fenced") return "open";
  return "ord";
}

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
      case "op": return this.run(OPS[n.op]?.glyph ?? n.op, "upright", ctx, id);
      case "func": return this.run(n.name, "upright", ctx, id);
      case "text": return this.run(n.text, "upright", ctx, id);
      case "error": return this.run(errorText(n.source), "upright", ctx, id);
      case "space": return kern((SPACES[n.command] ?? 0) * s);
      case "styled": return this.node(n.body, { ...ctx, font: FONT_OF[n.font] }, path + ".0");
      case "scripts": {
        const base = this.node(n.base, ctx, path + ".0");
        return this.attach(base, n.sub, n.sup, n.primes ?? 0, ctx, path, id);
      }
      case "frac": return this.frac(n.num, n.den, n.style, ctx, path, id);
      case "sqrt": return this.sqrt(n.body, n.index, ctx, path, id);
      case "bigop": return this.bigop(n, ctx, path, id);
      case "fenced": {
        const body = this.row(n.body.items, ctx, path + ".0", false);
        return this.fence(body, n.left, n.right, n.sized, ctx, id);
      }
      case "matrix": {
        const grid = this.grid(n.rows, ctx, path, false, columnAligns(n.env, n.columns));
        const [l, r] = MATRIX_DELIMS[n.env];
        return l === "." ? grid : this.fence(grid, l, r, true, ctx, id);
      }
      case "align": return this.grid(n.rows, ctx, path, true, []);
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
      parts.push(before, this.node(item, ctx, path + "." + i), after);
    });
    return hbox(parts);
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
    if (supBox) put(out, supBox, base.width, -supShift);
    if (subBox) put(out, subBox, base.width, subShift);
    out.width = base.width + Math.max(supBox?.width ?? 0, subBox?.width ?? 0) + 0.05 * s;
    return out;
  }

  private frac(num: MathNode, den: MathNode, kind: string, ctx: Ctx, path: string, id: string): Box {
    const parent: MathStyle = kind === "dfrac" ? "display" : kind === "tfrac" && ctx.style === "display" ? "text" : ctx.style;
    const s = SCALE[parent];
    const inner: Ctx = { ...ctx, style: fracStyle(parent) };
    const n = this.node(num, inner, path + ".num");
    const d = this.node(den, inner, path + ".den");
    const t = RULE * s;
    const a = AXIS * s;
    const gap = parent === "display" ? 3 * t : t;
    const up = Math.max((parent === "display" ? 0.68 : 0.39) * s, a + t / 2 + gap + n.depth);
    const down = Math.max((parent === "display" ? 0.69 : 0.35) * s, d.height + gap + t / 2 - a);
    const pad = 0.12 * s;
    const width = Math.max(n.width, d.width) + 2 * pad;
    const out = empty();
    put(out, n, (width - n.width) / 2, -up);
    put(out, d, (width - d.width) / 2, down);
    out.items.push({ kind: "rule", x: 0, y: -a, scale: s, width, height: t / 2, depth: t / 2, nodeId: id });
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
    put(out, b, x + signW, 0);
    out.items.push({ kind: "rule", x: x + signW, y: -(height - t / 2), scale: s, width: b.width + 0.05 * s, height: t / 2, depth: t / 2, nodeId: id });
    out.height = Math.max(out.height, height);
    out.depth = Math.max(out.depth, depth);
    out.width = x + signW + b.width + 0.05 * s;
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
    const sctx: Ctx = { ...ctx, style: scriptStyle(ctx.style) };
    const lo = n.lower ? this.node(n.lower, sctx, path + ".lower") : undefined;
    const hi = n.upper ? this.node(n.upper, sctx, path + ".upper") : undefined;
    const width = Math.max(op.width, lo?.width ?? 0, hi?.width ?? 0);
    const gap = 0.1 * s;
    const out = empty();
    put(out, op, (width - op.width) / 2, 0);
    if (hi) put(out, hi, (width - hi.width) / 2, -(op.height + gap + hi.depth));
    if (lo) put(out, lo, (width - lo.width) / 2, op.depth + gap + lo.height);
    out.width = width;
    return out;
  }

  private delim(symbol: string, ctx: Ctx, id: string, target: Box | undefined): Box {
    const s = SCALE[ctx.style];
    const glyph = DELIMS[symbol] ?? symbol;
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
    return { width, height, depth, items: [{ kind: "delimiter", symbol: glyph, x: 0, y: 0, scale: s, width, height, depth, nodeId: id }] };
  }

  private fence(body: Box, left: string, right: string, sized: boolean, ctx: Ctx, id: string): Box {
    const target = sized ? body : undefined;
    const parts: Box[] = [this.delim(left, ctx, id, target), body];
    if (right !== "") parts.push(this.delim(right, ctx, id, target));
    return hbox(parts);
  }

  /**
   * Cells in a grid centred on the math axis; an alignment sets columns right, left, right, left. aligns gives each
   * column's alignment otherwise; a column without one is centred.
   */
  private grid(rows: readonly (readonly RowNode[])[], ctx: Ctx, path: string, align: boolean, aligns: readonly ColumnAlign[]): Box {
    const style: MathStyle = ctx.style === "display" && !align ? "text" : ctx.style;
    const cctx: Ctx = { ...ctx, style };
    const s = SCALE[ctx.style];
    const boxes = rows.map((r, i) => r.map((c, j) => this.row(c.items, cctx, path + "." + i + "." + j, align && j % 2 === 1)));
    const ncol = Math.max(0, ...boxes.map((r) => r.length));
    const colW = Array.from({ length: ncol }, (_, j) => Math.max(0, ...boxes.map((r) => r[j]?.width ?? 0)));
    const rowH = boxes.map((r) => Math.max(0.7 * s, ...r.map((b) => b.height)));
    const rowD = boxes.map((r) => Math.max(0.3 * s, ...r.map((b) => b.depth)));
    const rowGap = 0.2 * s;
    const colGap = (j: number): number => (align ? (j % 2 === 1 ? 1 * s : 0) : 1 * s);
    const total = rowH.reduce((acc, h, i) => acc + h + (rowD[i] ?? 0), 0) + rowGap * Math.max(0, rows.length - 1);
    const a = AXIS * s;
    const out = empty();
    let y = -a - total / 2;
    boxes.forEach((r, i) => {
      y += rowH[i] ?? 0;
      let x = 0;
      for (let j = 0; j < ncol; j++) {
        const w = colW[j] ?? 0;
        const b = r[j];
        if (b) {
          const how: ColumnAlign = align ? (j % 2 === 0 ? "r" : "l") : aligns[j] ?? "c";
          const dx = how === "r" ? w - b.width : how === "l" ? 0 : (w - b.width) / 2;
          put(out, b, x + dx, y);
        }
        x += w + (j < ncol - 1 ? colGap(j) : 0);
      }
      out.width = Math.max(out.width, x);
      y += (rowD[i] ?? 0) + rowGap;
    });
    out.height = Math.max(out.height, a + total / 2);
    out.depth = Math.max(out.depth, total / 2 - a);
    return out;
  }
}
