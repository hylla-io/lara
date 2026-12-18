/** handstil: handwriting drawn by code, from a tunable ideal hand with smooth seeded jitter. */
export {
  DEFAULT_METRICS,
  DEFAULT_PRESSURE,
  DEFAULT_SETTINGS,
  type Glyph,
  type GlyphPath,
  type GlyphPoint,
  type GlyphVariation,
  type Hand,
  HAND_FORMAT,
  HAND_FORMAT_VERSION,
  HAND_FORMAT_VERSIONS_READ,
  HandError,
  type HandMetrics,
  type HandSettings,
  type JitterAmounts,
  MAX_VARIATION,
  NATURAL_FEATURES,
  type NaturalFeature,
  type NaturalFeatureId,
  type Naturalness,
  type ShapeMode,
  TOOL_PRESETS,
  type ToolProfile,
  VARIATION_KINDS,
  type VariationKind,
} from "./form.ts";
export { migrateHandV1 } from "./migrate.ts";
export { guideLines, type GuideLines } from "./guide.ts";
export { fromTraced, type TracedLetter, type TracedOptions, type TracedResult, type TracedSample, TRACED_LIMITS } from "./traced.ts";
export { lognormalTimes, normalQuantile, relativeSpeeds, speedPressure, strokeTimes } from "./speed.ts";
export { type Drift, driftAt, driftFields, type DriftFields, mixDrift } from "./drift.ts";
export { applyModes, MIN_MODE_SAMPLES, shapeModes, symmetricEigen } from "./shape-space.ts";
export { contextShift, type ContextShift, pullStart } from "./context.ts";
export { variationOf } from "./variation.ts";
export { handFromJson, handToJson, LIMITS, validateGlyph, validateHand, validateSettings, validateTool } from "./validate.ts";
export { arc, compactGlyph, parseCompactPaths } from "./compact.ts";
export { BUILTIN_HAND, SYMBOL_ALIASES } from "./builtin.ts";
export { findTool, type ResolvedTool, resolveTool } from "./tool.ts";
export {
  type CharBox,
  glyphsFor,
  MAX_TEXT,
  type SettingsOverride,
  strokesAt,
  write,
  type WriteOptions,
  type Written,
} from "./write.ts";
export { blendGlyph, type FitResult, type FitSample, fitGlyph, type Normalised, normaliseSample, type NormaliseOptions, resampleCount } from "./fit.ts";
export { createGlyphSource, type GlyphMetrics, type GlyphSource, type MathStyle, stretchGlyph } from "./math.ts";
export { toSvg } from "./svg.ts";
export {
  type Adjustment,
  type AdjustProblem,
  type AdjustResult,
  type AppliedAdjustment,
  applyAdjustments,
  checkAdjustments,
  GLYPH_CHANGES,
  type GlyphChange,
  type GlyphChangeSpec,
  readSetting,
  readVariation,
  setNatural,
  setSetting,
  SETTINGS,
  type SettingId,
  type SettingSpec,
  withVariation,
} from "./adjust.ts";
export { describeGlyph, describeHand, glyphDistance, type GlyphSummary, type HandSummary } from "./describe.ts";
