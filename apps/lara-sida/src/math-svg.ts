/**
 * The pure core of the math renderer: kvot's layout turned into SVG text items, rules and radical
 * paths, and a glyph source built on any text measurer. The page passes a canvas 2D measurer;
 * tests pass a fake one.
 */
import { childrenOf, type GlyphFont, type GlyphMetrics, type GlyphSource, type MathLayout, type MathNode } from "kvot";

/** The math or serif font the system has; nothing is fetched. */
export const MATH_FONT_FAMILY = '"STIX Two Math", "Cambria Math", "Latin Modern Math", ui-serif, "New York", "Times New Roman", serif';

/** What a text measurer reports, as a canvas 2D context's measureText does. */
export interface TextMeasure {
  readonly width: number;
  readonly actualBoundingBoxAscent: number;
  readonly actualBoundingBoxDescent: number;
}

/** Measures text set at `px` pixels in a font. */
export type Measurer = (text: string, font: GlyphFont, px: number) => TextMeasure;

/** The CSS font for a glyph font: shape and weight over the math family. */
export function fontCss(font: GlyphFont, px: number, family = MATH_FONT_FAMILY): string {
  const shape = font === "italic" ? "italic " : "";
  const weight = font === "bold" ? "bold " : "";
  const fam = font === "sans" ? "system-ui, sans-serif" : family;
  return shape + weight + px + "px " + fam;
}

const SPACE = 0.25;
const MEASURE_PX = 100;

/** A kvot glyph source from a measurer, in em, cached per symbol and font. */
export function createMeasuredGlyphs(measure: Measurer): GlyphSource {
  const cache = new Map<string, GlyphMetrics>();
  return {
    measure(symbol, style) {
      const key = style.font + ":" + symbol;
      const hit = cache.get(key);
      if (hit) return hit;
      let m: GlyphMetrics;
      if (symbol.trim() === "") m = { width: SPACE * Array.from(symbol).length, height: 0, depth: 0 };
      else {
        const t = measure(symbol, style.font, MEASURE_PX);
        const n = (v: number): number => (Number.isFinite(v) ? Math.max(0, v / MEASURE_PX) : 0);
        m = { width: n(t.width), height: n(t.actualBoundingBoxAscent), depth: n(t.actualBoundingBoxDescent) };
      }
      cache.set(key, m);
      return m;
    },
  };
}

const LOWER_GREEK = /^[α-ωϵϑϕϖϱς]$/u;
const STYLED: Record<string, GlyphFont> = {
  mathrm: "upright", mathbf: "bold", mathit: "italic", mathbb: "double-struck", mathcal: "script", mathsf: "sans",
};

/** The font each node's glyphs are drawn in, by node id, following kvot's layout rules. */
export function fontsById(tree: MathNode): Map<string, GlyphFont> {
  const out = new Map<string, GlyphFont>();
  const visit = (n: MathNode, font: GlyphFont | undefined): void => {
    let mine: GlyphFont = "upright";
    if (n.kind === "ident") mine = font ?? "italic";
    else if (n.kind === "number") mine = font && font !== "italic" ? font : "upright";
    else if (n.kind === "symbol") mine = font ?? "upright";
    if (n.id !== undefined) out.set(n.id, mine);
    const inner = n.kind === "styled" ? STYLED[n.font] ?? font : font;
    for (const c of childrenOf(n)) visit(c, inner);
  };
  visit(tree, undefined);
  return out;
}

/** A glyph at baseline (x, y); when `stretch` is above 1 it is scaled upright about `cy`. */
export interface SvgText {
  readonly kind: "text";
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly font: GlyphFont;
  readonly size: number;
  readonly stretch: number;
  readonly cy: number;
}

export type SvgItem =
  | SvgText
  | { readonly kind: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly mark: boolean }
  | { readonly kind: "path"; readonly d: string };

export interface SvgPicture {
  readonly width: number;
  readonly height: number;
  readonly items: readonly SvgItem[];
}

const f = (v: number): string => String(Math.round(v * 100) / 100 + 0);
/** The math axis above the baseline, in em, where a delimiter's centre sits. */
const AXIS = 0.25;

/**
 * The layout in SVG units: `em` units per em, `pad` around, the top left at (0, 0).
 * A lower-case Greek symbol is italic unless the tree says otherwise. Glyphs of nodes in
 * `marked` (kvot's own doubt marks) get an accent underline.
 */
export function mathSvgItems(options: {
  readonly layout: MathLayout;
  readonly fonts: ReadonlyMap<string, GlyphFont>;
  readonly em: number;
  readonly pad?: number;
  readonly marked?: ReadonlySet<string>;
}): SvgPicture {
  const { layout, fonts, em } = options;
  const pad = options.pad ?? 4;
  const X = (x: number): number => pad + x * em;
  const Y = (y: number): number => pad + (layout.height + y) * em;
  const items: SvgItem[] = [];
  for (const it of layout.items) {
    if (it.kind === "rule") {
      items.push({ kind: "rect", x: X(it.x), y: Y(it.y - it.height), w: it.width * em, h: (it.height + it.depth) * em, mark: false });
    } else if (it.kind === "radical") {
      const left = X(it.x);
      const w = it.width * em;
      const top = Y(it.y - it.height);
      const bottom = Y(it.y + it.depth);
      const mid = Y(it.y - it.height * 0.35);
      items.push({ kind: "path", d: "M" + f(left) + " " + f(mid) + "L" + f(left + w * 0.3) + " " + f(bottom) + "L" + f(left + w) + " " + f(top) });
    } else if (it.symbol !== undefined) {
      let font = fonts.get(it.nodeId) ?? "upright";
      if (font === "upright" && LOWER_GREEK.test(it.symbol)) font = "italic";
      const size = it.scale * em;
      if (it.kind === "delimiter") {
        // Natural delimiters span one em centred on the axis; a taller one is stretched about its centre.
        const stretch = Math.max(1, (it.height + it.depth) / it.scale);
        const cy = Y(it.y + (it.depth - it.height) / 2);
        items.push({ kind: "text", x: X(it.x), y: cy + AXIS * size, text: it.symbol, font, size, stretch, cy });
      } else {
        items.push({ kind: "text", x: X(it.x), y: Y(it.y), text: it.symbol, font, size, stretch: 1, cy: Y(it.y) });
      }
    }
    if (options.marked?.has(it.nodeId) && it.kind === "glyph") {
      items.push({ kind: "rect", x: X(it.x), y: Y(it.y + it.depth) + 2, w: it.width * em, h: 2, mark: true });
    }
  }
  return { width: Math.ceil(layout.width * em + 2 * pad), height: Math.ceil((layout.height + layout.depth) * em + 2 * pad), items };
}

/** Ids of the nodes kvot itself marked as doubtful while parsing. */
export function markedIds(tree: MathNode): Set<string> {
  const out = new Set<string>();
  const visit = (n: MathNode): void => {
    if (n.mark && n.id !== undefined) out.add(n.id);
    childrenOf(n).forEach(visit);
  };
  visit(tree);
  return out;
}
