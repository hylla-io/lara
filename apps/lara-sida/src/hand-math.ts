/**
 * Math in a person's hand: kvot lays the formula out with metrics from handstil's glyph source,
 * so fractions, powers and roots sit where they belong, and each placed glyph is then drawn
 * by the same source. Rules and root signs become pen lines. A symbol the hand lacks is kept
 * as text at its place. A symbol the person trained as maths (a "math:" glyph) is drawn in its maths
 * shape, so a maths x need not be a text x; one with no maths shape uses its text shape. Plain data, no DOM.
 */
import { createGlyphSource, type GlyphSource as HandGlyphs, type Hand, mathView } from "handstil";
import { type GlyphSource, layoutMath, parseTolerant, roughGlyphs } from "kvot";
import { createRandom, hashSeed, type Stroke, type WidthProfile } from "linje";

/** A kvot glyph source over a hand: the hand's metrics where it has the symbol, kvot's rough ones where not. */
export function kvotGlyphs(hand: HandGlyphs): GlyphSource {
  return {
    measure: (symbol, style) => (hand.has(symbol) ? hand.measure(symbol, { size: 1 }) : roughGlyphs.measure(symbol, style)),
  };
}

export interface HandMathText {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly size: number;
}

export interface HandMath {
  readonly width: number;
  readonly height: number;
  readonly strokes: readonly Stroke[];
  readonly texts: readonly HandMathText[];
  readonly profile: WidthProfile | undefined;
  /** Symbols the hand has no glyph for. */
  readonly missing: readonly string[];
}

/** A pen line through the points, with a small seeded unsteadiness so it is not ruled. */
export function penLine(points: readonly { x: number; y: number }[], options: { readonly id: string; readonly seed: number; readonly width: number; readonly wobble: number }): Stroke {
  const r = createRandom(options.seed);
  const samples: { x: number; y: number; t: number; pressure: number }[] = [];
  const per = 6;
  points.forEach((p, i) => {
    const next = points[i + 1];
    if (!next) {
      samples.push({ x: p.x, y: p.y, t: samples.length * 12, pressure: 0.5 });
      return;
    }
    for (let k = 0; k < per; k++) {
      const f = k / per;
      const edge = i === 0 && k === 0;
      const w = edge ? 0 : (r.next() - 0.5) * options.wobble;
      samples.push({ x: p.x + (next.x - p.x) * f + w, y: p.y + (next.y - p.y) * f + w, t: samples.length * 12, pressure: 0.5 });
    }
  });
  return { meta: { id: options.id, tool: "pen", color: "currentColor", baseWidth: options.width, seed: options.seed, device: "pencil" }, samples };
}

/** The formula in the hand at `em` units per em, the top left at (0, 0). The same seed draws the same strokes. */
export function mathInHand(options: { readonly latex: string; readonly hand: Hand; readonly seed: number; readonly em: number; readonly pad?: number }): HandMath {
  const { em, seed } = options;
  const pad = options.pad ?? 6;
  const source = createGlyphSource({ hand: mathView(options.hand), seed });
  const { tree } = parseTolerant(options.latex);
  const layout = layoutMath(tree, { glyphs: kvotGlyphs(source), display: true });
  const X = (x: number): number => pad + x * em;
  const Y = (y: number): number => pad + (layout.height + y) * em;
  const strokes: Stroke[] = [];
  const texts: HandMathText[] = [];
  const missing = new Set<string>();
  let profile: WidthProfile | undefined;
  const lineWidth = Math.max(1, em * 0.05);
  layout.items.forEach((it, i) => {
    const itemSeed = hashSeed(seed, "item", i);
    if (it.kind === "rule") {
      const y = Y(it.y - (it.height - it.depth) / 2);
      strokes.push(penLine([{ x: X(it.x), y }, { x: X(it.x + it.width), y }], { id: "r" + i, seed: itemSeed, width: lineWidth, wobble: em * 0.015 }));
      return;
    }
    if (it.kind === "radical") {
      const left = X(it.x);
      const w = it.width * em;
      const pts = [{ x: left, y: Y(it.y - it.height * 0.35) }, { x: left + w * 0.3, y: Y(it.y + it.depth) }, { x: left + w, y: Y(it.y - it.height) }];
      strokes.push(penLine(pts, { id: "q" + i, seed: itemSeed, width: lineWidth, wobble: em * 0.01 }));
      return;
    }
    if (it.symbol === undefined || it.symbol.trim() === "") return;
    const size = it.scale * em;
    if (!source.has(it.symbol)) {
      missing.add(it.symbol);
      texts.push({ x: X(it.x), y: Y(it.y), text: it.symbol, size });
      return;
    }
    const style = it.kind === "delimiter" ? { size, stretch: { height: it.height * em, depth: it.depth * em } } : { size };
    const written = source.draw(it.symbol, style, { x: X(it.x), y: Y(it.y), seed: itemSeed });
    profile ??= written.widthProfile;
    strokes.push(...written.strokes);
  });
  return {
    width: Math.ceil(layout.width * em + 2 * pad),
    height: Math.ceil((layout.height + layout.depth) * em + 2 * pad),
    strokes,
    texts,
    profile,
    missing: [...missing],
  };
}
