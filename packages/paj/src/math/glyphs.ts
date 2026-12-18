/** Glyph sources: kvot's rough metrics by default, and a browser source that measures with a canvas context. */
import { roughGlyphs, type GlyphMetrics, type GlyphSource, type GlyphStyle } from "kvot";
import { MATH_FONT } from "../svg-node.ts";

export { roughGlyphs };

/** The part of a CanvasRenderingContext2D this source uses; a test passes a fake. */
export interface TextMeasurer {
  font: string;
  measureText(text: string): { readonly width: number; readonly actualBoundingBoxAscent?: number; readonly actualBoundingBoxDescent?: number };
}

export interface CanvasGlyphsOptions {
  readonly context: TextMeasurer;
  /** The font family the formula is drawn in; it should match the renderer's. */
  readonly family?: string;
  /** For a symbol the context cannot measure, such as on a context without bounding boxes. */
  readonly fallback?: GlyphSource;
}

const PROBE_PX = 100;

/** Measures each symbol once in the page's own font, so the layout matches the drawn text. */
export function canvasGlyphs(options: CanvasGlyphsOptions): GlyphSource {
  const family = options.family ?? MATH_FONT;
  const fallback = options.fallback ?? roughGlyphs;
  const cache = new Map<string, GlyphMetrics>();
  return {
    measure(symbol: string, style: GlyphStyle): GlyphMetrics {
      const key = style.font + "|" + symbol;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const ctx = options.context;
      const italic = style.font === "italic" ? "italic " : "";
      const bold = style.font === "bold" ? "bold " : "";
      ctx.font = italic + bold + PROBE_PX + "px " + family;
      const m = ctx.measureText(symbol);
      const up = m.actualBoundingBoxAscent;
      const down = m.actualBoundingBoxDescent;
      const rough = fallback.measure(symbol, style);
      const measured: GlyphMetrics =
        up === undefined || down === undefined || !Number.isFinite(m.width + up + down)
          ? rough
          : { width: m.width / PROBE_PX, height: Math.max(0, up) / PROBE_PX, depth: Math.max(0, down) / PROBE_PX };
      cache.set(key, measured);
      return measured;
    },
  };
}
