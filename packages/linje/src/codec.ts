import {
  isDevice,
  isTool,
  MAX_SAMPLES,
  SAMPLE_RANGES,
  type Sample,
  type Stroke,
  StrokeFormatError,
  validateStroke,
} from "./stroke.ts";

/** The version written by `encodeStroke`; `decodeStroke` refuses any other. */
export const STROKE_FORMAT_VERSION = 1;

/**
 * Version 1 of the JSON form. Sample channels are flat number arrays:
 * `xy` is x0, y0, x1, y1, ...; `tilt` is tiltX0, tiltY0, ...; `angle` is altitude0, azimuth0, ...
 */
export interface StrokeJsonV1 {
  readonly v: 1;
  readonly id: string;
  readonly tool: string;
  readonly color: string;
  readonly baseWidth: number;
  readonly seed: number;
  readonly device: string;
  readonly xy: readonly number[];
  readonly t: readonly number[];
  readonly p: readonly number[];
  readonly tilt?: readonly number[];
  readonly angle?: readonly number[];
}

/** Decimal places kept per channel: well below what a pen or screen can resolve. */
const DECIMALS = { xy: 2, t: 1, p: 3, tilt: 1, angle: 4 } as const;

/**
 * Rounds to the channel's step, then keeps the result inside [min, max]. A range end that is not
 * on the step grid (pi/2, 2*pi) would otherwise round past itself and fail the decoder's check,
 * so a value that rounds out is moved to the last grid step still inside the range.
 */
function round(value: number, decimals: number, [min, max]: readonly [number, number]): number {
  const f = 10 ** decimals;
  let r = Math.round(value * f) / f;
  if (r > max) r = Math.floor(max * f) / f;
  if (r < min) r = Math.ceil(min * f) / f;
  return r + 0;
}

const KEYS = new Set(["v", "id", "tool", "color", "baseWidth", "seed", "device", "xy", "t", "p", "tilt", "angle"]);

/** Validates a stroke and returns its compact JSON value. */
export function strokeToJson(stroke: Stroke): StrokeJsonV1 {
  validateStroke(stroke);
  const { meta, samples } = stroke;
  const first = samples[0]!;
  const xy: number[] = [];
  const t: number[] = [];
  const p: number[] = [];
  const tilt: number[] | undefined = first.tiltX !== undefined ? [] : undefined;
  const angle: number[] | undefined = first.altitude !== undefined ? [] : undefined;
  for (const s of samples) {
    xy.push(round(s.x, DECIMALS.xy, SAMPLE_RANGES.x), round(s.y, DECIMALS.xy, SAMPLE_RANGES.y));
    t.push(round(s.t, DECIMALS.t, SAMPLE_RANGES.t));
    p.push(round(s.pressure, DECIMALS.p, SAMPLE_RANGES.pressure));
    tilt?.push(round(s.tiltX ?? 0, DECIMALS.tilt, SAMPLE_RANGES.tilt), round(s.tiltY ?? 0, DECIMALS.tilt, SAMPLE_RANGES.tilt));
    angle?.push(
      round(s.altitude ?? 0, DECIMALS.angle, SAMPLE_RANGES.altitude),
      round(s.azimuth ?? 0, DECIMALS.angle, SAMPLE_RANGES.azimuth),
    );
  }
  return {
    v: STROKE_FORMAT_VERSION,
    id: meta.id,
    tool: meta.tool,
    color: meta.color,
    baseWidth: meta.baseWidth,
    seed: meta.seed,
    device: meta.device,
    xy,
    t,
    p,
    ...(tilt ? { tilt } : {}),
    ...(angle ? { angle } : {}),
  };
}

/** Validates a stroke and returns its compact JSON text. */
export function encodeStroke(stroke: Stroke): string {
  return JSON.stringify(strokeToJson(stroke));
}

function fail(path: string, problem: string): never {
  throw new StrokeFormatError({ path, problem });
}

function numberArray(value: unknown, path: string, length: number): number[] {
  if (!Array.isArray(value)) fail(path, "must be an array of numbers");
  if (value.length !== length) fail(path, `must hold ${length} numbers, got ${value.length}`);
  value.forEach((n, i) => {
    if (typeof n !== "number" || !Number.isFinite(n)) fail(`${path}[${i}]`, "must be a finite number");
  });
  return value as number[];
}

/** Reads a parsed JSON value into a stroke; throws StrokeFormatError on any fault. */
export function strokeFromJson(value: unknown): Stroke {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail("(root)", "must be an object");
  const o = value as Record<string, unknown>;
  for (const key of Object.keys(o)) if (!KEYS.has(key)) fail(key, "is not a field of the stroke form");
  if (o.v !== STROKE_FORMAT_VERSION) fail("v", `must be ${STROKE_FORMAT_VERSION}, got ${String(o.v)}`);
  if (typeof o.id !== "string") fail("id", "must be a string");
  if (!isTool(o.tool)) fail("tool", "is not a known tool");
  if (!isDevice(o.device)) fail("device", "is not a known device");
  if (typeof o.color !== "string") fail("color", "must be a string");
  if (typeof o.baseWidth !== "number") fail("baseWidth", "must be a number");
  if (typeof o.seed !== "number") fail("seed", "must be a number");
  if (!Array.isArray(o.t)) fail("t", "must be an array of numbers");
  const n = o.t.length;
  if (n === 0) fail("t", "a stroke needs at least one sample");
  if (n > MAX_SAMPLES) fail("t", `more than ${MAX_SAMPLES} samples`);
  const t = numberArray(o.t, "t", n);
  const xy = numberArray(o.xy, "xy", 2 * n);
  const p = numberArray(o.p, "p", n);
  const tilt = o.tilt === undefined ? undefined : numberArray(o.tilt, "tilt", 2 * n);
  const angle = o.angle === undefined ? undefined : numberArray(o.angle, "angle", 2 * n);
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    samples.push({
      x: xy[2 * i]!,
      y: xy[2 * i + 1]!,
      t: t[i]!,
      pressure: p[i]!,
      ...(tilt ? { tiltX: tilt[2 * i]!, tiltY: tilt[2 * i + 1]! } : {}),
      ...(angle ? { altitude: angle[2 * i]!, azimuth: angle[2 * i + 1]! } : {}),
    });
  }
  const stroke: Stroke = {
    meta: { id: o.id, tool: o.tool, color: o.color, baseWidth: o.baseWidth, seed: o.seed, device: o.device },
    samples,
  };
  validateStroke(stroke);
  return stroke;
}

/** Parses JSON text into a stroke; throws StrokeFormatError on any fault. */
export function decodeStroke(text: string): Stroke {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    fail("(root)", `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return strokeFromJson(value);
}
