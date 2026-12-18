/**
 * Small named changes to a hand, for the refine loop: an agent proposes a list, the person
 * accepts it or takes it back. Every change is checked and comes with its inverse.
 */
import { findTool } from "./tool.ts";
import {
  type Glyph,
  type GlyphPath,
  type Hand,
  HandError,
  type HandSettings,
  type JitterAmounts,
  NATURAL_FEATURES,
  type NaturalFeatureId,
  type ToolProfile,
  type VariationKind,
} from "./form.ts";
import { validateGlyph, validateHand } from "./validate.ts";
import { glyphsFor } from "./write.ts";

/** A hand-wide setting the trainer's panel shows and an adjustment may change. */
export type SettingId =
  | "slant"
  | "size"
  | "letterGap"
  | "wordGap"
  | "lineHeight"
  | "baselineWander"
  | "jitterScale"
  | "jitter.starts"
  | "jitter.ends"
  | "jitter.curvature"
  | "jitter.width"
  | "jitter.gaps"
  | "jitter.pressure"
  | "jitter.size"
  | "jitter.slant"
  | "jitter.baseline"
  | `natural.${NaturalFeatureId}`
  | "tool.handAngle"
  | "tool.pressure"
  | "tool.inkLevel"
  | "tool.leadSharpness"
  | "tool.width";

export interface SettingSpec {
  readonly id: SettingId;
  readonly label: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  /** Step of the panel's slider. */
  readonly step: number;
  /** The largest change one adjustment may make, so an agent's step stays small. */
  readonly maxChange: number;
}

/** Every adjustable hand setting with its range; the panel and the adjustments both read it. */
export const SETTINGS: readonly SettingSpec[] = [
  { id: "slant", label: "Slant", unit: "degrees", min: -30, max: 30, step: 0.5, maxChange: 10 },
  { id: "size", label: "Size", unit: "units per em", min: 16, max: 120, step: 1, maxChange: 24 },
  { id: "letterGap", label: "Letter gap", unit: "em", min: -0.1, max: 0.4, step: 0.005, maxChange: 0.1 },
  { id: "wordGap", label: "Word gap", unit: "em", min: 0.1, max: 1, step: 0.01, maxChange: 0.2 },
  { id: "lineHeight", label: "Line height", unit: "em", min: 1, max: 3, step: 0.05, maxChange: 0.5 },
  { id: "baselineWander", label: "Baseline wander", unit: "em", min: 0, max: 0.1, step: 0.002, maxChange: 0.03 },
  { id: "jitterScale", label: "Overall jitter", unit: "times", min: 0, max: 3, step: 0.05, maxChange: 1 },
  { id: "jitter.starts", label: "Jitter of starts", unit: "em", min: 0, max: 0.08, step: 0.001, maxChange: 0.03 },
  { id: "jitter.ends", label: "Jitter of ends", unit: "em", min: 0, max: 0.08, step: 0.001, maxChange: 0.03 },
  { id: "jitter.curvature", label: "Jitter of curves", unit: "em", min: 0, max: 0.08, step: 0.001, maxChange: 0.03 },
  { id: "jitter.width", label: "Jitter of letter width", unit: "share", min: 0, max: 0.2, step: 0.005, maxChange: 0.05 },
  { id: "jitter.gaps", label: "Jitter of letter gaps", unit: "em", min: 0, max: 0.15, step: 0.005, maxChange: 0.05 },
  { id: "jitter.pressure", label: "Jitter of pressure", unit: "share", min: 0, max: 0.5, step: 0.01, maxChange: 0.15 },
  { id: "jitter.size", label: "Jitter of letter size", unit: "share", min: 0, max: 0.2, step: 0.005, maxChange: 0.05 },
  { id: "jitter.slant", label: "Jitter of letter slant", unit: "degrees", min: 0, max: 8, step: 0.1, maxChange: 2 },
  { id: "jitter.baseline", label: "Jitter of height on the baseline", unit: "em", min: 0, max: 0.06, step: 0.001, maxChange: 0.02 },
  { id: "natural.speed", label: "Pen speed rises and falls", unit: "0 to 1", min: 0, max: 1, step: 0.05, maxChange: 0.5 },
  { id: "natural.drift", label: "Letters drift together along a line", unit: "0 to 1", min: 0, max: 1, step: 0.05, maxChange: 0.5 },
  { id: "natural.shape", label: "Letters vary as your samples did", unit: "0 to 1", min: 0, max: 1, step: 0.05, maxChange: 0.5 },
  { id: "natural.context", label: "Letters follow the one before", unit: "0 to 1", min: 0, max: 1, step: 0.05, maxChange: 0.5 },
  { id: "tool.handAngle", label: "Hand angle", unit: "degrees", min: 20, max: 90, step: 1, maxChange: 20 },
  { id: "tool.pressure", label: "Pressure", unit: "0 to 1", min: 0, max: 1, step: 0.01, maxChange: 0.3 },
  { id: "tool.inkLevel", label: "Ink level", unit: "0 to 1", min: 0, max: 1, step: 0.01, maxChange: 0.3 },
  { id: "tool.leadSharpness", label: "Lead sharpness", unit: "0 to 1", min: 0, max: 1, step: 0.01, maxChange: 0.3 },
  { id: "tool.width", label: "Line width", unit: "em", min: 0.01, max: 0.1, step: 0.001, maxChange: 0.03 },
];

/** A change to one glyph's form, on every variant of it. */
export type GlyphChange = "width" | "height" | "tail" | "slant" | "raise" | "advance" | "spread" | `variation.${VariationKind | "all"}`;

export interface GlyphChangeSpec {
  readonly label: string;
  /** "scale": change is a factor; "add": change is added, in `unit`. */
  readonly kind: "scale" | "add";
  readonly unit: string;
  readonly min: number;
  readonly max: number;
}

export const GLYPH_CHANGES: Readonly<Record<GlyphChange, GlyphChangeSpec>> = {
  width: { label: "Widen or narrow the letter", kind: "scale", unit: "factor", min: 0.5, max: 2 },
  height: { label: "Make the part above the baseline taller or shorter", kind: "scale", unit: "factor", min: 0.5, max: 2 },
  tail: { label: "Make the part below the baseline longer or shorter", kind: "scale", unit: "factor", min: 0.5, max: 2 },
  slant: { label: "Lean the letter forward (positive) or back", kind: "add", unit: "degrees", min: -15, max: 15 },
  raise: { label: "Move the letter up (positive) or down", kind: "add", unit: "em", min: -0.2, max: 0.2 },
  advance: { label: "Add space after the letter", kind: "add", unit: "em", min: -0.2, max: 0.2 },
  spread: { label: "Make this letter vary more or less", kind: "scale", unit: "factor", min: 0.5, max: 2 },
  "variation.all": { label: "Add to how much this letter varies overall", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.starts": { label: "Add to how much this letter's stroke starts wander", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.ends": { label: "Add to how much this letter's stroke ends wander", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.curvature": { label: "Add to how much this letter's curves bow", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.width": { label: "Add to how much this letter's width varies", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.size": { label: "Add to how much this letter's size varies", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.slant": { label: "Add to how much this letter's lean varies", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
  "variation.baseline": { label: "Add to how much this letter moves off the baseline", kind: "add", unit: "times the hand's jitter", min: -2, max: 2 },
};

/**
 * One small change. Without `glyph`, `setting` is a SettingId and `change` is added to it.
 * With `glyph` (a character or symbol name), `setting` is a GlyphChange.
 * Examples: { glyph: "y", setting: "tail", change: 1.2 }, { setting: "slant", change: -2 }.
 */
export interface Adjustment {
  readonly glyph?: string;
  readonly setting: string;
  readonly change: number;
}

export interface AppliedAdjustment {
  readonly adjustment: Adjustment;
  /** Applying this takes the change back. */
  readonly inverse: Adjustment;
}

export interface AdjustResult {
  readonly hand: Hand;
  readonly applied: readonly AppliedAdjustment[];
  /** The inverses in reverse order: apply them to undo the whole list. */
  readonly undo: readonly Adjustment[];
}

export interface AdjustProblem {
  readonly index: number;
  readonly problem: string;
}

function spec(id: string): SettingSpec | undefined {
  return SETTINGS.find((s) => s.id === id);
}

function isGlyphChange(v: string): v is GlyphChange {
  return Object.hasOwn(GLYPH_CHANGES, v);
}

/** The current value of a setting; tool settings read the hand's current tool. */
export function readSetting(hand: Hand, id: SettingId): number {
  if (id.startsWith("natural.")) return hand.settings.natural[id.slice(8) as NaturalFeatureId].amount;
  if (id.startsWith("jitter.")) return hand.settings.jitter[id.slice(7) as keyof JitterAmounts];
  if (id.startsWith("tool.")) return findTool({ hand })[id.slice(5) as "handAngle" | "pressure" | "inkLevel" | "leadSharpness" | "width"];
  return hand.settings[id as "slant" | "size" | "letterGap" | "wordGap" | "lineHeight" | "baselineWander" | "jitterScale"];
}

/** The hand with one setting at a value inside its range; throws HandError outside it. */
export function setSetting(hand: Hand, id: SettingId, value: number): Hand {
  const s = spec(id);
  if (!s) throw new HandError({ path: "setting", problem: `no setting named "${String(id).slice(0, 32)}"` });
  if (!Number.isFinite(value) || value < s.min || value > s.max) {
    throw new HandError({ path: id, problem: `must be between ${s.min} and ${s.max}, got ${value}` });
  }
  if (id.startsWith("tool.")) {
    const name = hand.settings.tool;
    const tool: ToolProfile = { ...findTool({ hand }), [id.slice(5)]: value };
    return { ...hand, tools: { ...hand.tools, [name]: tool } };
  }
  if (id.startsWith("natural.")) {
    const k = id.slice(8) as NaturalFeatureId;
    const natural = { ...hand.settings.natural, [k]: { ...hand.settings.natural[k], amount: value } };
    return { ...hand, settings: { ...hand.settings, natural } };
  }
  const settings: HandSettings = id.startsWith("jitter.")
    ? { ...hand.settings, jitter: { ...hand.settings.jitter, [id.slice(7)]: value } }
    : { ...hand.settings, [id]: value };
  return { ...hand, settings };
}

/** Turns one way of making writing natural on or off. */
export function setNatural(hand: Hand, feature: NaturalFeatureId, on: boolean): Hand {
  if (!(NATURAL_FEATURES as readonly string[]).includes(feature)) {
    throw new HandError({ path: "natural", problem: `no feature named "${String(feature).slice(0, 32)}"` });
  }
  const natural = { ...hand.settings.natural, [feature]: { ...hand.settings.natural[feature], on } };
  return { ...hand, settings: { ...hand.settings, natural } };
}

/** A letter's multiplier for one kind, or its overall one, as stored (1 when unset). */
export function readVariation(glyph: Glyph, kind: VariationKind | "all"): number {
  return glyph.variation?.[kind] ?? 1;
}

/** The glyph with one variation multiplier set; out-of-range values are refused when the glyph is checked. */
export function withVariation(glyph: Glyph, kind: VariationKind | "all", value: number): Glyph {
  return { ...glyph, variation: { ...glyph.variation, [kind]: Math.round(value * 1e4) / 1e4 } };
}

function mapGlyph(glyph: Glyph, f: (q: { x: number; y: number }) => { x: number; y: number }): Glyph {
  const paths: GlyphPath[] = glyph.paths.map((path) => path.map((q) => ({ ...q, ...f(q) })));
  // A mode is a step from each point, so it maps as the difference of the moved ends.
  const modes = glyph.modes?.map((m) => ({
    ...m,
    paths: m.paths.map((path, i) =>
      path.map((d, j) => {
        const q = glyph.paths[i]![j]!;
        const a = f(q);
        const b = f({ x: q.x + d.x, y: q.y + d.y });
        return { x: Math.round((b.x - a.x) * 1e4) / 1e4, y: Math.round((b.y - a.y) * 1e4) / 1e4 };
      }),
    ),
  }));
  return {
    ...glyph,
    paths,
    ...(modes ? { modes } : {}),
    ...(glyph.entry ? { entry: f(glyph.entry) } : {}),
    ...(glyph.exit ? { exit: f(glyph.exit) } : {}),
  };
}

function changeGlyph(glyph: Glyph, change: GlyphChange, v: number): Glyph {
  switch (change) {
    case "width":
      return { ...mapGlyph(glyph, (q) => ({ x: q.x * v, y: q.y })), advance: glyph.advance * v };
    case "height":
      return mapGlyph(glyph, (q) => ({ x: q.x, y: q.y < 0 ? q.y * v : q.y }));
    case "tail":
      if (!glyph.paths.some((p) => p.some((q) => q.y > 0))) {
        throw new HandError({ path: "tail", problem: "this glyph has no ink below the baseline" });
      }
      return mapGlyph(glyph, (q) => ({ x: q.x, y: q.y > 0 ? q.y * v : q.y }));
    case "slant": {
      const t = Math.tan((v * Math.PI) / 180);
      return mapGlyph(glyph, (q) => ({ x: q.x - q.y * t, y: q.y }));
    }
    case "raise":
      return mapGlyph(glyph, (q) => ({ x: q.x, y: q.y - v }));
    case "advance":
      return { ...glyph, advance: glyph.advance + v };
    case "spread":
      return withVariation(glyph, "all", readVariation(glyph, "all") * v);
    default: {
      const kind = change.slice(10) as VariationKind | "all";
      return withVariation(glyph, kind, readVariation(glyph, kind) + v);
    }
  }
}

function inverseOf(a: Adjustment): Adjustment {
  const scale = a.glyph !== undefined && isGlyphChange(a.setting) && GLYPH_CHANGES[a.setting].kind === "scale";
  return { ...a, change: scale ? 1 / a.change : -a.change };
}

function applyOne(hand: Hand, a: Adjustment): Hand {
  if (typeof a !== "object" || a === null || typeof a.setting !== "string" || typeof a.change !== "number" || !Number.isFinite(a.change)) {
    throw new HandError({ path: "adjustment", problem: "needs a setting name and a finite change" });
  }
  if (a.glyph === undefined) {
    const s = spec(a.setting);
    if (!s) throw new HandError({ path: "setting", problem: `no hand setting named "${a.setting.slice(0, 32)}"` });
    if (Math.abs(a.change) > s.maxChange) {
      throw new HandError({ path: s.id, problem: `a change of at most ${s.maxChange} ${s.unit} at a time` });
    }
    return setSetting(hand, s.id, readSetting(hand, s.id) + a.change);
  }
  if (!isGlyphChange(a.setting)) throw new HandError({ path: "setting", problem: `no glyph change named "${a.setting.slice(0, 32)}"` });
  const g = GLYPH_CHANGES[a.setting];
  if (a.change < g.min || a.change > g.max) {
    throw new HandError({ path: a.setting, problem: `change must be between ${g.min} and ${g.max} (${g.unit})` });
  }
  if (g.kind === "scale" && a.change === 0) throw new HandError({ path: a.setting, problem: "a factor cannot be 0" });
  const found = glyphsFor(hand, a.glyph);
  if (!found) throw new HandError({ path: "glyph", problem: `the hand has no glyph for "${a.glyph.slice(0, 32)}"` });
  const variants = found.variants.map((v, i) => validateGlyph(changeGlyph(v, a.setting as GlyphChange, a.change), `glyphs.${found.key}[${i}]`));
  return { ...hand, glyphs: { ...hand.glyphs, [found.key]: variants } };
}

/** Applies the list in order; throws HandError naming the first bad item, leaving nothing applied. */
export function applyAdjustments(hand: Hand, adjustments: readonly Adjustment[]): AdjustResult {
  let out = hand;
  const applied: AppliedAdjustment[] = [];
  adjustments.forEach((a, index) => {
    try {
      out = applyOne(out, a);
    } catch (e) {
      if (e instanceof HandError) throw new HandError({ path: `adjustments[${index}].${e.path}`, problem: e.message.replace(/^handstil: [^:]*: /, "") });
      throw e;
    }
    applied.push({ adjustment: a, inverse: inverseOf(a) });
  });
  validateHand(out);
  return { hand: out, applied, undo: applied.map((x) => x.inverse).reverse() };
}

/** Every problem in the list, checked in order as if applied; an empty list means all would apply. */
export function checkAdjustments(hand: Hand, adjustments: readonly Adjustment[]): AdjustProblem[] {
  const problems: AdjustProblem[] = [];
  let out = hand;
  adjustments.forEach((a, index) => {
    try {
      out = applyOne(out, a);
    } catch (e) {
      if (!(e instanceof HandError)) throw e;
      problems.push({ index, problem: e.message.replace(/^handstil: /, "") });
    }
  });
  return problems;
}
