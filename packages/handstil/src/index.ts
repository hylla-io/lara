/** handstil: handwriting drawn by code, from a tunable ideal hand with smooth seeded jitter. */
export {
  DEFAULT_METRICS,
  DEFAULT_PRESSURE,
  DEFAULT_SETTINGS,
  type Glyph,
  type GlyphPath,
  type GlyphPoint,
  type Hand,
  HAND_FORMAT,
  HAND_FORMAT_VERSION,
  HandError,
  type HandMetrics,
  type HandSettings,
  type JitterAmounts,
  TOOL_PRESETS,
  type ToolProfile,
} from "./form.ts";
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
  setSetting,
  SETTINGS,
  type SettingId,
  type SettingSpec,
} from "./adjust.ts";
export { describeGlyph, describeHand, glyphDistance, type GlyphSummary, type HandSummary } from "./describe.ts";
