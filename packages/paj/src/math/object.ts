/**
 * A formula as positioned items in stage pixels: kvot parses and lays it out, and each placed item keeps its
 * node id so animation can follow subterms.
 */
import { equalShape, layoutMath, parseTolerant, roughGlyphs, type GlyphSource, type MathNode, type ParseError, type PlacedKind } from "kvot";
import type { Vec2 } from "../vec.ts";
import { carryIds, preorder, subtreeIds, withIds } from "./ids.ts";
import { flattenPathData, type StrokeGlyphs } from "./strokes.ts";

export type MathAlign = "start" | "middle" | "end";

export interface MathItem {
  /** Place in reading order: left to right, then top to bottom. */
  readonly index: number;
  readonly key: string;
  readonly kind: PlacedKind;
  readonly symbol: string | null;
  readonly nodeId: string;
  /** Baseline left, in stage pixels. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** Font size in pixels: the formula's size times the item's style scale. */
  readonly size: number;
  readonly italic: boolean;
  /** Handwritten strokes in stage pixels, when a stroke source drew this glyph. */
  readonly strokes: readonly (readonly Vec2[])[] | null;
  /** kvot's outline of a stretched delimiter or a wide accent, in stage pixels; null when the glyph is drawn as text. */
  readonly outline?: readonly (readonly Vec2[])[] | null;
}

export interface MathObject {
  readonly key: string;
  readonly tex: string;
  /** The parsed tree; every node has an id. */
  readonly tree: MathNode;
  readonly errors: readonly ParseError[];
  readonly items: readonly MathItem[];
  /** Baseline left of the formula, in stage pixels. */
  readonly origin: Vec2;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly size: number;
  /** Null means the caller's ink. */
  readonly color: string | null;
  /** The formula whose ids this one carries; morph trusts node ids only between the two. */
  readonly source: MathObject | null;
  /** Each node id with the ids of its whole subtree. */
  readonly subterms: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface MathOptions {
  /** Stage pixel of the formula's baseline: its left, middle or right end by align. */
  readonly at: Vec2;
  /** Font size in pixels; 36 by default. */
  readonly size?: number;
  readonly color?: string;
  readonly align?: MathAlign;
  /** Metrics for layout; kvot's rough metrics by default, which need no DOM. See canvasGlyphs for the page. */
  readonly glyphs?: GlyphSource;
  /** Handwritten glyphs; a glyph the source has is drawn as strokes. */
  readonly strokes?: StrokeGlyphs;
  /** Prefix of every shape key; give formulas on screen at once different keys. "math" by default. */
  readonly key?: string;
  /** Display style; true by default. */
  readonly display?: boolean;
  /** The formula this one is rewritten from: surviving subterms keep their node ids, so morph glides them. */
  readonly idsFrom?: MathObject;
}

export const DEFAULT_MATH_SIZE = 36;

/** Which node ids are set upright: digits, operators, function names and text; letters and lower Greek are italic. */
function italicIds(tree: MathNode): ReadonlySet<string> {
  const out = new Set<string>();
  const visit = (n: MathNode, upright: boolean): void => {
    const own = n.kind === "styled" ? n.font !== "mathit" : upright;
    if (n.id !== undefined && !own) {
      if (n.kind === "ident") out.add(n.id);
      if (n.kind === "symbol" && /^[a-z]/.test(n.name)) out.add(n.id);
    }
    for (const [key, value] of Object.entries(n)) {
      if (key === "id") continue;
      const kids = Array.isArray(value) ? value.flat(2) : [value];
      for (const k of kids) if (typeof k === "object" && k !== null && "kind" in k) visit(k as MathNode, own);
    }
  };
  visit(tree, false);
  return out;
}

/** The ids of named operators (\\lim, \\sin, \\log, \\operatorname{…}): their letters are one upright word. */
function operatorIds(tree: MathNode): ReadonlySet<string> {
  const out = new Set<string>();
  const visit = (n: MathNode): void => {
    if ((n.kind === "func" || n.kind === "bigop") && n.id !== undefined && /^[A-Za-z]{2,}/.test(n.name)) out.add(n.id);
    for (const [key, value] of Object.entries(n)) {
      if (key === "id") continue;
      const kids = Array.isArray(value) ? value.flat(2) : [value];
      for (const k of kids) if (typeof k === "object" && k !== null && "kind" in k) visit(k as MathNode);
    }
  };
  visit(tree);
  return out;
}

type Placed = { readonly it: ReturnType<typeof layoutMath>["items"][number]; readonly order: number };

/**
 * A named operator's letters, laid out one by one, as one glyph: "lim" is drawn as one word, set
 * upright, and never as spaced letters "l i m" (each letter centred in its own rough box). Kept
 * apart when hand strokes draw each glyph.
 */
function wordsWhole(placed: readonly Placed[], operators: ReadonlySet<string>, strokes: boolean): Placed[] {
  if (strokes || operators.size === 0) return [...placed];
  // A limit's scripts sort between its letters (by x), so the letters are gathered by their node.
  const first = new Map<string, number>();
  const out: (Placed | null)[] = [];
  for (const p of placed) {
    const at = p.it.kind === "glyph" && operators.has(p.it.nodeId) ? first.get(p.it.nodeId) : undefined;
    const held = at === undefined ? null : out[at]!;
    if (held === null || Math.abs(held.it.y - p.it.y) > 1e-6) {
      if (p.it.kind === "glyph" && operators.has(p.it.nodeId) && at === undefined) first.set(p.it.nodeId, out.length);
      out.push(p);
      continue;
    }
    const a = held.it;
    out[at!] = {
      order: held.order,
      it: { ...a, symbol: (a.symbol ?? "") + (p.it.symbol ?? ""), width: p.it.x + p.it.width - a.x, height: Math.max(a.height, p.it.height), depth: Math.max(a.depth, p.it.depth) },
    };
  }
  return out.filter((p): p is Placed => p !== null);
}

const generation = (o: MathObject | undefined): number => (o === undefined ? 0 : 1 + generation(o.source ?? undefined));

export function math(tex: string, options: MathOptions): MathObject {
  const key = options.key ?? "math";
  const size = options.size ?? DEFAULT_MATH_SIZE;
  const parsed = parseTolerant(tex);
  const prefix = key + "#" + generation(options.idsFrom);
  const tree = options.idsFrom ? carryIds(options.idsFrom.tree, parsed.tree, prefix) : withIds(parsed.tree, prefix);
  const layout = layoutMath(tree, { glyphs: options.glyphs ?? roughGlyphs, display: options.display ?? true });
  const width = layout.width * size;
  const align = options.align ?? "start";
  const x0 = options.at[0] - (align === "middle" ? width / 2 : align === "end" ? width : 0);
  const y0 = options.at[1];
  const italic = italicIds(tree);
  const placed = wordsWhole(
    layout.items
      .filter((it) => !(it.kind === "glyph" && (it.symbol ?? "").trim() === ""))
      .map((it, order) => ({ it, order }))
      .sort((a, b) => a.it.x - b.it.x || a.it.y - b.it.y || a.order - b.order),
    operatorIds(tree),
    options.strokes !== undefined,
  );
  const items = placed.map(({ it }, index): MathItem => {
    const itemSize = size * it.scale;
    const x = x0 + it.x * size;
    const y = y0 + it.y * size;
    const w = it.width * size;
    const symbol = it.symbol ?? null;
    let strokes: Vec2[][] | null = null;
    if (options.strokes && it.kind === "glyph" && symbol !== null && options.strokes.has(symbol)) {
      const g = options.strokes.draw(symbol, { size: itemSize, seed: index });
      const left = x + (w - g.width) / 2;
      strokes = g.paths.flatMap(flattenPathData).map((line) => line.map((p): Vec2 => [left + p[0], y + p[1]]));
    }
    return {
      index,
      key: key + "." + index,
      kind: it.kind,
      symbol,
      nodeId: it.nodeId,
      x,
      y,
      width: w,
      height: it.height * size,
      depth: it.depth * size,
      size: itemSize,
      italic: italic.has(it.nodeId),
      strokes,
      outline: it.path === undefined ? null : flattenPathData(it.path).map((line) => line.map((p): Vec2 => [x + p[0] * size, y + p[1] * size])),
    };
  });
  return {
    key,
    tex,
    tree,
    errors: parsed.errors,
    items,
    origin: [x0, y0],
    width,
    height: layout.height * size,
    depth: layout.depth * size,
    size,
    color: options.color ?? null,
    source: options.idsFrom ?? null,
    subterms: subtreeIds(tree),
  };
}

/** The ids of every subterm of the formula with the same shape as tex, such as "x+3" in "(x+3)^2". */
export function findSubterms(obj: MathObject, tex: string): string[] {
  const want = parseTolerant(tex).tree;
  const target = want.kind === "row" && want.items.length === 1 && want.items[0] ? want.items[0] : want;
  return preorder(obj.tree).filter((n) => n.id !== undefined && equalShape(n, target)).map((n) => n.id ?? "");
}

/** The items drawn for a subterm: those whose node is the subterm or lies inside it. */
export function itemsOf(obj: MathObject, nodeId: string): MathItem[] {
  const ids = obj.subterms.get(nodeId);
  return ids === undefined ? [] : obj.items.filter((it) => ids.has(it.nodeId));
}
