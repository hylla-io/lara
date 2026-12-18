/** Browser capture: Pointer Events on one element, fed to the pure capture core. */
import type { Shape } from "../shape/types.ts";
import type { Sample, Stroke } from "../stroke.ts";
import {
  type CancelReason,
  type CaptureCounters,
  createCaptureCore,
  type HoverPoint,
  type PalmRule,
  type PenEvent,
  type PointerPoint,
  type PointerRecord,
  type SnapSetting,
  type StrokeStyle,
} from "./core.ts";
import type { WritingContext } from "./run.ts";

export interface AttachPenOptions {
  readonly style: () => StrokeStyle;
  /** Seeds stroke seeds; give one to make a session repeatable. Default: from the page clock. */
  readonly seed?: number;
  readonly palm?: Partial<PalmRule>;
  /** Hold to clean up: off unless set with `enabled: true` and a `minSize` above the writing's size. */
  readonly snap?: SnapSetting;
  readonly makeId?: () => string;
  /**
   * The strokes just before this one (see createRecentStrokes): a stroke in a run of writing then
   * snaps only after the long hold. Note each ended stroke with performance.now() as its end time.
   */
  readonly context?: WritingContext;
  /**
   * A hold is going on: `fraction` (0..1) for a small progress ring; 0 hides it. With snap
   * `progressFrom: "rest"` it starts as the pen comes to rest; otherwise only for a long hold in a
   * run of writing. Lifting or moving before it fills cancels the snap. Show it, do not announce each step.
   */
  readonly onHoldProgress?: (fraction: number) => void;
  readonly onStart?: (stroke: Stroke) => void;
  /** `predicted` is a guessed tail for drawing only; it is never part of the stroke. */
  readonly onPoint?: (stroke: Stroke, added: readonly Sample[], predicted: readonly Sample[]) => void;
  /**
   * After a snap, `stroke` is the clean stroke, under its own id, carrying the writing (see
   * restoreOriginal); `original` is that writing as a stroke, for undo.
   */
  readonly onEnd?: (stroke: Stroke, original?: Stroke, shape?: Shape, info?: EndInfo) => void;
  readonly onCancel?: (stroke: Stroke, reason: CancelReason) => void;
  /** The hold snapped the stroke to a clean shape; draw `stroke` in place of the live ink. */
  readonly onSnap?: (shape: Shape, stroke: Stroke, original: Stroke) => void;
  /** The pen or a second finger changed the snapped shape. */
  readonly onAdjust?: (shape: Shape, stroke: Stroke, constrained: boolean) => void;
  /** The pen lifted after a snap; onEnd follows with the same stroke. */
  readonly onSnapEnd?: (shape: Shape, stroke: Stroke, original: Stroke) => void;
  /** A Pencil above the glass, before it touches. */
  readonly onHover?: (hover: HoverPoint) => void;
  /** The Pencil touched down or left hover range. */
  readonly onHoverEnd?: () => void;
}

/** How a stroke ended: lifted, or cancelled and kept as written (see StrokeStyle.cancel). */
export interface EndInfo {
  readonly ended: "lift" | "cancel";
  readonly reason?: CancelReason;
}

export interface PenAttachment {
  /** Removes the listeners, cancels strokes in progress and restores touch-action. */
  detach(): void;
  /** The capture core's counts so far, for a panel the person reads; nothing is sent. */
  counters(): CaptureCounters;
}

/** Sensor fields some browsers have and older DOM typings lack. */
type SensorEvent = PointerEvent & {
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
  readonly getPredictedEvents?: () => PointerEvent[];
};

function point(e: SensorEvent, origin: DOMRect): PointerPoint {
  const pen = e.pointerType === "pen";
  return {
    x: e.clientX - origin.left,
    y: e.clientY - origin.top,
    screenX: e.clientX,
    screenY: e.clientY,
    timeStamp: e.timeStamp,
    pressure: e.pressure,
    ...(pen ? { tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist } : {}),
    ...(pen && typeof e.altitudeAngle === "number" ? { altitudeAngle: e.altitudeAngle } : {}),
    ...(pen && typeof e.azimuthAngle === "number" ? { azimuthAngle: e.azimuthAngle } : {}),
  };
}

function record(e: SensorEvent, kind: PointerRecord["kind"], origin: DOMRect): PointerRecord {
  // getCoalescedEvents is for secure contexts only (Pointer Events 3 marks it [SecureContext]),
  // so over plain http it is missing and the move's own reading is used.
  const coalesced = kind === "move" && typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
  const predicted = kind === "move" && typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : [];
  return {
    ...point(e, origin),
    kind,
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    button: e.button,
    buttons: e.buttons,
    ...(coalesced.length > 0 ? { coalesced: coalesced.map((c) => point(c, origin)) } : {}),
    ...(predicted.length > 0 ? { predicted: predicted.map((c) => point(c, origin)) } : {}),
  };
}

/**
 * Listens for Pointer Events on `element` and reports strokes through the callbacks.
 * The element gets touch-action: none, so the browser does not pan or zoom while drawing.
 */
export function attachPen(element: HTMLElement, options: AttachPenOptions): PenAttachment {
  const core = createCaptureCore({
    style: options.style,
    seed: options.seed ?? (Math.floor(performance.timeOrigin + performance.now()) >>> 0),
    ...(options.palm ? { palm: options.palm } : {}),
    ...(options.snap !== undefined ? { snap: options.snap } : {}),
    ...(options.makeId ? { makeId: options.makeId } : {}),
    ...(options.context ? { context: options.context } : {}),
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dispatch = (events: readonly PenEvent[]): void => {
    for (const ev of events) {
      switch (ev.type) {
        case "start":
          options.onStart?.(ev.stroke);
          break;
        case "point":
          options.onPoint?.(ev.stroke, ev.added, ev.predicted);
          break;
        case "end":
          options.onEnd?.(ev.stroke, ev.original, ev.shape, ev.reason ? { ended: ev.ended, reason: ev.reason } : { ended: ev.ended });
          break;
        case "cancel":
          options.onCancel?.(ev.stroke, ev.reason);
          break;
        case "snap":
          options.onSnap?.(ev.shape, ev.stroke, ev.original);
          break;
        case "adjust":
          options.onAdjust?.(ev.shape, ev.stroke, ev.constrained);
          break;
        case "snap-end":
          options.onSnapEnd?.(ev.shape, ev.stroke, ev.original);
          break;
        case "hover":
          options.onHover?.(ev.hover);
          break;
        case "hover-end":
          options.onHoverEnd?.();
          break;
        case "hold-progress":
          options.onHoldProgress?.(ev.fraction);
          break;
      }
    }
    schedule();
  };
  // A Pencil held perfectly still can send no events at all, so a timer wakes the hold check.
  // Event timeStamps and performance.now() share the page's time origin.
  function schedule(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const at = core.nextDeadline();
    if (at === undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      dispatch(core.tickAll(performance.now()));
    }, Math.max(0, at - performance.now()));
  }
  const feed = (e: PointerEvent, kind: PointerRecord["kind"]): PenEvent[] => {
    const events = core.handleAll(record(e, kind, element.getBoundingClientRect()));
    dispatch(events);
    return events;
  };
  const onDown = (e: PointerEvent): void => {
    const events = feed(e, "down");
    if (events.some((ev) => ev.type === "start" && ev.pointerId === e.pointerId)) {
      e.preventDefault();
      try {
        element.setPointerCapture(e.pointerId);
      } catch {
        // The pointer may already be gone; the stroke still ends on pointerup or pointercancel.
      }
    }
  };
  const onMove = (e: PointerEvent): void => void feed(e, "move");
  const onUp = (e: PointerEvent): void => void feed(e, "up");
  const onCancel = (e: PointerEvent): void => void feed(e, "cancel");
  const onLeave = (e: PointerEvent): void => void feed(e, "leave");

  const previousTouchAction = element.style.touchAction;
  element.style.touchAction = "none";
  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onUp);
  element.addEventListener("pointercancel", onCancel);
  element.addEventListener("pointerleave", onLeave);
  let attached = true;
  return {
    counters: () => core.counters(),
    detach() {
      if (!attached) return;
      attached = false;
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onCancel);
      element.removeEventListener("pointerleave", onLeave);
      element.style.touchAction = previousTouchAction;
      dispatch(core.cancelAll("detached"));
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
