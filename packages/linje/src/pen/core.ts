/**
 * The pure core of pen capture: plain pointer records in, stroke events out. No DOM and no clock
 * here, so the palm rule, the sample building, hover and hold-to-clean-up are all tested as data.
 */
import { bounds, distance, type Point } from "../geometry.ts";
import { adjustShape } from "../shape/adjust.ts";
import { canKeepWriting, cleanStroke } from "../shape/clean.ts";
import { type RecogniseOptions, recogniseShape } from "../shape/recognise.ts";
import type { Shape } from "../shape/types.ts";
import { createRandom, type Random } from "../slump.ts";
import { inWritingRun, type RunOptions, type WritingContext } from "./run.ts";
import type { Device, Sample, Stroke, StrokeMeta, Tool } from "../stroke.ts";
import { sampleAltitude } from "../width.ts";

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
  /** Degrees 0..359: barrel roll. Pointer Events give 0 where the hardware or browser has none. */
  readonly twist?: number;
  /**
   * Where the pen is on the screen, in CSS pixels (clientX, clientY). The hold check reads it
   * beside x and y, so a page that scrolls or pans while the pen rests, or moves with the pen,
   * never counts as a hold. Left out, x and y stand for it.
   */
  readonly screenX?: number;
  readonly screenY?: number;
}

/** One pointer event as plain data. */
export interface PointerRecord extends PointerPoint {
  /** "leave" is the pointer leaving the surface, or a pen leaving hover range. */
  readonly kind: "down" | "move" | "up" | "cancel" | "leave";
  readonly pointerId: number;
  /** "pen", "touch", "mouse", or another value a browser may send. */
  readonly pointerType: string;
  /** The button that changed, for "down"; only the main button (0) draws. */
  readonly button?: number;
  /** The buttons held; 0 on a pen that hovers above the glass. */
  readonly buttons?: number;
  /** The coalesced readings of a "move", oldest first; they replace the record's own reading. */
  readonly coalesced?: readonly PointerPoint[];
  /** Where the browser expects the pointer next; drawn as a live tail, never stored. */
  readonly predicted?: readonly PointerPoint[];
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
  /** Whether a hold at the end may clean this stroke up, when the core has snap on. Default: yes, except for the eraser. */
  readonly snap?: boolean;
  /**
   * What a cancelled stroke does (pointercancel, or the same pointer going down again): "keep"
   * ends it as written, through "end" with `ended: "cancel"`; "discard" drops it through
   * "cancel". Default: "keep", except for the eraser. A page sets "discard" for a lasso or any
   * gesture that is not ink. A palm or a two-finger gesture is always dropped.
   */
  readonly cancel?: "keep" | "discard";
}

/**
 * Hold to clean up, as tunable data. It is off unless the caller turns it on and says how big a
 * stroke must be: a hold can only end a stroke whose ink spans at least `minSize`, so writing at
 * the size the page is written in is never redrawn, however slowly it is written.
 */
export interface SnapOptions extends RunOptions {
  readonly enabled: boolean;
  /** How long the pen must stay still, still down, at the end of what it drew, before the stroke snaps. */
  readonly holdMs: number;
  /** How far the pen may wander and still count as still, in screen points. */
  readonly holdRadius: number;
  /**
   * In screen points: the bounding-box diagonal the drawn ink must reach before a hold can snap it.
   * Set it above the size of the writing on the page, so letters and digits never snap.
   */
  readonly minSize: number;
  /**
   * In screen points: how far, in a straight line, the pen must have come in the `holdMs` before it came to rest.
   * A hold is a stop after drawing; a pen moving slowly all along, as in slow writing, never
   * stops in this sense, however long it stays inside `holdRadius`.
   */
  readonly approach: number;
  /** Screen points per stroke unit, read at each check, so the radius stays the same on screen at any zoom. */
  readonly zoom: () => number;
  readonly recognise: Partial<RecogniseOptions>;
  /**
   * How long the pen must stay still before a stroke in a run of writing snaps (see run.ts). A
   * big letter held for a moment is not meant as a shape; a longer, deliberate hold is.
   */
  readonly longHoldMs: number;
  /** How often a long hold reports its progress, so a page can draw a ring the person can lift to cancel. */
  readonly progressStepMs: number;
  /**
   * When the ring starts: "long-hold", only once a stroke in a run of writing has passed the
   * normal hold; "rest", one step after the pen comes to rest on any stroke that would snap, so
   * the person sees every snap coming and can lift or move to stop it.
   */
  readonly progressFrom: "long-hold" | "rest";
  /**
   * The most samples, up to where the pen rests, a stroke may have for a hold to read it as a
   * shape at all. No simple shape (a line, a box, an ellipse, an arc, a curve) is drawn with more:
   * 2400 samples is ten seconds of an Apple Pencil at 240 a second. A longer stroke is writing,
   * and is never run through shape recognition, however often it pauses.
   */
  readonly maxSamples: number;
  /** The longest path, in screen points, a stroke may have for a hold to read it as a shape: 8000, some five screen widths. */
  readonly maxPath: number;
}

/** Snap is off by default; turning it on takes a `minSize` from the caller (see SnapSetting). */
export const defaultSnapOptions: SnapOptions = {
  enabled: false,
  holdMs: 600,
  holdRadius: 4,
  minSize: 48,
  approach: 12,
  zoom: () => 1,
  recognise: {},
  runMs: 1500,
  runGap: 1,
  runSizeRatio: 2.5,
  longHoldMs: 1200,
  progressStepMs: 100,
  progressFrom: "long-hold",
  maxSamples: 2400,
  maxPath: 8000,
};

/** A pen above the glass. Angles fall back to upright and 0 when the browser gives none. */
export interface HoverPoint {
  readonly x: number;
  readonly y: number;
  readonly timeStamp: number;
  /** Radians, 0 flat .. PI/2 upright. */
  readonly altitude: number;
  /** Radians, 0 .. 2*PI. */
  readonly azimuth: number;
  /** Degrees 0..359. */
  readonly twist: number;
}

/**
 * "repeat-down": the pointer of a stroke still open went down again, so its lift was missed.
 * "orphaned": a pen went down while another pen stroke was open (its lift was missed, or the page
 * lost the pointer): there is at most one open pen stroke. "stale": an open stroke heard nothing
 * for `staleMs` while other events came. Each of these three keeps its ink as written.
 */
export type CancelReason = "pointer-cancel" | "palm" | "gesture" | "detached" | "repeat-down" | "orphaned" | "stale";

/** The reasons a cancel keeps its ink for, when the stroke's style keeps cancelled ink. */
const KEEPING_REASONS: ReadonlySet<CancelReason> = new Set<CancelReason>(["pointer-cancel", "repeat-down", "orphaned", "stale"]);

/** How long an open stroke may hear nothing, while other events arrive, before it is ended and kept. */
export const DEFAULT_STALE_MS = 3000;

/**
 * Plain counts of what the core did, for a page to show the person; nothing is sent anywhere.
 * `ended` counts lifts; a cancel that kept its ink counts in `cancelledKept` alone.
 */
export interface CaptureCounters {
  readonly begun: number;
  readonly ended: number;
  readonly cancelledKept: number;
  readonly cancelledDiscarded: number;
  readonly snapped: number;
  /** Readings taken into open strokes, every coalesced reading included. */
  readonly samplesIn: number;
  /** Readings that came only through getCoalescedEvents: those past the first of each move. */
  readonly coalescedSamples: number;
  /** The reason of the last cancel, kept or dropped; "" before any. */
  readonly lastCancelReason: string;
  /** Strokes ended because a pen went down, or the page lost the pointer, while they were open. */
  readonly orphaned: number;
  /** Strokes ended because they heard nothing for `staleMs` while other events came. */
  readonly stale: number;
  /** Times a rest was read for a shape: once at most for each rest, never for a stroke past the bounds. */
  readonly shapeChecks: number;
}

export type CaptureEvent =
  /** `stroke.samples` grows as the stroke goes on; read it, do not keep it. */
  | { readonly type: "start"; readonly pointerId: number; readonly stroke: Stroke }
  | {
      readonly type: "point";
      readonly pointerId: number;
      readonly stroke: Stroke;
      readonly added: readonly Sample[];
      /** Guessed samples after the last real one, for a live tail only; empty when the browser gives none. */
      readonly predicted: readonly Sample[];
    }
  /**
   * The finished stroke; its samples no longer change. After a snap it is the clean stroke under
   * its own id, carrying the writing (restoreOriginal gives it back), with `original` (what was
   * written, for undo) and `shape` beside it.
   */
  | {
      readonly type: "end";
      readonly pointerId: number;
      readonly stroke: Stroke;
      readonly original?: Stroke;
      readonly shape?: Shape;
      /** "lift" for a pen lifted; "cancel" for a cancelled stroke kept as written, with its reason. */
      readonly ended: "lift" | "cancel";
      readonly reason?: CancelReason;
    }
  | { readonly type: "cancel"; readonly pointerId: number; readonly stroke: Stroke; readonly reason: CancelReason }
  /** The hold was long enough: `stroke` is the clean stroke drawn along `shape`; `original` is the ink as written. */
  | { readonly type: "snap"; readonly pointerId: number; readonly shape: Shape; readonly stroke: Stroke; readonly original: Stroke }
  /** The pen or a second finger changed the snapped shape. */
  | { readonly type: "adjust"; readonly pointerId: number; readonly shape: Shape; readonly stroke: Stroke; readonly constrained: boolean }
  /** The pen lifted after a snap; an "end" with the same stroke follows. */
  | { readonly type: "snap-end"; readonly pointerId: number; readonly shape: Shape; readonly stroke: Stroke; readonly original: Stroke };

/** A pen above the glass, apart from strokes, so every CaptureEvent keeps its stroke. */
export type HoverEvent =
  | { readonly type: "hover"; readonly pointerId: number; readonly hover: HoverPoint }
  | { readonly type: "hover-end"; readonly pointerId: number };

/**
 * A long hold in a run of writing going on: `fraction` rises from above 0 to below 1 in steps,
 * and 0 means the hold ended (a move, a lift, a cancel or the snap), so any ring goes away.
 */
export interface HoldEvent {
  readonly type: "hold-progress";
  readonly pointerId: number;
  readonly fraction: number;
}

/** Everything the core reports, in order. */
export type PenEvent = CaptureEvent | HoverEvent | HoldEvent;

/**
 * How a caller sets hold to clean up: false or { enabled: false } keeps it off, as leaving it out
 * does; turning it on needs `minSize`, the size below which ink is taken for writing.
 */
export type SnapSetting =
  | false
  | (Partial<Omit<SnapOptions, "enabled">> & { readonly enabled: false })
  | (Partial<Omit<SnapOptions, "enabled" | "minSize">> & { readonly enabled: true; readonly minSize: number });

export interface CaptureCoreOptions {
  /** Read at the start of each stroke, so a tool change applies to the next stroke. */
  readonly style: () => StrokeStyle;
  /** Seeds the stream that gives each stroke its own seed. */
  readonly seed: number;
  readonly palm?: Partial<PalmRule>;
  /** Hold to clean up: off unless set with `enabled: true` and a `minSize`. */
  readonly snap?: SnapSetting;
  /** Makes stroke ids, the clean stroke of a snap included; the default counts up from "s1". */
  readonly makeId?: () => string;
  /**
   * The strokes just before this one. With it, a stroke in a run of writing snaps only after
   * `longHoldMs`; without it, every stroke keeps the normal hold.
   */
  readonly context?: WritingContext;
  /**
   * An open stroke that has had no event of its own for this long, in record time, is ended and
   * kept when any other record arrives (a lost lift the browser never reported). A snapped stroke
   * held still is exempt. Default DEFAULT_STALE_MS.
   */
  readonly staleMs?: number;
}

export interface CaptureCore {
  /** The stroke events of one record; hover is left out (see handleAll). */
  handle(record: PointerRecord): CaptureEvent[];
  /** Stroke and hover events of one record, in order. */
  handleAll(record: PointerRecord): PenEvent[];
  /**
   * Time passing with no pointer event: a pen held perfectly still may send none, so the host
   * calls this at `nextDeadline()`, with a time on the same clock as the records.
   */
  tick(now: number): CaptureEvent[];
  /** As tick, with long-hold progress events too. */
  tickAll(now: number): PenEvent[];
  /** When a hold would next become long enough or report progress, or undefined when no stroke is waiting on one. */
  nextDeadline(): number | undefined;
  /** Cancels every stroke in progress. */
  cancelAll(reason: CancelReason): CaptureEvent[];
  /**
   * Ends one open stroke whose pointer the page lost (lostpointercapture with no lift), as an
   * orphan: through "end" with `ended: "cancel"` and reason "orphaned", its ink kept.
   */
  orphan(pointerId: number): CaptureEvent[];
  readonly activeCount: number;
  /** A copy of the counts so far. */
  counters(): CaptureCounters;
}

interface Snapped {
  /** The clean stroke's own id, kept through every adjustment. */
  readonly id: string;
  readonly base: Shape;
  readonly original: Stroke;
  /** Samples of the original that were drawing, not holding. */
  readonly drawn: number;
  readonly grab: Point;
  to: Point;
  shape: Shape;
  stroke: Stroke;
}

interface Active {
  readonly meta: StrokeMeta;
  readonly samples: Sample[];
  readonly stroke: Stroke;
  readonly startTime: number;
  /** The record time of this pointer's last event, for the stale check. */
  lastAt: number;
  /** The path drawn so far, in stroke units. */
  pathLength: number;
  readonly withTilt: boolean;
  readonly withAngle: boolean;
  readonly withTwist: boolean;
  readonly snapAllowed: boolean;
  readonly keepOnCancel: boolean;
  /** Where the current stillness began: a reading, its place on screen, its time, and its sample index. */
  anchor: Point;
  anchorScreen: Point | undefined;
  anchorAt: number;
  anchorIndex: number;
  /** A snap was tried at this anchor and found nothing to read. */
  tried: boolean;
  /** The shape found, waiting for the hold to end: in a run of writing, or from the rest with the ring shown. */
  pending?: { readonly shape: Shape; readonly drawn: number; readonly total: number };
  /** Progress steps reported for the pending long hold; 0 when no ring is showing. */
  shown: number;
  snapped?: Snapped;
}

export function deviceOf(pointerType: string): Device | undefined {
  if (pointerType === "pen") return "pencil";
  if (pointerType === "touch") return "touch";
  if (pointerType === "mouse") return "mouse";
  return undefined;
}

/**
 * How far the pen came, straight-line, in the `ms` before reaching sample `index`. The straight
 * distance, not the path, so the tremor of a hand moving slowly does not add up to a journey.
 */
function approachDistance(samples: readonly Sample[], index: number, ms: number): number {
  const until = samples[index]!.t - ms;
  let i = index;
  while (i > 0 && samples[i - 1]!.t >= until) i--;
  return distance(samples[i]!, samples[index]!);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Pointer Events report twist 0 when the hardware has none; a stroke of only zeros keeps no twist channel. */
function finish(a: Active): Stroke {
  const zeroTwist = a.withTwist && a.samples.every((s) => !s.twist);
  const samples = zeroTwist
    ? a.samples.map((s) => {
        const { twist: _drop, ...rest } = s;
        return rest;
      })
    : [...a.samples];
  return Object.freeze({ meta: a.meta, samples: Object.freeze(samples) });
}

/** Azimuth from tilt, by the Pointer Events conversion, for browsers that give only tilt. */
function azimuthFromTilt(tiltX: number, tiltY: number): number {
  if (tiltX === 0 && tiltY === 0) return 0;
  const tx = Math.tan((tiltX * Math.PI) / 180);
  const ty = Math.tan((tiltY * Math.PI) / 180);
  const a = Math.atan2(ty, tx);
  return a < 0 ? a + 2 * Math.PI : a;
}

export function createCaptureCore(options: CaptureCoreOptions): CaptureCore {
  const palm: PalmRule = { ...defaultPalmRule, ...options.palm };
  const snap: SnapOptions = options.snap === false || options.snap === undefined ? defaultSnapOptions : { ...defaultSnapOptions, ...options.snap };
  const random: Random = createRandom(options.seed);
  let counter = 0;
  const makeId = options.makeId ?? (() => `s${++counter}`);
  const active = new Map<number, Active>();
  const hovering = new Set<number>();
  /** Touches that went down after a snap: each one is a finger constraining the shape. */
  const fingers = new Set<number>();
  /**
   * Fingers on the glass now, each with the time of its last reading. A finger starts ink only when it
   * is the only one: once a second finger made the hand a gesture, no finger draws until all have lifted
   * (a finger whose lift was lost counts until it is stale).
   */
  const touchesDown = new Map<number, number>();
  /** Whether the touch going down now is the only finger on the glass. */
  let touchAlone = true;
  let lastPenAt: number | undefined;
  const counts = { begun: 0, ended: 0, cancelledKept: 0, cancelledDiscarded: 0, snapped: 0, samplesIn: 0, coalescedSamples: 0, lastCancelReason: "", orphaned: 0, stale: 0, shapeChecks: 0 };
  const staleMs = options.staleMs !== undefined && Number.isFinite(options.staleMs) && options.staleMs > 0 ? options.staleMs : DEFAULT_STALE_MS;

  const zoom = (): number => {
    const z = snap.zoom();
    return Number.isFinite(z) && z > 0 ? z : 1;
  };

  /**
   * Ends a stroke that did not lift. Ink is kept as written when its style keeps it and the
   * reason is a lost pointer, not a palm or a gesture; detaching drops strokes in progress.
   */
  const cancel = (pointerId: number, reason: CancelReason): PenEvent[] => {
    const a = active.get(pointerId);
    if (!a) return [];
    active.delete(pointerId);
    counts.lastCancelReason = reason;
    if (reason === "orphaned") counts.orphaned++;
    if (reason === "stale") counts.stale++;
    const ring = hideRing(pointerId, a);
    const keep = a.keepOnCancel && a.samples.length > 0 && KEEPING_REASONS.has(reason);
    if (keep) {
      counts.cancelledKept++;
      return [...ring, { type: "end", pointerId, stroke: finish(a), ended: "cancel", reason }];
    }
    counts.cancelledDiscarded++;
    return [...ring, { type: "cancel", pointerId, stroke: a.stroke, reason }];
  };

  /** Hold positions on screen, so the hold never fires because the page moved under the pen. */
  const screenOf = (p: PointerPoint): Point | undefined =>
    p.screenX !== undefined && p.screenY !== undefined ? { x: p.screenX, y: p.screenY } : undefined;

  const toSample = (a: Active, p: PointerPoint, prev: Sample | undefined): Sample => ({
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
    ...(a.withTwist ? { twist: clamp(p.twist ?? prev?.twist ?? 0, 0, 360) } : {}),
  });

  const append = (a: Active, points: readonly PointerPoint[]): Sample[] => {
    const added: Sample[] = [];
    const radius = snap.holdRadius / zoom();
    for (const p of points) {
      counts.samplesIn++;
      const prev = a.samples[a.samples.length - 1];
      const s = toSample(a, p, prev);
      if (prev && prev.x === s.x && prev.y === s.y && prev.t === s.t) continue;
      if (prev) a.pathLength += distance(prev, s);
      a.samples.push(s);
      added.push(s);
      // Still means still both on the page and on the glass: either moving restarts the hold.
      const screen = screenOf(p);
      const moved = distance(s, a.anchor) > radius || (screen !== undefined && a.anchorScreen !== undefined && distance(screen, a.anchorScreen) > snap.holdRadius);
      if (moved) {
        a.anchor = { x: s.x, y: s.y };
        a.anchorScreen = screen;
        a.anchorAt = p.timeStamp;
        a.anchorIndex = a.samples.length - 1;
        a.tried = false;
        delete a.pending;
      }
    }
    return added;
  };

  /** A hold can end the stroke only once the pen has left where it went down, and only a pen's: a finger or a mouse never snaps. */
  const waiting = (a: Active): boolean => snap.enabled && a.snapAllowed && a.meta.device === "pencil" && !a.snapped && !a.tried && a.anchorIndex > 0;

  /** Hides a ring that is showing; a page hears 0 once, whatever ended the hold. */
  const hideRing = (pointerId: number, a: Active): HoldEvent[] => {
    if (a.shown === 0) return [];
    a.shown = 0;
    return [{ type: "hold-progress", pointerId, fraction: 0 }];
  };

  const longSpan = (): number => Math.max(0, snap.longHoldMs - snap.holdMs);

  const snapTo = (pointerId: number, a: Active, shape: Shape, drawn: number): PenEvent[] => {
    const events: PenEvent[] = hideRing(pointerId, a);
    delete a.pending;
    const original = finish(a);
    const id = makeId();
    const spacing = Math.max(0.5, a.meta.baseWidth / 3);
    const stroke = cleanStroke(original, shape, { id, drawn, spacing });
    const last = a.samples[a.samples.length - 1]!;
    a.snapped = { id, base: shape, original, drawn, grab: { x: last.x, y: last.y }, to: { x: last.x, y: last.y }, shape, stroke };
    counts.snapped++;
    events.push({ type: "snap", pointerId, shape, stroke, original });
    return events;
  };

  /** The shape the ink up to where the pen came to rest reads as, and whether it sits in a run of writing. */
  const evaluate = (a: Active): { readonly shape: Shape; readonly drawn: number; readonly inRun: boolean } | undefined => {
    // The ink up to where the pen came to rest; the readings while it rests are the hold.
    const drawn = a.anchorIndex + 1;
    // Past the bounds no simple shape has, the stroke is writing: nothing to read, at no cost.
    if (drawn > snap.maxSamples || a.pathLength * zoom() > snap.maxPath) return undefined;
    counts.shapeChecks++;
    const points = a.samples.slice(0, drawn);
    const box = bounds(points);
    const found =
      approachDistance(a.samples, a.anchorIndex, snap.holdMs) >= snap.approach / zoom() &&
      box !== undefined &&
      Math.hypot(box.maxX - box.minX, box.maxY - box.minY) >= snap.minSize / zoom() &&
      canKeepWriting(finish(a))
        ? recogniseShape(points, snap.recognise)
        : undefined;
    if (!found || !box) return undefined;
    const inRun = options.context !== undefined && inWritingRun({ box, startedAt: a.startTime }, options.context.recent(), snap);
    return { shape: found.best.shape, drawn, inRun };
  };

  /**
   * The ring from the rest: one step after the pen comes to rest the ink is read once; a stroke
   * that would snap then shows a rising ring until the hold is long enough, and a lift or a move
   * before that stops it.
   */
  const trySnapFromRest = (pointerId: number, a: Active, now: number): PenEvent[] => {
    if (!waiting(a)) return hideRing(pointerId, a);
    const held = now - a.anchorAt;
    const step = Math.max(1, snap.progressStepMs);
    if (!a.pending) {
      // A ring left from before the pen moved on goes away; the new rest has not been read yet.
      if (held < step) return hideRing(pointerId, a);
      const found = evaluate(a);
      if (!found) {
        a.tried = true;
        return hideRing(pointerId, a);
      }
      a.pending = { shape: found.shape, drawn: found.drawn, total: found.inRun ? Math.max(snap.holdMs, snap.longHoldMs) : snap.holdMs };
    }
    const { total } = a.pending;
    if (held >= total) return snapTo(pointerId, a, a.pending.shape, a.pending.drawn);
    const k = Math.floor(held / step);
    if (k <= a.shown) return [];
    a.shown = k;
    return [{ type: "hold-progress", pointerId, fraction: Math.min(0.999, (k * step) / total) }];
  };

  const trySnap = (pointerId: number, a: Active, now: number): PenEvent[] => {
    if (snap.progressFrom === "rest") return trySnapFromRest(pointerId, a, now);
    if (!waiting(a)) return hideRing(pointerId, a);
    const held = now - a.anchorAt;
    if (a.pending) {
      if (held >= Math.max(snap.holdMs, snap.longHoldMs)) return snapTo(pointerId, a, a.pending.shape, a.pending.drawn);
      // Steps, not every reading, so a page redraws the ring at a steady pace.
      const step = snap.progressStepMs > 0 ? Math.floor((held - snap.holdMs) / snap.progressStepMs) : 0;
      if (step <= a.shown || longSpan() === 0) return [];
      a.shown = step;
      return [{ type: "hold-progress", pointerId, fraction: Math.min(0.999, (step * snap.progressStepMs) / longSpan()) }];
    }
    const events = hideRing(pointerId, a);
    if (held < snap.holdMs) return events;
    const found = evaluate(a);
    if (!found) {
      a.tried = true;
      return events;
    }
    if (found.inRun) {
      a.pending = { shape: found.shape, drawn: found.drawn, total: Math.max(snap.holdMs, snap.longHoldMs) };
      return [...events, ...trySnap(pointerId, a, now)];
    }
    return [...events, ...snapTo(pointerId, a, found.shape, found.drawn)];
  };

  const reshape = (pointerId: number, a: Active): CaptureEvent[] => {
    const s = a.snapped;
    if (!s) return [];
    const constrained = fingers.size > 0;
    s.shape = adjustShape(s.base, { grab: s.grab, to: s.to, constrain: constrained });
    s.stroke = cleanStroke(s.original, s.shape, { id: s.id, drawn: s.drawn, spacing: Math.max(0.5, a.meta.baseWidth / 3) });
    return [{ type: "adjust", pointerId, shape: s.shape, stroke: s.stroke, constrained }];
  };

  const reshapeAll = (): CaptureEvent[] => [...active.entries()].flatMap(([id, a]) => reshape(id, a));

  const allowed = (device: Device, timeStamp: number): boolean => {
    if (device === "pencil") return true;
    if (device === "mouse") return palm.mouse === "draw";
    if (palm.touch === "ignore") return false;
    return lastPenAt === undefined || timeStamp - lastPenAt > palm.penGraceMs;
  };

  const endHover = (pointerId: number): HoverEvent[] => (hovering.delete(pointerId) ? [{ type: "hover-end", pointerId }] : []);

  const start = (r: PointerRecord, device: Device): PenEvent[] => {
    // A down for a stroke still open means its lift was missed: end it as a cancel would.
    const events: PenEvent[] = [...cancel(r.pointerId, "repeat-down")];
    if (device === "touch") {
      // A second finger means a gesture or a palm: drop the finger stroke and do not start one.
      const touching = [...active.entries()].filter(([, a]) => a.meta.device === "touch");
      if (touching.length > 0) {
        for (const [id] of touching) events.push(...cancel(id, "gesture"));
        return events;
      }
      // Another finger is still down (the gesture goes on): this one does not start ink either.
      if (!touchAlone) return events;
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
      lastAt: r.timeStamp,
      pathLength: 0,
      withTilt: device === "pencil" && r.tiltX !== undefined && r.tiltY !== undefined,
      withAngle: device === "pencil" && r.altitudeAngle !== undefined && r.azimuthAngle !== undefined,
      withTwist: device === "pencil" && r.twist !== undefined,
      snapAllowed: style.snap ?? style.tool !== "eraser",
      keepOnCancel: (style.cancel ?? (style.tool === "eraser" ? "discard" : "keep")) === "keep",
      anchor: { x: r.x, y: r.y },
      anchorScreen: screenOf(r),
      anchorAt: r.timeStamp,
      anchorIndex: 0,
      tried: false,
      shown: 0,
    };
    active.set(r.pointerId, a);
    counts.begun++;
    append(a, [r]);
    events.push({ type: "start", pointerId: r.pointerId, stroke: a.stroke });
    return events;
  };

  /** A touch while a shape is snapped is a finger constraining it, never ink or a palm. */
  const constraintTouch = (r: PointerRecord): CaptureEvent[] | undefined => {
    if (r.kind === "down") {
      const anySnapped = [...active.values()].some((a) => a.snapped !== undefined);
      if (!anySnapped) return undefined;
      fingers.add(r.pointerId);
      return reshapeAll();
    }
    if (!fingers.has(r.pointerId)) return undefined;
    if (r.kind === "up" || r.kind === "cancel" || r.kind === "leave") {
      fingers.delete(r.pointerId);
      return reshapeAll();
    }
    return [];
  };

  const hover = (r: PointerRecord): HoverEvent[] => {
    hovering.add(r.pointerId);
    const tilt = r.tiltX !== undefined && r.tiltY !== undefined;
    const altitude =
      r.altitudeAngle ?? sampleAltitude({ x: 0, y: 0, t: 0, pressure: 0, ...(tilt ? { tiltX: r.tiltX!, tiltY: r.tiltY! } : {}) }, Math.PI / 2);
    const azimuth = r.azimuthAngle ?? (tilt ? azimuthFromTilt(r.tiltX!, r.tiltY!) : 0);
    return [{ type: "hover", pointerId: r.pointerId, hover: { x: r.x, y: r.y, timeStamp: r.timeStamp, altitude, azimuth, twist: r.twist ?? 0 } }];
  };

  const handleAll = (r: PointerRecord): PenEvent[] => {
    const device = deviceOf(r.pointerType);
    if (device === undefined) return [];
    if (device === "touch") {
      if (r.kind === "down") {
        for (const [id, at] of [...touchesDown]) if (id !== r.pointerId && r.timeStamp - at >= staleMs) touchesDown.delete(id);
        touchAlone = [...touchesDown.keys()].every((id) => id === r.pointerId);
        touchesDown.set(r.pointerId, r.timeStamp);
      } else if (r.kind === "move") {
        if (touchesDown.has(r.pointerId)) touchesDown.set(r.pointerId, r.timeStamp);
      } else touchesDown.delete(r.pointerId);
      const constraint = constraintTouch(r);
      if (constraint) return constraint;
    }
    const events: PenEvent[] = [];
    // A stroke that has heard nothing for staleMs while this record came lost its lift: end it, keep it.
    for (const [id, a] of [...active.entries()]) {
      if (id !== r.pointerId && !a.snapped && r.timeStamp - a.lastAt >= staleMs) events.push(...cancel(id, "stale"));
    }
    const own = active.get(r.pointerId);
    if (own && r.timeStamp > own.lastAt) own.lastAt = r.timeStamp;
    if (device === "pencil") {
      lastPenAt = r.timeStamp;
      for (const [id, a] of [...active.entries()]) {
        if (a.meta.device === "touch") events.push(...cancel(id, "palm"));
        // At most one open pen stroke: a pen going down ends any other, its lift having been missed.
        else if (r.kind === "down" && id !== r.pointerId && a.meta.device === "pencil") events.push(...cancel(id, "orphaned"));
      }
    }
    switch (r.kind) {
      case "down":
        events.push(...endHover(r.pointerId));
        if ((r.button ?? 0) !== 0 || !allowed(device, r.timeStamp)) return events;
        events.push(...start(r, device));
        return events;
      case "move": {
        let a = active.get(r.pointerId);
        if (a && device === "pencil" && r.buttons === 0) {
          // The pen is above the glass again with its stroke still open: the lift was missed.
          events.push(...cancel(r.pointerId, "orphaned"));
          a = undefined;
        }
        if (!a) {
          const hoveringPen = device === "pencil" && (r.buttons === 0 || (r.buttons === undefined && r.pressure === 0));
          if (hoveringPen) events.push(...hover(r));
          return events;
        }
        const points = r.coalesced && r.coalesced.length > 0 ? r.coalesced : [r];
        counts.coalescedSamples += points.length - 1;
        if (a.snapped) {
          const last = points[points.length - 1]!;
          a.snapped.to = { x: last.x, y: last.y };
          events.push(...reshape(r.pointerId, a));
          return events;
        }
        const added = append(a, points);
        if (added.length > 0) {
          const predicted: Sample[] = [];
          for (const p of r.predicted ?? []) predicted.push(toSample(a, p, predicted[predicted.length - 1] ?? a.samples[a.samples.length - 1]));
          events.push({ type: "point", pointerId: r.pointerId, stroke: a.stroke, added, predicted });
        }
        events.push(...trySnap(r.pointerId, a, r.timeStamp));
        return events;
      }
      case "up": {
        const a = active.get(r.pointerId);
        if (!a) return events;
        active.delete(r.pointerId);
        events.push(...hideRing(r.pointerId, a));
        counts.ended++;
        const s = a.snapped;
        if (s) {
          events.push({ type: "snap-end", pointerId: r.pointerId, shape: s.shape, stroke: s.stroke, original: s.original });
          events.push({ type: "end", pointerId: r.pointerId, stroke: s.stroke, original: s.original, shape: s.shape, ended: "lift" });
          return events;
        }
        events.push({ type: "end", pointerId: r.pointerId, stroke: finish(a), ended: "lift" });
        return events;
      }
      case "cancel":
        events.push(...endHover(r.pointerId));
        events.push(...cancel(r.pointerId, "pointer-cancel"));
        return events;
      case "leave":
        events.push(...endHover(r.pointerId));
        return events;
    }
  };

  const isStroke = (e: PenEvent): e is CaptureEvent => e.type !== "hover" && e.type !== "hover-end" && e.type !== "hold-progress";
  const tickAll = (now: number): PenEvent[] => [...active.entries()].flatMap(([id, a]) => trySnap(id, a, now));
  return {
    handle: (r) => handleAll(r).filter(isStroke),
    handleAll,
    tick: (now) => tickAll(now).filter(isStroke),
    tickAll,
    nextDeadline() {
      let next: number | undefined;
      for (const a of active.values()) {
        if (!waiting(a)) continue;
        const due = a.anchorAt + Math.max(snap.holdMs, snap.longHoldMs);
        const step = Math.max(1, snap.progressStepMs);
        const at = snap.progressFrom === "rest"
          ? !a.pending
            ? a.anchorAt + step
            : Math.min(a.anchorAt + a.pending.total, a.anchorAt + (a.shown + 1) * step)
          : !a.pending
          ? a.anchorAt + snap.holdMs
          : snap.progressStepMs > 0
            ? Math.min(due, a.anchorAt + snap.holdMs + (a.shown + 1) * snap.progressStepMs)
            : due;
        if (next === undefined || at < next) next = at;
      }
      return next;
    },
    cancelAll(reason) {
      fingers.clear();
      return [...active.keys()].flatMap((id) => cancel(id, reason)).filter(isStroke);
    },
    orphan: (pointerId) => cancel(pointerId, "orphaned").filter(isStroke),
    get activeCount() {
      return active.size;
    },
    counters: () => ({ ...counts }),
  };
}
