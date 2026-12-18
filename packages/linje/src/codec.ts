import { roundShape, shapeFromJson } from "./shape/json.ts";
import type { Shape } from "./shape/types.ts";
import {
  isDevice,
  isTool,
  MAX_SAMPLES,
  MAX_WRITTEN_SAMPLES,
  SAMPLE_RANGES,
  type Sample,
  type Stroke,
  StrokeFormatError,
  validateStroke,
  type WrittenInk,
} from "./stroke.ts";

/**
 * The newest version `encodeStroke` writes. It writes the lowest version that holds the stroke,
 * so a stroke with no twist, no shape and no written ink stays version 1 and older readers still take it.
 * `decodeStroke` reads versions 1 and 2 and refuses any other.
 */
export const STROKE_FORMAT_VERSION = 2;

/**
 * Version 1 of the JSON form. Sample channels are flat number arrays:
 * `xy` is x0, y0, x1, y1, ...; `tilt` is tiltX0, tiltY0, ...; `angle` is altitude0, azimuth0, ...
 */
export interface StrokeJsonVersion1 {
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

/** The ink as written, kept beside a clean stroke: the original id and its own flat channels. */
export interface WrittenJson {
  readonly id: string;
  readonly xy: readonly number[];
  readonly t: readonly number[];
  readonly p: readonly number[];
  readonly tilt?: readonly number[];
  readonly angle?: readonly number[];
  readonly twist?: readonly number[];
}

/**
 * Version 2 adds three optional fields: `twist` (one number per sample, degrees, barrel roll),
 * `shape` (the clean shape of a hold-to-clean-up stroke, as plain data) and `written` (the
 * samples as the pen wrote them, under the original id, at most MAX_WRITTEN_SAMPLES of them).
 */
export interface StrokeJsonVersion2 extends Omit<StrokeJsonVersion1, "v"> {
  readonly v: 2;
  readonly twist?: readonly number[];
  readonly shape?: Shape;
  readonly written?: WrittenJson;
}

/** The JSON form, any version this code reads. */
export type StrokeJson = StrokeJsonVersion1 | StrokeJsonVersion2;

/**
 * @deprecated The old name, kept so callers compile; it now means any version. Use StrokeJson.
 */
export type StrokeJsonV1 = StrokeJson;

/** Decimal places kept per channel: well below what a pen or screen can resolve. */
const DECIMALS = { xy: 2, t: 1, p: 3, tilt: 1, angle: 4, twist: 1 } as const;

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

const KEYS_V1 = new Set(["v", "id", "tool", "color", "baseWidth", "seed", "device", "xy", "t", "p", "tilt", "angle"]);
const KEYS_V2 = new Set([...KEYS_V1, "twist", "shape", "written"]);
const KEYS_WRITTEN = new Set(["id", "xy", "t", "p", "tilt", "angle", "twist"]);

/** The sample channels as flat arrays, each channel present only when the first sample has it. */
interface Channels {
  xy: number[];
  t: number[];
  p: number[];
  tilt?: number[];
  angle?: number[];
  twist?: number[];
}

function channelsOf(samples: readonly Sample[]): Channels {
  const first = samples[0]!;
  const xy: number[] = [];
  const t: number[] = [];
  const p: number[] = [];
  const tilt: number[] | undefined = first.tiltX !== undefined ? [] : undefined;
  const angle: number[] | undefined = first.altitude !== undefined ? [] : undefined;
  const twist: number[] | undefined = first.twist !== undefined ? [] : undefined;
  for (const s of samples) {
    xy.push(round(s.x, DECIMALS.xy, SAMPLE_RANGES.x), round(s.y, DECIMALS.xy, SAMPLE_RANGES.y));
    t.push(round(s.t, DECIMALS.t, SAMPLE_RANGES.t));
    p.push(round(s.pressure, DECIMALS.p, SAMPLE_RANGES.pressure));
    tilt?.push(round(s.tiltX ?? 0, DECIMALS.tilt, SAMPLE_RANGES.tilt), round(s.tiltY ?? 0, DECIMALS.tilt, SAMPLE_RANGES.tilt));
    angle?.push(
      round(s.altitude ?? 0, DECIMALS.angle, SAMPLE_RANGES.altitude),
      round(s.azimuth ?? 0, DECIMALS.angle, SAMPLE_RANGES.azimuth),
    );
    twist?.push(round(s.twist ?? 0, DECIMALS.twist, SAMPLE_RANGES.twist));
  }
  return { xy, t, p, ...(tilt ? { tilt } : {}), ...(angle ? { angle } : {}), ...(twist ? { twist } : {}) };
}

/** Validates a stroke and returns its compact JSON value. */
export function strokeToJson(stroke: Stroke): StrokeJson {
  validateStroke(stroke);
  const { meta, samples } = stroke;
  const { twist, ...channels } = channelsOf(samples);
  const common = {
    id: meta.id,
    tool: meta.tool,
    color: meta.color,
    baseWidth: meta.baseWidth,
    seed: meta.seed,
    device: meta.device,
    ...channels,
  };
  if (twist === undefined && stroke.shape === undefined && stroke.written === undefined) return { v: 1, ...common };
  return {
    v: 2,
    ...common,
    ...(twist ? { twist } : {}),
    ...(stroke.shape ? { shape: roundShape(stroke.shape) } : {}),
    ...(stroke.written ? { written: { id: stroke.written.id, ...channelsOf(stroke.written.samples) } } : {}),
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads the flat sample channels of `o`, at `prefix`, into samples, at most `max` of them. */
function samplesFrom(o: Record<string, unknown>, prefix: string, max: number): Sample[] {
  const at = (key: string): string => prefix + key;
  if (!Array.isArray(o.t)) fail(at("t"), "must be an array of numbers");
  const n = o.t.length;
  if (n === 0) fail(at("t"), "a stroke needs at least one sample");
  if (n > max) fail(at("t"), `more than ${max} samples`);
  const t = numberArray(o.t, at("t"), n);
  const xy = numberArray(o.xy, at("xy"), 2 * n);
  const p = numberArray(o.p, at("p"), n);
  const tilt = o.tilt === undefined ? undefined : numberArray(o.tilt, at("tilt"), 2 * n);
  const angle = o.angle === undefined ? undefined : numberArray(o.angle, at("angle"), 2 * n);
  const twist = o.twist === undefined ? undefined : numberArray(o.twist, at("twist"), n);
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) {
    samples.push({
      x: xy[2 * i]!,
      y: xy[2 * i + 1]!,
      t: t[i]!,
      pressure: p[i]!,
      ...(tilt ? { tiltX: tilt[2 * i]!, tiltY: tilt[2 * i + 1]! } : {}),
      ...(angle ? { altitude: angle[2 * i]!, azimuth: angle[2 * i + 1]! } : {}),
      ...(twist ? { twist: twist[i]! } : {}),
    });
  }
  return samples;
}

function writtenFrom(value: unknown): WrittenInk {
  if (!isRecord(value)) fail("written", "must be an object");
  for (const key of Object.keys(value)) if (!KEYS_WRITTEN.has(key)) fail(`written.${key}`, "is not a field of the written ink");
  if (typeof value.id !== "string") fail("written.id", "must be a string");
  return { id: value.id, samples: samplesFrom(value, "written.", MAX_WRITTEN_SAMPLES) };
}

/** Reads a parsed JSON value into a stroke; throws StrokeFormatError on any fault. */
export function strokeFromJson(value: unknown): Stroke {
  if (!isRecord(value)) fail("(root)", "must be an object");
  const o = value;
  if (o.v !== 1 && o.v !== 2) fail("v", `must be 1 or 2, got ${String(o.v)}`);
  const keys = o.v === 1 ? KEYS_V1 : KEYS_V2;
  for (const key of Object.keys(o)) if (!keys.has(key)) fail(key, "is not a field of the stroke form");
  if (typeof o.id !== "string") fail("id", "must be a string");
  if (!isTool(o.tool)) fail("tool", "is not a known tool");
  if (!isDevice(o.device)) fail("device", "is not a known device");
  if (typeof o.color !== "string") fail("color", "must be a string");
  if (typeof o.baseWidth !== "number") fail("baseWidth", "must be a number");
  if (typeof o.seed !== "number") fail("seed", "must be a number");
  const samples = samplesFrom(o, "", MAX_SAMPLES);
  const shape = o.shape === undefined ? undefined : shapeFromJson(o.shape, "shape");
  const written = o.written === undefined ? undefined : writtenFrom(o.written);
  const stroke: Stroke = {
    meta: { id: o.id, tool: o.tool, color: o.color, baseWidth: o.baseWidth, seed: o.seed, device: o.device },
    samples,
    ...(shape ? { shape } : {}),
    ...(written ? { written } : {}),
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
