/**
 * The pure core of pen capture: plain pointer records in, stroke events out. No DOM here, so
 * the palm rule and the sample building are tested as data.
 */
import { createRandom, type Random } from "../slump.ts";
import type { Device, Sample, Stroke, StrokeMeta, Tool } from "../stroke.ts";

/** The position and sensor channels of one pointer reading, in element coordinates. */
export interface PointerPoint {
  readonly x: number;
  readonly y: number;
  /** Event time in milliseconds, on any clock that only moves forward. */
  readonly timeStamp: number;
  readonly pressure: number;
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
}

/** One pointer event as plain data. */
export interface PointerRecord extends PointerPoint {
  readonly kind: "down" | "move" | "up" | "cancel";
  readonly pointerId: number;
  /** "pen", "touch", "mouse", or another value a browser may send. */
  readonly pointerType: string;
  /** The button that changed, for "down"; only the main button (0) draws. */
  readonly button?: number;
  /** The coalesced readings of a "move", oldest first; they replace the record's own reading. */
  readonly coalesced?: readonly PointerPoint[];
}

/** Simple palm rejection, as tunable data. */
export interface PalmRule {
  /** Whether a finger draws at all. */
  readonly touch: "draw" | "ignore";
  readonly mouse: "draw" | "ignore";
  /** A finger is ignored for this long after any pen reading, hover included. */
  readonly penGraceMs: number;
}

export const defaultPalmRule: PalmRule = { touch: "draw", mouse: "draw", penGraceMs: 1500 };

export interface StrokeStyle {
  readonly tool: Tool;
  readonly color: string;
  readonly baseWidth: number;
}

export type CancelReason = "pointer-cancel" | "palm" | "gesture" | "detached";

export type CaptureEvent =
  /** `stroke.samples` grows as the stroke goes on; read it, do not keep it. */
  | { readonly type: "start"; readonly pointerId: number; readonly stroke: Stroke }
  | { readonly type: "point"; readonly pointerId: number; readonly stroke: Stroke; readonly added: readonly Sample[] }
  /** The finished stroke; its samples no longer change. */
  | { readonly type: "end"; readonly pointerId: number; readonly stroke: Stroke }
  | { readonly type: "cancel"; readonly pointerId: number; readonly stroke: Stroke; readonly reason: CancelReason };

export interface CaptureCoreOptions {
  /** Read at the start of each stroke, so a tool change applies to the next stroke. */
  readonly style: () => StrokeStyle;
  /** Seeds the stream that gives each stroke its own seed. */
  readonly seed: number;
  readonly palm?: Partial<PalmRule>;
  /** Makes stroke ids; the default counts up from "s1". */
  readonly makeId?: () => string;
}

export interface CaptureCore {
  handle(record: PointerRecord): CaptureEvent[];
  /** Cancels every stroke in progress. */
  cancelAll(reason: CancelReason): CaptureEvent[];
  readonly activeCount: number;
}

interface Active {
  readonly meta: StrokeMeta;
  readonly samples: Sample[];
  readonly stroke: Stroke;
  readonly startTime: number;
  readonly withTilt: boolean;
  readonly withAngle: boolean;
}

export function deviceOf(pointerType: string): Device | undefined {
  if (pointerType === "pen") return "pencil";
  if (pointerType === "touch") return "touch";
  if (pointerType === "mouse") return "mouse";
  return undefined;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function createCaptureCore(options: CaptureCoreOptions): CaptureCore {
  const palm: PalmRule = { ...defaultPalmRule, ...options.palm };
  const random: Random = createRandom(options.seed);
  let counter = 0;
  const makeId = options.makeId ?? (() => `s${++counter}`);
  const active = new Map<number, Active>();
  let lastPenAt: number | undefined;

  const cancel = (pointerId: number, reason: CancelReason): CaptureEvent[] => {
    const a = active.get(pointerId);
    if (!a) return [];
    active.delete(pointerId);
    return [{ type: "cancel", pointerId, stroke: a.stroke, reason }];
  };

  const toSample = (a: Active, p: PointerPoint): Sample => {
    const prev = a.samples[a.samples.length - 1];
    const sample: Sample = {
      x: p.x,
      y: p.y,
      t: Math.max(prev?.t ?? 0, p.timeStamp - a.startTime),
      pressure: clamp(Number.isFinite(p.pressure) ? p.pressure : 0.5, 0, 1),
      ...(a.withTilt
        ? {
            tiltX: clamp(p.tiltX ?? prev?.tiltX ?? 0, -90, 90),
            tiltY: clamp(p.tiltY ?? prev?.tiltY ?? 0, -90, 90),
          }
        : {}),
      ...(a.withAngle
        ? {
            altitude: clamp(p.altitudeAngle ?? prev?.altitude ?? Math.PI / 2, 0, Math.PI / 2),
            azimuth: clamp(p.azimuthAngle ?? prev?.azimuth ?? 0, 0, 2 * Math.PI),
          }
        : {}),
    };
    return sample;
  };

  const append = (a: Active, points: readonly PointerPoint[]): Sample[] => {
    const added: Sample[] = [];
    for (const p of points) {
      const s = toSample(a, p);
      const prev = a.samples[a.samples.length - 1];
      if (prev && prev.x === s.x && prev.y === s.y && prev.t === s.t) continue;
      a.samples.push(s);
      added.push(s);
    }
    return added;
  };

  const allowed = (device: Device, timeStamp: number): boolean => {
    if (device === "pencil") return true;
    if (device === "mouse") return palm.mouse === "draw";
    if (palm.touch === "ignore") return false;
    return lastPenAt === undefined || timeStamp - lastPenAt > palm.penGraceMs;
  };

  const start = (r: PointerRecord, device: Device): CaptureEvent[] => {
    const events: CaptureEvent[] = [...cancel(r.pointerId, "pointer-cancel")];
    if (device === "touch") {
      // A second finger means a gesture or a palm: drop the finger stroke and do not start one.
      const touching = [...active.entries()].filter(([, a]) => a.meta.device === "touch");
      if (touching.length > 0) {
        for (const [id] of touching) events.push(...cancel(id, "gesture"));
        return events;
      }
    }
    const style = options.style();
    const meta: StrokeMeta = {
      id: makeId(),
      tool: style.tool,
      color: style.color,
      baseWidth: style.baseWidth,
      seed: Math.floor(random.next() * 4294967296) >>> 0,
      device,
    };
    const samples: Sample[] = [];
    const a: Active = {
      meta,
      samples,
      stroke: { meta, samples },
      startTime: r.timeStamp,
      withTilt: device === "pencil" && r.tiltX !== undefined && r.tiltY !== undefined,
      withAngle: device === "pencil" && r.altitudeAngle !== undefined && r.azimuthAngle !== undefined,
    };
    active.set(r.pointerId, a);
    append(a, [r]);
    events.push({ type: "start", pointerId: r.pointerId, stroke: a.stroke });
    return events;
  };

  const handle = (r: PointerRecord): CaptureEvent[] => {
    const device = deviceOf(r.pointerType);
    if (device === undefined) return [];
    const events: CaptureEvent[] = [];
    if (device === "pencil") {
      lastPenAt = r.timeStamp;
      for (const [id, a] of [...active.entries()]) {
        if (a.meta.device === "touch") events.push(...cancel(id, "palm"));
      }
    }
    switch (r.kind) {
      case "down":
        if ((r.button ?? 0) !== 0 || !allowed(device, r.timeStamp)) return events;
        events.push(...start(r, device));
        return events;
      case "move": {
        const a = active.get(r.pointerId);
        if (!a) return events;
        const points = r.coalesced && r.coalesced.length > 0 ? r.coalesced : [r];
        const added = append(a, points);
        if (added.length > 0) events.push({ type: "point", pointerId: r.pointerId, stroke: a.stroke, added });
        return events;
      }
      case "up": {
        const a = active.get(r.pointerId);
        if (!a) return events;
        active.delete(r.pointerId);
        const stroke: Stroke = Object.freeze({ meta: a.meta, samples: Object.freeze([...a.samples]) });
        events.push({ type: "end", pointerId: r.pointerId, stroke });
        return events;
      }
      case "cancel":
        events.push(...cancel(r.pointerId, "pointer-cancel"));
        return events;
    }
  };

  return {
    handle,
    cancelAll(reason) {
      return [...active.keys()].flatMap((id) => cancel(id, reason));
    },
    get activeCount() {
      return active.size;
    },
  };
}
