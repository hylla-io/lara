/**
 * Roles of a glyph. A hand keeps letters as written in text under their own key ("x", "integral")
 * and the same symbol as written in maths under "math:" and that key ("math:x"), so a maths x can
 * differ from a text x. Maths falls back to the text shape where no maths shape was trained.
 *
 * An all-caps writer writes every letter as a capital, a small letter being a smaller capital. Such
 * a hand keeps its small letters under the lower-case keys, as small capitals; where the person
 * trained no small letter, one is made from their capital, scaled down about the baseline. A true
 * lower-case shape is kept only where the person trained one. Plain data, no DOM.
 */
import { BUILTIN_HAND } from "./builtin.ts";
import type { Glyph, GlyphPath, Hand } from "./form.ts";

export const MATH_PREFIX = "math:";

/** The key a symbol's maths shape is kept under. */
export const mathKey = (key: string): string => (key.startsWith(MATH_PREFIX) ? key : MATH_PREFIX + key);
export const isMathKey = (key: string): boolean => key.startsWith(MATH_PREFIX);
/** The text key a maths key stands for: "math:x" gives "x". */
export const textKeyOf = (key: string): string => (isMathKey(key) ? key.slice(MATH_PREFIX.length) : key);

/**
 * The hand as maths writes it: every "math:" glyph in place of its text key. The maths keys stay,
 * so the view is a hand like any other; a symbol with no maths shape keeps its text shape.
 */
export function mathView(hand: Hand): Hand {
  const maths = Object.keys(hand.glyphs).filter(isMathKey);
  if (maths.length === 0) return hand;
  const glyphs: Record<string, readonly Glyph[]> = { ...hand.glyphs };
  for (const k of maths) glyphs[textKeyOf(k)] = hand.glyphs[k]!;
  return { ...hand, glyphs };
}

/** Rounded as fitted glyphs are. */
const round = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;

/** A glyph scaled about its baseline and left edge by `k` (its advance and joins too). */
export function scaleGlyph(glyph: Glyph, k: number): Glyph {
  const pt = <T extends { x: number; y: number }>(q: T): T => ({ ...q, x: round(q.x * k), y: round(q.y * k) });
  const paths: GlyphPath[] = glyph.paths.map((p) => p.map((q) => ({ ...pt(q), ...(q.s !== undefined ? { s: round(q.s * k) } : {}) })));
  const { modes: _modes, ...rest } = glyph;
  return {
    ...rest,
    paths,
    advance: round(glyph.advance * k),
    ...(glyph.entry ? { entry: pt(glyph.entry) } : {}),
    ...(glyph.exit ? { exit: pt(glyph.exit) } : {}),
  };
}

/** How much smaller a small capital is than a capital: the hand's x-height over its cap height. */
export function smallRatio(hand: Hand): number {
  const r = hand.metrics.xHeight / hand.metrics.capHeight;
  return Number.isFinite(r) && r > 0.3 && r < 1 ? r : 0.72;
}

export interface ScriptOptions {
  /** The person writes in capitals; small letters are smaller capitals. */
  readonly allCaps: boolean;
  /** Keys the person trained themselves; any other lower-case letter is made, not kept. */
  readonly own: ReadonlySet<string> | readonly string[];
}

const LOWER = "abcdefghijklmnopqrstuvwxyz".split("");

/**
 * The hand with its small letters set for the script. With all caps on, a small letter the person
 * did not train is their capital made smaller (or the built-in capital, smaller, before they wrote
 * that capital); one they trained is kept as written. With it off, an untrained small letter is
 * the built-in one again. Applying it twice gives the same hand.
 */
export function withScript(hand: Hand, options: ScriptOptions): Hand {
  const own = options.own instanceof Set ? options.own : new Set(options.own as readonly string[]);
  const glyphs: Record<string, readonly Glyph[]> = { ...hand.glyphs };
  const k = smallRatio(hand);
  for (const lower of LOWER) {
    if (own.has(lower)) continue;
    const upper = lower.toUpperCase();
    if (options.allCaps) {
      const capital = hand.glyphs[upper] ?? BUILTIN_HAND.glyphs[upper];
      if (capital) glyphs[lower] = capital.map((g) => scaleGlyph(g, k));
    } else {
      const builtin = BUILTIN_HAND.glyphs[lower];
      if (builtin) glyphs[lower] = builtin;
      else delete glyphs[lower];
    }
  }
  return { ...hand, glyphs };
}
