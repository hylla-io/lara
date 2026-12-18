/** What layout needs to know about a glyph, and a rough source that needs no font. */

export type MathStyle = "display" | "text" | "script" | "scriptscript";
export type GlyphFont =
  | "italic" | "upright" | "bold" | "double-struck" | "script" | "sans" | "fraktur" | "bold-italic" | "monospace";

export interface GlyphStyle {
  readonly font: GlyphFont;
  /** The style the glyph is set in; a source may pick an optical size by it. */
  readonly size: MathStyle;
}

/** Metrics in em at unit scale; layout multiplies them by the style's scale. */
export interface GlyphMetrics {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly italic?: number;
}

/** The caller's glyph shapes: a font, handwriting, anything that can measure. */
export interface GlyphSource {
  measure(symbol: string, style: GlyphStyle): GlyphMetrics;
}

const TALL_LOWER = new Set("bdfhiklt");
const DEEP = new Set("gjpqyβγζημξρφϕχψ");
const TALL_GREEK = new Set("βδζθλξϑ");
const WIDE_OPS = new Set("+−=×÷±∓<>≤≥≠≈≡∼≃≅∝→←⇒⇐⇔↔⟹⟺↦∈∉∋⊂⊆⊃⊇≪≫∪∩∖∧∨⊕⊗∗⋅∘");
const DELIMS = new Set("()[]{}|‖⟨⟩⌊⌋⌈⌉/");
const BIG = new Set("∑∏∐⋃⋂⨁⨂");
const INTEGRALS = new Set("∫∬∭∮");

function measureChar(c: string, font: GlyphFont): GlyphMetrics {
  if (c >= "0" && c <= "9") return { width: 0.5, height: 0.65, depth: 0 };
  if (c >= "a" && c <= "z") {
    const italic = font === "italic" && c === "f" ? 0.1 : 0;
    return { width: c === "m" || c === "w" ? 0.8 : 0.5, height: TALL_LOWER.has(c) ? 0.69 : 0.44, depth: DEEP.has(c) ? 0.2 : 0, italic };
  }
  if (c >= "A" && c <= "Z") return { width: 0.72, height: 0.68, depth: c === "Q" ? 0.1 : 0 };
  if (c >= "α" && c <= "ω" || "ϵϑϕϖϱς".includes(c)) {
    return { width: 0.55, height: TALL_GREEK.has(c) ? 0.69 : 0.44, depth: DEEP.has(c) ? 0.2 : 0 };
  }
  if (c >= "Α" && c <= "Ω") return { width: 0.7, height: 0.68, depth: 0 };
  if (WIDE_OPS.has(c)) return { width: 0.78, height: 0.58, depth: 0.08 };
  if (DELIMS.has(c)) return { width: 0.39, height: 0.75, depth: 0.25 };
  if (BIG.has(c)) return { width: 1.0, height: 0.75, depth: 0.25 };
  if (INTEGRALS.has(c)) return { width: c === "∫" ? 0.56 : 0.9, height: 0.8, depth: 0.3 };
  if (c === "√") return { width: 0.83, height: 0.8, depth: 0.2 };
  if (c === "," || c === ";") return { width: 0.28, height: 0.1, depth: 0.2 };
  if (c === "." || c === ":" || c === "!") return { width: 0.28, height: 0.44, depth: 0 };
  if (c === " ") return { width: 0.25, height: 0, depth: 0 };
  if (c === "′") return { width: 0.28, height: 0.56, depth: 0 };
  return { width: 0.6, height: 0.7, depth: 0.1 };
}

/** Rough metrics close enough to a common math font that layouts look right in tests and previews. */
export const roughGlyphs: GlyphSource = {
  measure(symbol, style) {
    let width = 0;
    let height = 0;
    let depth = 0;
    let italic = 0;
    for (const c of Array.from(symbol)) {
      const m = measureChar(c, style.font);
      width += m.width;
      height = Math.max(height, m.height);
      depth = Math.max(depth, m.depth);
      italic = m.italic ?? 0;
    }
    const bold = style.font === "bold" || style.font === "bold-italic" ? 1.1 : 1;
    return { width: width * bold, height, depth, ...(italic ? { italic } : {}) };
  },
};
