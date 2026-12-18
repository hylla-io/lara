/** A compact plain-data reading of a hand, for an agent to reason over before it proposes adjustments. */
import { BUILTIN_HAND } from "./builtin.ts";
import { resampleCount } from "./fit.ts";
import { DEFAULT_METRICS, type Glyph, type Hand, type HandMetrics, VARIATION_KINDS, type VariationKind } from "./form.ts";
import { GLYPH_CHANGES, type GlyphChange, readSetting, SETTINGS, type SettingId } from "./adjust.ts";
import { glyphParts, REGION_NAMES, type RegionName, SHAPE_OPERATIONS, type ShapeOperation } from "./regions.ts";
import { findTool } from "./tool.ts";
import { variationOf } from "./variation.ts";

export interface GlyphSummary {
  readonly key: string;
  readonly variants: number;
  readonly strokes: number;
  /** Advance, ink above and below the baseline, all in em. */
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  /** Lean of the near-upright strokes in degrees, forward positive, before the hand's slant. */
  readonly slant: number;
  /** Mean spread the samples showed, in em; 0 for a drawn form. */
  readonly spread: number;
  /** Mean distance from the built-in form in em, or null when the stroke counts differ or there is none. */
  readonly fromBuiltin: number | null;
  /**
   * How much this letter varies, per kind, as multipliers over the hand's jitter (its own times
   * its overall); only the kinds that differ from 1 are listed, and the field is absent when none do.
   */
  readonly variation?: Readonly<Partial<Record<VariationKind, number>>>;
  /** Main directions of the samples' spread, as their standard deviations in em; absent for a drawn form. */
  readonly modes?: readonly number[];
  /**
   * Parts a shape edit may name beyond those every glyph has (whole, top, bottom, left, right, and
   * each stroke's start and end): "ascender", "descender", and each loop as "bowl <stroke> at x,y"
   * with its middle in em, which a region's `near` may give. glyphParts has the full list.
   */
  readonly parts: readonly string[];
}

export interface HandSummary {
  readonly name: string;
  readonly tool: "pen" | "pencil";
  readonly settings: Readonly<Record<SettingId, number>>;
  readonly glyphs: readonly GlyphSummary[];
  /** What an adjustment may name: hand settings, and changes to one glyph. */
  readonly adjustable: {
    readonly hand: readonly SettingId[];
    readonly glyph: readonly GlyphChange[];
    /** Shape edits on a part of a glyph, and the region names they take. */
    readonly shape: readonly ShapeOperation[];
    readonly regions: readonly RegionName[];
  };
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

function lean(glyph: Glyph): number {
  let num = 0;
  let den = 0;
  for (const path of glyph.paths) {
    for (let i = 1; i < path.length; i++) {
      const dx = path[i]!.x - path[i - 1]!.x;
      const dy = path[i]!.y - path[i - 1]!.y;
      if (dy !== 0 && Math.abs(dy) > 2 * Math.abs(dx)) {
        num += dx * Math.sign(dy);
        den += Math.abs(dy);
      }
    }
  }
  return den === 0 ? 0 : (Math.atan(-num / den) * 180) / Math.PI;
}

/** Mean distance between two glyphs with matching strokes, each path resampled to 16 points. */
export function glyphDistance(a: Glyph, b: Glyph): number | null {
  if (a.paths.length !== b.paths.length) return null;
  let sum = 0;
  let n = 0;
  a.paths.forEach((path, i) => {
    const pa = resampleCount(path.map((q) => ({ x: q.x, y: q.y, p: 0 })), 16);
    const pb = resampleCount(b.paths[i]!.map((q) => ({ x: q.x, y: q.y, p: 0 })), 16);
    pa.forEach((q, j) => {
      sum += Math.hypot(q.x - pb[j]!.x, q.y - pb[j]!.y);
      n += 1;
    });
  });
  return n === 0 ? null : sum / n;
}

export function describeGlyph(key: string, variants: readonly Glyph[], metrics: HandMetrics = DEFAULT_METRICS): GlyphSummary {
  const g = variants[0]!;
  const ys = g.paths.flat().map((q) => q.y);
  const spreads = g.paths.flat().map((q) => q.s ?? 0);
  const builtin = BUILTIN_HAND.glyphs[key]?.[0];
  const d = builtin ? glyphDistance(g, builtin) : null;
  const differs = VARIATION_KINDS.map((k) => [k, r3(variationOf(g, k))] as const).filter(([, v]) => v !== 1);
  return {
    key,
    variants: variants.length,
    strokes: g.paths.length,
    width: r3(g.advance),
    height: r3(Math.max(0, -Math.min(...ys))),
    depth: r3(Math.max(0, Math.max(...ys))),
    slant: Math.round(lean(g) * 10) / 10 + 0,
    spread: r3(spreads.reduce((s, v) => s + v, 0) / Math.max(1, spreads.length)),
    fromBuiltin: d === null ? null : r3(d),
    ...(differs.length > 0 ? { variation: Object.fromEntries(differs) } : {}),
    ...(g.modes && g.modes.length > 0 ? { modes: g.modes.map((m) => r3(m.sd)) } : {}),
    parts: glyphParts(g, metrics).flatMap((p) =>
      p.name === "ascender" || p.name === "descender" ? [p.name] : p.name === "bowl" ? [`bowl ${p.stroke ?? 0} at ${p.at.x},${p.at.y}`] : [],
    ),
  };
}

/** The hand as a short summary: settings, tool and one line of numbers per glyph. */
export function describeHand(hand: Hand, options: { glyphs?: readonly string[] } = {}): HandSummary {
  const keys = options.glyphs ?? Object.keys(hand.glyphs);
  const settings = Object.fromEntries(SETTINGS.map((s) => [s.id, r3(readSetting(hand, s.id))])) as Record<SettingId, number>;
  return {
    name: hand.name,
    tool: findTool({ hand }).kind,
    settings,
    glyphs: keys.flatMap((k) => {
      const v = hand.glyphs[k];
      return v ? [describeGlyph(k, v, hand.metrics)] : [];
    }),
    adjustable: {
      hand: SETTINGS.map((s) => s.id),
      glyph: Object.keys(GLYPH_CHANGES) as GlyphChange[],
      shape: SHAPE_OPERATIONS,
      regions: REGION_NAMES,
    },
  };
}
