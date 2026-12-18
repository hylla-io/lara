/** handstil/trainer: collect samples, fit an ideal hand, tune it by hand or by agent. Holds the DOM view. */
export { DEFAULT_QUEUE, charFor, type QueueGroup, type QueueItem, queueItem } from "./queue.ts";
export { judgeSample, sampleDistance, type SlipRule, type SlipVerdict } from "./slip.ts";
export {
  createTrainer,
  currentKey,
  DEFAULT_RULES,
  type EntryStatus,
  entryOf,
  MAX_BATCH,
  SAMPLE_SOURCES,
  type SampleSource,
  step,
  TRAINER_FORMAT,
  TRAINER_FORMAT_VERSION,
  type TrainerAction,
  type TrainerEntry,
  type TrainerRules,
  type TrainerSample,
  type TrainerState,
} from "./state.ts";
export { joinProgress, loadTrainer, saveTrainer, splitProgress, TRAINER_LIMITS } from "./store.ts";
export {
  compareView,
  DEFAULT_FORMULA,
  DEFAULT_SEED_TEXT,
  glyphPaths,
  guideLines,
  letterVariation,
  type LetterVariationView,
  sampleFromBox,
  sampleThumb,
  type TrainerView,
  VARIATION_COUNT,
  VARIATION_LABELS,
  previewFrame,
  valueText,
  variationRow,
  variationRowLabel,
  viewOf,
} from "./view-model.ts";
export { focusFallbacks, focusTarget } from "./focus.ts";
export { TRAINER_STYLES } from "./styles.ts";
export { mountTrainer, type MountTrainerOptions, type TrainerHandle } from "./dom.ts";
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
} from "../adjust.ts";
export { fromTraced, type TracedLetter, type TracedOptions, type TracedResult, type TracedSample, TRACED_LIMITS } from "../traced.ts";
export { describeGlyph, describeHand, glyphDistance, type GlyphSummary, type HandSummary } from "../describe.ts";
export { TRAINER_PEN } from "./pen.ts";
