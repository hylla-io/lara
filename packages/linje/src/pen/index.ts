/** linje/pen: browser pen capture. Kept out of the main entry so non-browser users never load DOM code. */
export { attachPen, type AttachPenOptions, type EndInfo, type PenAttachment } from "./dom.ts";
export {
  type CancelReason,
  type CaptureCore,
  type CaptureCoreOptions,
  type CaptureCounters,
  type CaptureEvent,
  createCaptureCore,
  defaultPalmRule,
  defaultSnapOptions,
  deviceOf,
  type HoldEvent,
  type HoverEvent,
  type HoverPoint,
  type PalmRule,
  type PenEvent,
  type PointerPoint,
  type PointerRecord,
  type SnapOptions,
  type SnapSetting,
  type StrokeStyle,
} from "./core.ts";
export {
  boxGap,
  createRecentStrokes,
  defaultRunOptions,
  inWritingRun,
  type RecentStroke,
  type RecentStrokes,
  type RunOptions,
  strokeSize,
  type WritingContext,
} from "./run.ts";
