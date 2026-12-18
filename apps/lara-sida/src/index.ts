/**
 * lara-sida: the iPad page. The browser entries are `ink-page.ts` and `paj-page.ts`;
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
  isUnreachable,
  type OutboxState,
  type Refused,
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  type SendOutcome,
  type SendResult,
  settle,
  take,
} from "./outbox.ts";
export { afterPencilTap, choose, INK_COLOR, INK_TOOLS, type InkTool, palmRuleFor, styleFor, type ToolChoice } from "./tools.ts";
export { REASON_MAX, refusalReason, refusedExport, refusedNotice } from "./refused.ts";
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
export { handSeed, handText, inHand } from "./hand.ts";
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

/** Where the page's files are, for the server. */
export interface SiteLayout {
  /** Folder of the static files (HTML, CSS), served as they are. */
  readonly staticRoot: string;
  /** Browser entries; each is bundled to /assets/<name>.js. */
  readonly entrypoints: readonly string[];
  /** Folders whose changes call for a new bundle in dev. */
  readonly watch: readonly string[];
}

const appDir = join(import.meta.dir, "..");

export const siteLayout: SiteLayout = {
  staticRoot: join(appDir, "site"),
  entrypoints: [join(appDir, "src", "ink-page.ts"), join(appDir, "src", "paj-page.ts")],
  watch: [join(appDir, "src"), join(appDir, "..", "..", "packages")],
};
