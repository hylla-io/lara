/** blicka: reads handwriting into text and LaTeX with doubt marks. The caller passes the model. */
export { addUsage, type ImagePart, type Message, type Model, type ModelReply, type ModelRequest, type Part, type TextPart, type Usage } from "./model.ts";
export { BLOCK_KINDS, type Block, type BlockKind, blockContent, type Box, type DoubtMark, READING_VERSION, type Reading } from "./reading.ts";
export { MARK_CLOSE, MARK_OPEN, PROMPTS, REPLY_SCHEMA, REPLY_SCHEMA_NAME } from "./prompts.ts";
export { checkReply, type ReplyCheck } from "./reply.ts";
export {
  firstMessage,
  type ImageInput,
  type PageInput,
  read,
  READ_MAX_CALLS,
  ReadError,
  type ReadErrorKind,
  type ReadOptions,
  type ReadResult,
  type Rasterise,
} from "./read.ts";
export { type StrokesInput, strokesToSvg } from "./strokes.ts";
export {
  type Confusable,
  type Correction,
  type CorrectionKind,
  type CorrectionReason,
  corrections,
  emptyStyle,
  holdsEquation,
  LEARNING,
  type LearningRules,
  learnFrom,
  mathTokens,
  STYLE_SECTION_LIMIT,
  STYLE_VERSION,
  styleSection,
  type StyleSheet,
} from "./style.ts";
export { MARKED_DOUBT_FLOOR, settleDoubt } from "./doubt.ts";
export { agree, alignBlocks, likeness } from "./agree.ts";
export { normaliseLatex, normaliseText } from "./normalise.ts";
export { editDistance } from "./diff.ts";
export { LOOK_ALIKES, looksAlike, type MarkScore, score, type Score, type SetScore, summarise, type Truth } from "./score.ts";
export { blockLines, type LineUnit, pageLines, sameLabel, splitLabel } from "./lines.ts";
export { type ExtractDoubt, type Extraction, extractJson, type FieldMode, repairLatexString, repairValue } from "./extract.ts";
export { LATEX_COMMANDS } from "./latex-commands.ts";
export {
  formatLine,
  REGION_PROMPT_VERSION,
  REGION_SCHEMA,
  REGION_SCHEMA_NAME,
  REGION_SYSTEM,
  type RegionDelivery,
  type RegionHints,
  regionPrompt,
  regionRepairPrompt,
  type RegionWant,
  symbolQuestion,
} from "./region-prompts.ts";
export { findSuspects, HELPFUL_ADDITIONS, readYesNo, type Suspect } from "./region-check.ts";
export {
  checkRegionValue,
  type CheckedRegion,
  type GraphEdge,
  type GraphNode,
  joinLatexLines,
  readRegion,
  type ReadRegionOptions,
  type RegionChecks,
  type RegionDoubt,
  RegionReadError,
  type RegionErrorKind,
  type RegionGraph,
  type RegionKind,
  REGION_LIMITS,
  type RegionMeta,
  type RegionOutcome,
  type RegionResult,
  type RegionVerify,
} from "./region.ts";
