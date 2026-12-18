/** lara-lastest: the blind reading test of handwritten pages. */
export {
  checkTruth,
  loadTestSet,
  OWN_LICENCE,
  type PageImage,
  PUBLIC_LICENCES,
  type SetFiles,
  type Source,
  SOURCES,
  type TestItem,
  TestSetError,
  TRUTH_SUFFIX,
  type TruthFile,
  type TruthLine,
} from "./testset.ts";
export { type BlickaContestant, checkContestants, type Contestant, type DirectContestant, type DirectRead, type DirectReading } from "./contestants.ts";
export { mathpix, mathpixBody, MathpixError, type MathpixErrorKind, type MathpixFetch, type MathpixOptions, MATHPIX_URL, MATHPIX_USD_PER_IMAGE, textToBlocks } from "./mathpix.ts";
export { CONDITIONS, type Condition, jsonlResults, latestResults, memoryResults, type ResultFile, type ResultLine, type ResultStore, resultKey } from "./results.ts";
export { type IntentFile, type IntentLine, type IntentStore, jsonlIntents, memoryIntents, unsettled, unsettledUsd, type Unsettled } from "./intents.ts";
export { DEFAULT_CAP_USD, IntentError, planTasks, run, type RunOptions, type RunSummary, spentUsd } from "./runner.ts";
export { opaqueId, shuffled } from "./seed.ts";
export {
  alignLines,
  type ContestantSummary,
  type ItemScore,
  type Line,
  type Misreading,
  readingLines,
  sameLine,
  scoreResult,
  scoreRun,
  summariseScores,
  truthLines,
  worstMisreadings,
} from "./scoring.ts";
export { renderReport, type ReportOptions } from "./report.ts";
export {
  buildContestants,
  type ContestantSpec,
  DEFAULT_CONTESTANTS,
  missingEnv,
  neededEnv,
  parseContestantSpecs,
  parseStyle,
} from "./setup.ts";
