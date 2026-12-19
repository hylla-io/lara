/**
 * The pure core of the math renderer: kvot's layout turned into SVG text items, rules and radical
 * paths, and a glyph source built on any text measurer. The page passes a canvas 2D measurer;
 * tests pass a fake one.
 */
import { childrenOf, type GlyphFont, type GlyphMetrics, type GlyphSource, type MathLayout, type MathNode } from "kvot";
import { displayLatex, latexRows } from "lara-delat";

/**
 * The LaTeX the renderer lays out: shown on its own, several written lines (a LaTeX break or a plain
 * newline between them) are stacked and lined up at their relation signs, by the same line rule as
 * "check my steps"; inside a sentence it is set as given.
 */
export function mathSource(latex: string, inline: boolean): string {
  return inline ? latex : displayLatex(latex);
}

/** The pieces a screen reader says one after another: each written line. */
export function mathSpeechSource(latex: string): string[] {
  const rows = latexRows(latex).map((r) => r.replace(/(^|[^\\])&/g, "$1"));
  return rows.length > 0 ? rows : [latex];
}

/** The math or serif font the system has; nothing is fetched. */
export const MATH_FONT_FAMILY = '"STIX Two Math", "Cambria Math", "Latin Modern Math", ui-serif, "New York", "Times New Roman", serif';

/** What a text measurer reports, as a canvas 2D context's measureText does. */
export interface TextMeasure {
  readonly width: number;
  readonly actualBoundingBoxAscent: number;
  readonly actualBoundingBoxDescent: number;
  /** How far the ink reaches right of the origin; past the advance width for a slanted letter. */
  readonly actualBoundingBoxRight?: number;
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
/**
 * The slant a browser gives a face with no italic of its own, as a math font: it skews the upright letter by about
 * 14 degrees when drawing, but measures it upright. A letter's top then reaches this share of its height further right.
 */
export const SYNTHETIC_SLANT = 0.25;

const SLANTED: ReadonlySet<GlyphFont> = new Set(["italic", "bold-italic"]);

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
        const text = styledText(symbol, style.font);
        const t = measure(text, style.font, MEASURE_PX);
        const n = (v: number): number => (Number.isFinite(v) ? Math.max(0, v / MEASURE_PX) : 0);
        m = { width: n(t.width), height: n(t.actualBoundingBoxAscent), depth: n(t.actualBoundingBoxDescent) };
        // A slanted letter's ink reaches past its advance: that overhang is its italic correction, so a superscript
        // or a prime after it starts clear of it. A face drawn slanted by the browser measures as the upright one.
        if (SLANTED.has(style.font) && t.actualBoundingBoxRight !== undefined) {
          const up = measure(text, style.font === "italic" ? "upright" : "bold", MEASURE_PX);
          const synthetic = up.width === t.width && up.actualBoundingBoxRight === t.actualBoundingBoxRight;
          const reach = t.actualBoundingBoxRight + (synthetic ? t.actualBoundingBoxAscent * SYNTHETIC_SLANT : 0);
          const italic = n(reach - t.width);
          if (italic > 0) m = { ...m, italic };
        }
      }
      cache.set(key, m);
      return m;
    },
  };
}

/** Unicode mathematical alphanumerics for the fonts a system serif cannot set by style alone. */
const ALPHABETS: Partial<Record<GlyphFont, { upper: number; lower?: number; digit?: number; holes: Readonly<Record<string, number>> }>> = {
  "double-struck": { upper: 0x1d538, lower: 0x1d552, digit: 0x1d7d8, holes: { C: 0x2102, H: 0x210d, N: 0x2115, P: 0x2119, Q: 0x211a, R: 0x211d, Z: 0x2124 } },
  script: { upper: 0x1d49c, holes: { B: 0x212c, E: 0x2130, F: 0x2131, H: 0x210b, I: 0x2110, L: 0x2112, M: 0x2133, R: 0x211b } },
};

/** The text as the font draws it: ℤ for a double-struck Z, 𝒜 for a script A; other fonts unchanged. */
export function styledText(text: string, font: GlyphFont): string {
  const a = ALPHABETS[font];
  if (!a) return text;
  let out = "";
  for (const ch of text) {
    const hole = a.holes[ch];
    if (hole !== undefined) out += String.fromCodePoint(hole);
    else if (ch >= "A" && ch <= "Z") out += String.fromCodePoint(a.upper + ch.charCodeAt(0) - 65);
    else if (ch >= "a" && ch <= "z" && a.lower !== undefined) out += String.fromCodePoint(a.lower + ch.charCodeAt(0) - 97);
    else if (ch >= "0" && ch <= "9" && a.digit !== undefined) out += String.fromCodePoint(a.digit + ch.charCodeAt(0) - 48);
    else out += ch;
  }
  return out;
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
  readonly color?: string;
}

export type SvgItem =
  | SvgText
  | { readonly kind: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly mark: boolean; readonly color?: string }
  /** A stroked outline (a root sign, a stretched delimiter, a wide accent), never filled; w is its stroke width. */
  | { readonly kind: "path"; readonly d: string; readonly w: number; readonly color?: string };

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
  const colored = <T extends object>(o: T, color: string | undefined): T => (color === undefined ? o : { ...o, color });
  for (const it of layout.items) {
    if (it.kind === "rule") {
      items.push(colored({ kind: "rect" as const, x: X(it.x), y: Y(it.y - it.height), w: it.width * em, h: (it.height + it.depth) * em, mark: false }, it.color));
    } else if (it.kind === "radical") {
      // The root's bar is the rule kvot places beside it; the sign ends on the bar's middle so the two join.
      const bar = layout.items.find((r) => r.kind === "rule" && r.nodeId === it.nodeId && Math.abs(r.x - (it.x + it.width)) < 1e-6);
      const t = bar ? bar.height + bar.depth : 0.04 * it.scale;
      items.push(colored({ kind: "path" as const, d: radicalPath(X(it.x), it.width * em, Y(it.y), Y(it.y - it.height + t / 2), Y(it.y + it.depth), it.scale * em), w: Math.max(1, t * em * 1.3) }, it.color));
    } else if (it.symbol !== undefined) {
      let font = fonts.get(it.nodeId) ?? "upright";
      if (font === "upright" && LOWER_GREEK.test(it.symbol)) font = "italic";
      const size = it.scale * em;
      const outline = it.path !== undefined ? pathInPixels(it.path, (a, b) => [X(it.x + a), Y(it.y + b)]) : null;
      if (outline !== null) {
        items.push(colored({ kind: "path" as const, d: outline, w: Math.max(1, (it.stroke ?? 0.06 * it.scale) * em) }, it.color));
      } else if (it.kind === "delimiter") {
        // Natural delimiters span one em centred on the axis; a taller one is stretched about its centre.
        const stretch = Math.max(1, (it.height + it.depth) / it.scale);
        const cy = Y(it.y + (it.depth - it.height) / 2);
        items.push(colored({ kind: "text" as const, x: X(it.x), y: cy + AXIS * size, text: styledText(it.symbol, font), font, size, stretch, cy }, it.color));
      } else {
        items.push(colored({ kind: "text" as const, x: X(it.x), y: Y(it.y), text: styledText(it.symbol, font), font, size, stretch: 1, cy: Y(it.y) }, it.color));
      }
    }
    if (options.marked?.has(it.nodeId) && it.kind === "glyph") {
      items.push({ kind: "rect", x: X(it.x), y: Y(it.y + it.depth) + 2, w: it.width * em, h: 2, mark: true });
    }
  }
  return { width: Math.ceil(layout.width * em + 2 * pad), height: Math.ceil((layout.height + layout.depth) * em + 2 * pad), items };
}

/**
 * A root sign in pixels: a short rising hook at about the height of an x, a steep stroke down to the bottom, and a
 * long stroke up to the bar at its right end. `size` is the font size of the root's style.
 */
export function radicalPath(left: number, width: number, baseline: number, barMid: number, bottom: number, size: number): string {
  const knee = baseline - 0.4 * size;
  return (
    "M" + f(left) + " " + f(knee + 0.06 * size) +
    "L" + f(left + width * 0.22) + " " + f(knee) +
    "L" + f(left + width * 0.5) + " " + f(bottom) +
    "L" + f(left + width) + " " + f(barMid)
  );
}

/** kvot's outline (absolute M, L, Q and C commands in em) with every point mapped to pixels; null for anything else. */
export function pathInPixels(d: string, to: (x: number, y: number) => readonly [number, number]): string | null {
  if (!/^[MLQCZ\d\s.,-]+$/.test(d)) return null;
  let out = "";
  for (const part of d.match(/[MLQCZ][^MLQCZ]*/g) ?? []) {
    const nums = (part.slice(1).match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (nums.length % 2 !== 0 || nums.some((n) => !Number.isFinite(n))) return null;
    out += part[0];
    for (let i = 0; i < nums.length; i += 2) {
      const [x, y] = to(nums[i] ?? 0, nums[i + 1] ?? 0);
      out += (i > 0 ? " " : "") + f(x) + " " + f(y);
    }
  }
  return out === "" ? null : out;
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
