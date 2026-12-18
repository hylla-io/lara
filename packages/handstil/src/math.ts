/**
 * Handwritten glyphs for a math layout engine. The shape matches the engine's glyph source:
 * measure(symbol, style) gives { width, height, depth, italic? } in output units, and draw gives
 * the strokes at a baseline point.
 */
import { type Glyph, type Hand, HandError, type ToolProfile } from "./form.ts";
import { createRandom, hashSeed } from "./linje.ts";
import { glyphsFor, compose, mergeSettings, type SettingsOverride, type Written } from "./write.ts";

export interface MathStyle {
  /** Output units per em. */
  readonly size: number;
  /** For a stretchy glyph: the height above and depth below the baseline to fill, in output units. */
  readonly stretch?: { readonly height: number; readonly depth: number };
}

export interface GlyphMetrics {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** How far the slanted ink reaches past the advance, for placing a superscript. */
  readonly italic?: number;
}

export interface GlyphSource {
  has(symbol: string): boolean;
  /** Throws HandError for a symbol the hand lacks; ask `has` first. */
  measure(symbol: string, style: MathStyle): GlyphMetrics;
  /** The symbol written with its left edge at x and its baseline at y. */
  draw(symbol: string, style: MathStyle, at: { readonly x: number; readonly y: number; readonly seed: number }): Written;
}

function inkY(glyph: Glyph): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const path of glyph.paths) for (const q of path) {
    min = Math.min(min, q.y);
    max = Math.max(max, q.y);
  }
  return { min, max };
}

/** The glyph squeezed or stretched upright so its ink fills the asked height and depth. */
export function stretchGlyph(glyph: Glyph, style: MathStyle): Glyph {
  if (!glyph.stretchy || !style.stretch) return glyph;
  const { min, max } = inkY(glyph);
  const top = -style.stretch.height / style.size;
  const bottom = style.stretch.depth / style.size;
  if (max - min <= 0 || bottom - top <= 0) return glyph;
  const k = (bottom - top) / (max - min);
  const map = (y: number): number => top + (y - min) * k;
  return {
    ...glyph,
    paths: glyph.paths.map((path) => path.map((q) => ({ ...q, y: map(q.y) }))),
    ...(glyph.entry ? { entry: { ...glyph.entry, y: map(glyph.entry.y) } } : {}),
    ...(glyph.exit ? { exit: { ...glyph.exit, y: map(glyph.exit.y) } } : {}),
  };
}

/**
 * A glyph source over a hand. One seed fixes which variant each symbol uses, so measure and
 * draw agree; the seed given to draw moves only the jitter.
 */
export function createGlyphSource(options: {
  hand: Hand;
  seed?: number;
  tool?: string | ToolProfile;
  settings?: SettingsOverride;
}): GlyphSource {
  const { hand } = options;
  const settings = mergeSettings(hand.settings, options.settings);
  const base = (options.seed ?? 0) >>> 0;
  const pick = (symbol: string): { key: string; glyph: Glyph } => {
    const found = glyphsFor(hand, symbol);
    if (!found) throw new HandError({ path: "symbol", problem: `the hand has no glyph for "${symbol.slice(0, 32)}"` });
    const i = createRandom(hashSeed(base, "symbol", found.key)).int(found.variants.length);
    return { key: found.key, glyph: found.variants[i]! };
  };
  const tan = Math.tan((settings.slant * Math.PI) / 180);
  return {
    has: (symbol) => glyphsFor(hand, symbol) !== undefined,
    measure(symbol, style) {
      const glyph = stretchGlyph(pick(symbol).glyph, style);
      const { min, max } = inkY(glyph);
      let reach = -Infinity;
      for (const path of glyph.paths) for (const q of path) reach = Math.max(reach, q.x - q.y * tan);
      const italic = Math.max(0, reach - glyph.advance) * style.size;
      return {
        width: glyph.advance * style.size,
        height: Math.max(0, -min) * style.size,
        depth: Math.max(0, max) * style.size,
        ...(italic > 0 ? { italic } : {}),
      };
    },
    draw(symbol, style, at) {
      const { key, glyph } = pick(symbol);
      return compose({
        items: [{ kind: "glyph", char: symbol, key, glyph: stretchGlyph(glyph, style) }],
        hand,
        settings,
        seed: at.seed,
        x: at.x,
        y: at.y,
        size: style.size,
        ...(options.tool !== undefined ? { tool: options.tool } : {}),
        idPrefix: `m${key}-`,
      });
    },
  };
}
