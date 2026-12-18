/** linje/pen: browser pen capture. Kept out of the main entry so non-browser users never load DOM code. */
export { attachPen, type AttachPenOptions, type PenAttachment } from "./dom.ts";
export {
  type CancelReason,
  type CaptureCore,
  type CaptureCoreOptions,
  type CaptureEvent,
  createCaptureCore,
  defaultPalmRule,
  deviceOf,
  type PalmRule,
  type PointerPoint,
  type PointerRecord,
  type StrokeStyle,
} from "./core.ts";
