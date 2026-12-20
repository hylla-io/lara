/**
 * lara-sida: the iPad page. The browser entries are `open-page.ts` (the root: the Library, `library-page.ts`, or the notebook at ?page=), `ink-page.ts` (the notebook, an endless canvas), `paj-page.ts`, `map-page.ts`, `hand-page.ts` and `settings-page.ts` (each mounts the shell, shell.ts; see SHELL.md), and `theme-boot.ts`;
 * this entry holds the pure parts and the layout lara-server bundles and serves.
 */
import { join } from "node:path";

export {
  addStroke,
  applyOp,
  clearAll,
  emptyInk,
  eraseStrokes,
  type InkAction,
  type InkOp,
  type InkState,
  type InkStep,
  redo,
  UNDO_LIMIT,
  undo,
  visibleStrokes,
} from "./history.ts";
export { createTapRecogniser, defaultTapRule, type TapAction, type TapInput, type TapRecogniser, type TapResult, type TapRule } from "./gestures.ts";
export {
  dismissRefused,
  emptyOutbox,
  enqueue,
  isFull,
  isUnreachable,
  type OutboxState,
  type Refused,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  type SendOutcome,
  type SendResult,
  settle,
  syncStatus,
  take,
} from "./outbox.ts";
export { afterPencilTap, choose, INK_COLOR, INK_TOOLS, type InkTool, palmRuleFor, styleFor, type ToolChoice } from "./tools.ts";
export { REASON_MAX, refusalReason, refusedExport, refusedNotice, sendResultFor, serverWords } from "./refused.ts";
export { describePencil, parsePencilDetail, PENCIL_EVENT, type PencilDetail, type PencilHover } from "./pencil.ts";
export { distanceToStroke, type Point, strokesHit } from "./erase.ts";
export { createRateMeter, type RateMeter } from "./meter.ts";
export { type Rect, lassoSelect, type LassoOptions, pointInPolygon, rectContains, strokesBox } from "./lasso.ts";
export { createPanRecogniser, type PanInput, type PanRecogniser } from "./pan.ts";
export { type MoveStep, moveStrokes } from "./history.ts";
export {
  API_CONFIG,
  API_PAGES,
  API_READ,
  API_READINGS,
  configForStatus,
  correctBody,
  correctPath,
  type CorrectReason,
  epochMs,
  type NotebookConfig,
  pageLabel,
  type PageInfo,
  parseBlock,
  parseConfig,
  parsePage,
  parsePageList,
  parsePageReply,
  parseReading,
  parseReadings,
  parseRecord,
  readBody,
  readFailure,
  type ReaderState,
  type ReadingRecord,
  type ReadRequest,
  recordFromReply,
  renameBody,
  renamePath,
  shownBlocks,
  TITLE_MAX,
  unreadIds,
} from "./api.ts";
export { type Field, resolveDoubt, type Segment, shownDoubts, splitDoubts } from "./doubts.ts";
export { inkTops, type Placed, stackTops } from "./placement.ts";
export { pngBase64, RASTER_MAX_SIDE, RASTER_MIN_SCALE, RASTER_PAD, RASTER_SCALE, type RasterPlan, rasterPlan, READ_BODY_MAX, shrinkPlan } from "./raster.ts";
export { latexSpeech } from "./latex-speech.ts";
export { doubtLabel, handLabel, othersLabel, spokenPiece } from "./labels.ts";
export { paperHeight, parseRuling, type Ruling, RULING_KEY, RULINGS } from "./ruling.ts";
export { createMeasuredGlyphs, fontCss, fontsById, MATH_FONT_FAMILY, markedIds, type Measurer, mathSvgItems, type SvgItem, type SvgPicture, type SvgText, type TextMeasure } from "./math-svg.ts";
export { handPicture, type HandPicture, handSeed, handText, inHand } from "./hand.ts";
export { type HandMath, type HandMathText, kvotGlyphs, mathInHand, penLine } from "./hand-math.ts";
export {
  type Advice, adviseBody, API_HAND, API_HAND_ADVISE, API_HAND_TRACE, type FracBox, handFailure, handOf, handPutBody, type LeftOut, progressApart, progressJoined, parseAdvice, parseStoredHand,
  parseTrace, type PhotoPlace, type Proposal, type StoredHand, type Trace, type TracedWriting, traceBody,
} from "./hand-api.ts";
export {
  createHandSaver, DEVICE_FULL, type HandSaver, LOCAL_KEY, type LocalCopy, localCopyText, parseLocalCopy, SAVE_DELAY_MS, type SaverDeps, type SaveState, saveStateText,
  type StartingHand, startingHand,
} from "./hand-save.ts";
export {
  acceptedSamples, addedWords, type Decision, decide, decisionSummary, keyForChar, leftOutWords, overlayPath, type TraceItem, traceItems, traceResult,
} from "./trace-samples.ts";
export {
  accepted, adjustmentWords, type AdviceItem, type AdviceState, adviceState, type AdviceStatus, previewNames, previewPair, previewText, refusedOnApply, rejected, undone,
} from "./advice.ts";
export { dataUrlParts, PHOTO_MAX_SIDE, photoSize } from "./photo.ts";
export { serverError, serverMessage } from "./server-words.ts";
export {
  asConcept, asCourse, asGame, asGraph, asProblem, asTrack, courseHref, fitMap, knowWords, type MapModel, type MapNode, mapOfConcept, mapOfCourse, mapOfUnit, mapOfUnits,
  masteryWords, parseRoute, parseView, type Route, routeHash, routePath, splitMath, todayLede,
} from "./course-data.ts";
export { askBody, asTutorReply, asTutorState, followUps, parseAbout } from "./tutor-data.ts";
export {
  API_CHECK_STEPS, checkStepsBody, checkStepsFailure, markText, mathLines, type StepMark, stepMarkAttrs, stepMarks, type StepsCheck, stepsAnnouncement,
} from "./steps-check.ts";
export { crossings, layerOf, layoutMap, type LayoutSize, MAP_SIZE, mapSizeFor, type MapLayout, orderLayers, type PlacedEdge, type PlacedNode, type Prereq, studyOrderOf } from "./graph-layout.ts";
export { createDragPan, DRAG_THRESHOLD, type DragInput, type DragPan } from "./map-pan.ts";
export {
  API_HIDE,
  API_SHOW,
  API_STROKES,
  fromWire,
  isPageId,
  MAX_IDS,
  parseIds,
  parseSavedOutbox,
  parseStrokeList,
  requestFor,
  type SavedOutbox,
  saveOutboxText,
  toWire,
  type WireOp,
} from "./wire.ts";

/** The canvas contract (GET /api/canvas and the rest), so the server can read what the page sends with the page's own readers. */
export * from "./canvas-api.ts";

/** Where the page's files are, for the server. */
export interface SiteLayout {
  /** Folder of the static files (HTML, CSS), served as they are. */
  readonly staticRoot: string;
  /** Browser entries; each is bundled to /assets/<name>.js. */
  readonly entrypoints: readonly string[];
  /** Folders whose changes call for a new bundle in dev. */
  readonly watch: readonly string[];
  /**
   * Top-level folders of staticRoot left out of the applet's offline copy (the server's
   * /applet/ manifest and the applet pack). A browser still gets them from the server.
   */
  readonly appletSkip: readonly string[];
}

const appDir = join(import.meta.dir, "..");

export const siteLayout: SiteLayout = {
  staticRoot: join(appDir, "site"),
  entrypoints: [join(appDir, "src", "ink-page.ts"), join(appDir, "src", "library-page.ts"), join(appDir, "src", "open-page.ts"), join(appDir, "src", "paj-page.ts"), join(appDir, "src", "course-page.ts"), join(appDir, "src", "tutor-page.ts"), join(appDir, "src", "hand-page.ts"), join(appDir, "src", "settings-page.ts"), join(appDir, "src", "theme-boot.ts"), join(appDir, "src", "help-page.ts")],
  watch: [join(appDir, "src"), join(appDir, "..", "..", "packages")],
  // The design mock-ups are for a person at the Mac, not for the iPad copy.
  appletSkip: ["design"],
};

/** Whether a static path (relative to staticRoot) goes into the applet's offline copy. */
export function inAppletCopy(path: string, layout: Pick<SiteLayout, "appletSkip"> = siteLayout): boolean {
  return !layout.appletSkip.some((dir) => path === dir || path.startsWith(dir + "/"));
}
