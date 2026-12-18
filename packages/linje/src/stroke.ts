/** The stroke form: the path the pen tip took, plus what drew it. */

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
}

/** The largest stroke the JSON form accepts; it bounds the work a hostile input can cause. */
export const MAX_SAMPLES = 100_000;

/** Bad stroke data. `path` names the field, for example `samples[3].pressure`. */
export class StrokeFormatError extends Error {
  readonly path: string;
  constructor(options: { path: string; problem: string }) {
    super(`linje stroke: ${options.path}: ${options.problem}`);
    this.name = "StrokeFormatError";
    this.path = options.path;
  }
}

function fail(path: string, problem: string): never {
  throw new StrokeFormatError({ path, problem });
}

/** The valid range of each sample channel; the validator and the encoder's rounding both read it. */
export const SAMPLE_RANGES = {
  x: [-1e7, 1e7],
  y: [-1e7, 1e7],
  t: [0, 1e9],
  pressure: [0, 1],
  tilt: [-90, 90],
  altitude: [0, Math.PI / 2],
  azimuth: [0, 2 * Math.PI],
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
  const { samples } = stroke;
  if (samples.length === 0) fail("samples", "a stroke needs at least one sample");
  if (samples.length > MAX_SAMPLES) fail("samples", `more than ${MAX_SAMPLES} samples`);
  const first = samples[0]!;
  const has = {
    tilt: first.tiltX !== undefined || first.tiltY !== undefined,
    angle: first.altitude !== undefined || first.azimuth !== undefined,
  };
  let lastT = 0;
  samples.forEach((s, i) => {
    const at = `samples[${i}]`;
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
  });
}
