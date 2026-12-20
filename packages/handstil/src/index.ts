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
export { BUILTIN_HAND } from "./builtin.ts";
export { SYMBOL_ALIASES } from "./aliases.ts";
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
export { type Align, ALIGNS, fitText, type FitTextOptions, type FittedText, MAX_FIT_TEXT, normaliseText } from "./layout.ts";
export { flattenSvgPath, MAX_PATH_POINTS, type PathLetter, type PathOptions, writeOnPath, type WrittenOnPath } from "./path.ts";
export {
  checkShapeEdit,
  type Direction,
  DIRECTIONS,
  editGlyph,
  findLoops,
  GLYPH_REGIONS,
  type GlyphPart,
  glyphParts,
  type Loop,
  type OperationSpec,
  type Region,
  REGION_NAMES,
  type RegionName,
  type RegionSpec,
  regionWeights,
  SHAPE_EDITS,
  SHAPE_OPERATIONS,
  type ShapeEditSpec,
  type ShapeOperation,
} from "./regions.ts";
export { type AdjustPreview, previewAdjustments } from "./preview.ts";
export { adoptVariation, MAX_VARIATIONS, variationsOf, type VariationsOptions } from "./variations.ts";
export { blendGlyph, type FitResult, type FitSample, fitGlyph, type Normalised, normaliseSample, type NormaliseOptions, resampleCount } from "./fit.ts";
export { createGlyphSource, type GlyphMetrics, type GlyphSource, type MathStyle, stretchGlyph } from "./math.ts";
export { toSvg } from "./svg.ts";
export {
  ADJUSTABLE_SETTINGS,
  type AdjustableSetting,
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

// ---- training from words, roles and tweaks ----------------------------------------------------
export {
  fitSpacing,
  type LetterPiece,
  pieceStrokes,
  type SegmentBox,
  type SegmentGuides,
  type Segmentation,
  segmentWriting,
  type SegmentMode,
  type SegmentOptions,
  type SpacingFit,
  type SpacingSample,
  type Unsure,
} from "./segment.ts";
export { isMathKey, MATH_PREFIX, mathKey, mathView, scaleGlyph, type ScriptOptions, smallRatio, textKeyOf, withScript } from "./roles.ts";
export {
  checkTweaks,
  GLYPH_TWEAKS,
  type GlyphTweak,
  HAND_TWEAKS,
  type HandTweak,
  MAX_STEPS,
  MAX_TWEAKS,
  patchGlyph,
  type RubOut,
  type Tweak,
  tweakAdjustments,
  type TweakName,
  TWEAK_SCHEMA,
  TWEAK_WORDS,
  tweakWords,
} from "./tweak.ts";
export { foldCaps, foldCapsFromInk, guessGuides, type ReadLetter } from "./caps.ts";
