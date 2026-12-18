/** Browser capture: Pointer Events on one element, fed to the pure capture core. */
import type { Stroke } from "../stroke.ts";
import type { Sample } from "../stroke.ts";
import {
  type CancelReason,
  type CaptureEvent,
  createCaptureCore,
  type PalmRule,
  type PointerPoint,
  type PointerRecord,
  type StrokeStyle,
} from "./core.ts";

export interface AttachPenOptions {
  readonly style: () => StrokeStyle;
  /** Seeds stroke seeds; give one to make a session repeatable. Default: from the page clock. */
  readonly seed?: number;
  readonly palm?: Partial<PalmRule>;
  readonly makeId?: () => string;
  readonly onStart?: (stroke: Stroke) => void;
  readonly onPoint?: (stroke: Stroke, added: readonly Sample[]) => void;
  readonly onEnd?: (stroke: Stroke) => void;
  readonly onCancel?: (stroke: Stroke, reason: CancelReason) => void;
}

export interface PenAttachment {
  /** Removes the listeners, cancels strokes in progress and restores touch-action. */
  detach(): void;
}

/** Sensor fields some browsers have and older DOM typings lack. */
type SensorEvent = PointerEvent & { readonly altitudeAngle?: number; readonly azimuthAngle?: number };

function point(e: SensorEvent, origin: DOMRect): PointerPoint {
  const pen = e.pointerType === "pen";
  return {
    x: e.clientX - origin.left,
    y: e.clientY - origin.top,
    timeStamp: e.timeStamp,
    pressure: e.pressure,
    ...(pen ? { tiltX: e.tiltX, tiltY: e.tiltY } : {}),
    ...(pen && typeof e.altitudeAngle === "number" ? { altitudeAngle: e.altitudeAngle } : {}),
    ...(pen && typeof e.azimuthAngle === "number" ? { azimuthAngle: e.azimuthAngle } : {}),
  };
}

function record(e: SensorEvent, kind: PointerRecord["kind"], origin: DOMRect): PointerRecord {
  const coalesced = kind === "move" && typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
  return {
    ...point(e, origin),
    kind,
    pointerId: e.pointerId,
    pointerType: e.pointerType,
    button: e.button,
    ...(coalesced.length > 0 ? { coalesced: coalesced.map((c) => point(c, origin)) } : {}),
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
    ...(options.makeId ? { makeId: options.makeId } : {}),
  });
  const dispatch = (events: readonly CaptureEvent[]): void => {
    for (const ev of events) {
      if (ev.type === "start") options.onStart?.(ev.stroke);
      else if (ev.type === "point") options.onPoint?.(ev.stroke, ev.added);
      else if (ev.type === "end") options.onEnd?.(ev.stroke);
      else options.onCancel?.(ev.stroke, ev.reason);
    }
  };
  const feed = (e: PointerEvent, kind: PointerRecord["kind"]): CaptureEvent[] => {
    const events = core.handle(record(e, kind, element.getBoundingClientRect()));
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

  const previousTouchAction = element.style.touchAction;
  element.style.touchAction = "none";
  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onUp);
  element.addEventListener("pointercancel", onCancel);
  let attached = true;
  return {
    detach() {
      if (!attached) return;
      attached = false;
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointercancel", onCancel);
      element.style.touchAction = previousTouchAction;
      dispatch(core.cancelAll("detached"));
    },
  };
}
