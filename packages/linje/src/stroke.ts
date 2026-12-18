/** The stroke form: the path the pen tip took, plus what drew it. */
import { fail } from "./errors.ts";
import { validateShape } from "./shape/json.ts";
import type { Shape } from "./shape/types.ts";

export { StrokeFormatError } from "./errors.ts";

/** The drawing tools linje knows. Each has a width profile in `defaultProfiles`. */
export const TOOLS = ["pen", "pencil", "marker", "eraser"] as const;
export type Tool = (typeof TOOLS)[number];

/** What made the input: a stylus, a finger or a mouse. */
export const DEVICES = ["pencil", "touch", "mouse"] as const;
export type Device = (typeof DEVICES)[number];

/** One point of the pen tip's path. */
export interface Sample {
  readonly x: number;
  readonly y: number;
  /** Milliseconds from the stroke's first sample. */
  readonly t: number;
  /** 0..1. */
  readonly pressure: number;
  /** Degrees, -90..90, as Pointer Events report it. */
  readonly tiltX?: number;
  readonly tiltY?: number;
  /** Radians, 0 (flat on the surface) .. PI/2 (upright). */
  readonly altitude?: number;
  /** Radians, 0 .. 2*PI. */
  readonly azimuth?: number;
  /**
   * Degrees, 0..360 (360 is the same as 0): the clockwise turn of the pen about its own axis,
   * barrel roll on a Pencil Pro. Pointer Events report 0 where the hardware gives none.
   */
  readonly twist?: number;
}

export interface StrokeMeta {
  readonly id: string;
  readonly tool: Tool;
  /** Any CSS colour string. */
  readonly color: string;
  /** Full width, in the same units as x and y, at the profile's nominal pressure. */
  readonly baseWidth: number;
  /** Unsigned 32-bit seed for every random choice made when drawing this stroke. */
  readonly seed: number;
  readonly device: Device;
}

export interface Stroke {
  readonly meta: StrokeMeta;
  readonly samples: readonly Sample[];
  /**
   * The clean shape the samples were drawn along, when hold-to-clean-up made this stroke; later
   * code edits the shape and draws the stroke again from it.
   */
  readonly shape?: Shape;
  /**
   * The ink as the pen wrote it, kept beside a clean stroke so the writing is never lost: the
   * original stroke's id and its samples, unchanged. `restoreOriginal` gives that stroke back.
   */
  readonly written?: WrittenInk;
}

/** What was written before hold-to-clean-up or "smooth this stroke" redrew it. */
export interface WrittenInk {
  /** The id the stroke had as written; the clean stroke has an id of its own. */
  readonly id: string;
  readonly samples: readonly Sample[];
}

/** The largest stroke the JSON form accepts; it bounds the work a hostile input can cause. */
export const MAX_SAMPLES = 100_000;

/**
 * The most samples the written-ink channel keeps. A stroke longer than this is never cleaned up,
 * so its ink is never replaced by a shape it cannot be restored from; it also caps the size a
 * stored clean stroke can reach.
 */
export const MAX_WRITTEN_SAMPLES = 20_000;

/** The valid range of each sample channel; the validator and the encoder's rounding both read it. */
export const SAMPLE_RANGES = {
  x: [-1e7, 1e7],
  y: [-1e7, 1e7],
  t: [0, 1e9],
  pressure: [0, 1],
  tilt: [-90, 90],
  altitude: [0, Math.PI / 2],
  azimuth: [0, 2 * Math.PI],
  twist: [0, 360],
} as const satisfies Record<string, readonly [number, number]>;

function checkRange(path: string, value: number, min: number, max: number): void {
  if (!Number.isFinite(value)) fail(path, "must be a finite number");
  if (value < min || value > max) fail(path, `must be between ${min} and ${max}, got ${value}`);
}

export function isTool(value: unknown): value is Tool {
  return typeof value === "string" && (TOOLS as readonly string[]).includes(value);
}

export function isDevice(value: unknown): value is Device {
  return typeof value === "string" && (DEVICES as readonly string[]).includes(value);
}

/** Checks the metadata; throws StrokeFormatError on the first fault. */
export function validateMeta(meta: StrokeMeta): void {
  if (typeof meta.id !== "string" || meta.id.length === 0 || meta.id.length > 128) {
    fail("id", "must be a string of 1 to 128 characters");
  }
  if (!isTool(meta.tool)) fail("tool", `must be one of ${TOOLS.join(", ")}`);
  if (!isDevice(meta.device)) fail("device", `must be one of ${DEVICES.join(", ")}`);
  if (typeof meta.color !== "string" || meta.color.length === 0 || meta.color.length > 64) {
    fail("color", "must be a string of 1 to 64 characters");
  }
  if (!Number.isFinite(meta.baseWidth) || meta.baseWidth <= 0 || meta.baseWidth > 1000) {
    fail("baseWidth", "must be a number above 0 and at most 1000");
  }
  if (!Number.isInteger(meta.seed) || meta.seed < 0 || meta.seed > 0xffffffff) {
    fail("seed", "must be an unsigned 32-bit integer");
  }
}

/** Checks a whole stroke; throws StrokeFormatError on the first fault. */
export function validateStroke(stroke: Stroke): void {
  validateMeta(stroke.meta);
  validateSamples(stroke.samples, "samples", MAX_SAMPLES);
  if (stroke.shape !== undefined) validateShape(stroke.shape, "shape");
  const written = stroke.written;
  if (written !== undefined) {
    if (stroke.shape === undefined) fail("written", "is kept only beside a clean shape");
    if (typeof written.id !== "string" || written.id.length === 0 || written.id.length > 128) {
      fail("written.id", "must be a string of 1 to 128 characters");
    }
    if (written.id === stroke.meta.id) fail("written.id", "must differ from the clean stroke's id");
    validateSamples(written.samples, "written.samples", MAX_WRITTEN_SAMPLES);
  }
}

/**
 * The stroke exactly as it was written: the written samples under the original id, with no shape.
 * A stroke that was never cleaned up comes back as it is.
 */
export function restoreOriginal(stroke: Stroke): Stroke {
  const written = stroke.written;
  if (written === undefined) return stroke;
  return { meta: { ...stroke.meta, id: written.id }, samples: written.samples };
}

function validateSamples(samples: readonly Sample[], path: string, max: number): void {
  if (samples.length === 0) fail(path, "a stroke needs at least one sample");
  if (samples.length > max) fail(path, `more than ${max} samples`);
  const first = samples[0]!;
  const has = {
    tilt: first.tiltX !== undefined || first.tiltY !== undefined,
    angle: first.altitude !== undefined || first.azimuth !== undefined,
    twist: first.twist !== undefined,
  };
  let lastT = 0;
  samples.forEach((s, i) => {
    const at = `${path}[${i}]`;
    checkRange(`${at}.x`, s.x, ...SAMPLE_RANGES.x);
    checkRange(`${at}.y`, s.y, ...SAMPLE_RANGES.y);
    checkRange(`${at}.t`, s.t, ...SAMPLE_RANGES.t);
    if (s.t < lastT) fail(`${at}.t`, "time must not go backwards");
    lastT = s.t;
    checkRange(`${at}.pressure`, s.pressure, ...SAMPLE_RANGES.pressure);
    const tilt = s.tiltX !== undefined && s.tiltY !== undefined;
    const tiltPart = s.tiltX !== undefined || s.tiltY !== undefined;
    if (tiltPart !== has.tilt || (tiltPart && !tilt)) {
      fail(at, "tiltX and tiltY must be given together, on every sample or on none");
    }
    if (s.tiltX !== undefined) checkRange(`${at}.tiltX`, s.tiltX, ...SAMPLE_RANGES.tilt);
    if (s.tiltY !== undefined) checkRange(`${at}.tiltY`, s.tiltY, ...SAMPLE_RANGES.tilt);
    const angle = s.altitude !== undefined && s.azimuth !== undefined;
    const anglePart = s.altitude !== undefined || s.azimuth !== undefined;
    if (anglePart !== has.angle || (anglePart && !angle)) {
      fail(at, "altitude and azimuth must be given together, on every sample or on none");
    }
    if (s.altitude !== undefined) checkRange(`${at}.altitude`, s.altitude, ...SAMPLE_RANGES.altitude);
    if (s.azimuth !== undefined) checkRange(`${at}.azimuth`, s.azimuth, ...SAMPLE_RANGES.azimuth);
    if ((s.twist !== undefined) !== has.twist) fail(`${at}.twist`, "twist must be given on every sample or on none");
    if (s.twist !== undefined) checkRange(`${at}.twist`, s.twist, ...SAMPLE_RANGES.twist);
  });
}
