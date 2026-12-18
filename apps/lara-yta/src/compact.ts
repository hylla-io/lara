/**
 * The compact stored form of a stroke: every channel as whole-number steps of a stated size,
 * each stored as the change from the sample before. In binary each change is a variable-length
 * integer, channel after channel, so a slow pen line costs about a byte a number; the JSON form
 * holds the same integers for places that want text. Both read back to a linje Stroke.
 *
 * The compact form holds the samples only: a stroke's clean shape and its written ink are not
 * carried, since thinning is about keeping less.
 */
import { DEVICES, type Sample, type Stroke, StrokeFormatError, type StrokeMeta, TOOLS, validateStroke } from "linje";
import type { ThinSettings } from "./thin.ts";

/** The step of each channel. */
export interface Steps {
  readonly grid: number;
  readonly time: number;
  readonly pressureLevels: number;
  readonly tilt: number;
  readonly angle: number;
  readonly twist: number;
}

export function stepsOf(settings: ThinSettings): Steps {
  return {
    grid: settings.grid,
    time: settings.timeStep,
    pressureLevels: settings.pressureLevels,
    tilt: settings.tiltStep,
    angle: settings.angleStep,
    twist: settings.twistStep,
  };
}

/** Each step is held as a whole number of these units, so a step must be a multiple of its unit. */
const UNITS = { grid: 1000, time: 10, tilt: 10, angle: 10000, twist: 10 } as const;

function units(step: number, per: number, name: string): number {
  const u = Math.round(step * per);
  if (u < 1 || Math.abs(u - step * per) > 1e-6) throw new RangeError(`the ${name} step must be a whole multiple of 1/${per}`);
  return u;
}

interface Columns {
  x: number[];
  y: number[];
  t: number[];
  p: number[];
  tilt?: [number[], number[]];
  angle?: [number[], number[]];
  twist?: number[];
}

/** Whole steps, the change from the sample before (the first from zero). */
function deltas(values: readonly number[]): number[] {
  const out: number[] = [];
  let last = 0;
  for (const v of values) {
    out.push(v - last);
    last = v;
  }
  return out;
}

function sums(values: readonly number[]): number[] {
  const out: number[] = [];
  let acc = 0;
  for (const v of values) out.push((acc += v));
  return out;
}

function columnsOf(samples: readonly Sample[], st: Steps): Columns {
  const first = samples[0]!;
  const r = (v: number, step: number): number => Math.round(v / step);
  const cols: Columns = {
    x: deltas(samples.map((s) => r(s.x, st.grid))),
    y: deltas(samples.map((s) => r(s.y, st.grid))),
    t: deltas(samples.map((s) => r(s.t, st.time))),
    p: deltas(samples.map((s) => Math.round(s.pressure * st.pressureLevels))),
  };
  if (first.tiltX !== undefined) cols.tilt = [deltas(samples.map((s) => r(s.tiltX ?? 0, st.tilt))), deltas(samples.map((s) => r(s.tiltY ?? 0, st.tilt)))];
  if (first.altitude !== undefined) {
    // Kept on the grid inside the range, as the decoder checks it.
    cols.angle = [
      deltas(samples.map((s) => Math.min(Math.floor(Math.PI / 2 / st.angle), r(s.altitude ?? 0, st.angle)))),
      deltas(samples.map((s) => Math.min(Math.floor((2 * Math.PI) / st.angle), r(s.azimuth ?? 0, st.angle)))),
    ];
  }
  if (first.twist !== undefined) cols.twist = deltas(samples.map((s) => Math.min(Math.floor(360 / st.twist), r(s.twist ?? 0, st.twist))));
  return cols;
}

function scaled(q: number, step: number): number {
  const inv = 1 / step;
  return (Number.isInteger(inv) ? q / inv : q * step) + 0;
}

function samplesOf(c: Columns, st: Steps): Sample[] {
  const x = sums(c.x);
  const y = sums(c.y);
  const t = sums(c.t);
  const p = sums(c.p);
  const tx = c.tilt ? sums(c.tilt[0]) : undefined;
  const ty = c.tilt ? sums(c.tilt[1]) : undefined;
  const al = c.angle ? sums(c.angle[0]) : undefined;
  const az = c.angle ? sums(c.angle[1]) : undefined;
  const tw = c.twist ? sums(c.twist) : undefined;
  return x.map((_, i) => ({
    x: scaled(x[i]!, st.grid),
    y: scaled(y[i]!, st.grid),
    t: scaled(t[i]!, st.time),
    pressure: p[i]! / st.pressureLevels,
    ...(tx && ty ? { tiltX: scaled(tx[i]!, st.tilt), tiltY: scaled(ty[i]!, st.tilt) } : {}),
    ...(al && az ? { altitude: scaled(al[i]!, st.angle), azimuth: scaled(az[i]!, st.angle) } : {}),
    ...(tw ? { twist: scaled(tw[i]!, st.twist) } : {}),
  }));
}

// ---------------------------------------------------------------- JSON

/** The delta-encoded JSON form. */
export interface CompactJson {
  readonly f: 1;
  readonly id: string;
  readonly tool: string;
  readonly device: string;
  readonly color: string;
  readonly w: number;
  readonly seed: number;
  /** Steps: grid, time, pressure levels, and the angle steps of channels present. */
  readonly q: { readonly g: number; readonly t: number; readonly p: number; readonly tilt?: number; readonly angle?: number; readonly twist?: number };
  readonly x: readonly number[];
  readonly y: readonly number[];
  readonly t: readonly number[];
  readonly p: readonly number[];
  readonly tx?: readonly number[];
  readonly ty?: readonly number[];
  readonly al?: readonly number[];
  readonly az?: readonly number[];
  readonly tw?: readonly number[];
}

export function toCompactJson(stroke: Stroke, steps: Steps): CompactJson {
  validateStroke(stroke);
  const c = columnsOf(stroke.samples, steps);
  const m = stroke.meta;
  return {
    f: 1,
    id: m.id,
    tool: m.tool,
    device: m.device,
    color: m.color,
    w: m.baseWidth,
    seed: m.seed,
    q: {
      g: steps.grid,
      t: steps.time,
      p: steps.pressureLevels,
      ...(c.tilt ? { tilt: steps.tilt } : {}),
      ...(c.angle ? { angle: steps.angle } : {}),
      ...(c.twist ? { twist: steps.twist } : {}),
    },
    x: c.x,
    y: c.y,
    t: c.t,
    p: c.p,
    ...(c.tilt ? { tx: c.tilt[0], ty: c.tilt[1] } : {}),
    ...(c.angle ? { al: c.angle[0], az: c.angle[1] } : {}),
    ...(c.twist ? { tw: c.twist } : {}),
  };
}

function bad(path: string, problem: string): never {
  throw new StrokeFormatError({ path, problem });
}

function ints(v: unknown, path: string, n: number): number[] {
  if (!Array.isArray(v) || v.length !== n) bad(path, `must be an array of ${n} whole numbers`);
  for (const x of v) if (!Number.isSafeInteger(x)) bad(path, "must hold whole numbers");
  return v as number[];
}

function step(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 1000) bad(path, "must be a number above 0");
  return v;
}

const MAX_COMPACT_SAMPLES = 100_000;

/** Reads and checks the JSON form; throws StrokeFormatError on any fault. */
export function fromCompactJson(value: unknown): Stroke {
  if (typeof value !== "object" || value === null || Array.isArray(value)) bad("", "must be an object");
  const o = value as Record<string, unknown>;
  if (o.f !== 1) bad("f", "must be 1");
  const q = o.q as Record<string, unknown> | undefined;
  if (typeof q !== "object" || q === null) bad("q", "must be an object");
  if (!Array.isArray(o.t)) bad("t", "must be an array");
  const n = o.t.length;
  if (n === 0 || n > MAX_COMPACT_SAMPLES) bad("t", "must hold 1 to 100000 samples");
  const levels = q.p;
  if (typeof levels !== "number" || !Number.isInteger(levels) || levels < 1 || levels > 100_000) bad("q.p", "must be a whole number of levels");
  const steps: Steps = {
    grid: step(q.g, "q.g"),
    time: step(q.t, "q.t"),
    pressureLevels: levels,
    tilt: q.tilt === undefined ? 1 : step(q.tilt, "q.tilt"),
    angle: q.angle === undefined ? 1 : step(q.angle, "q.angle"),
    twist: q.twist === undefined ? 1 : step(q.twist, "q.twist"),
  };
  const c: Columns = { x: ints(o.x, "x", n), y: ints(o.y, "y", n), t: ints(o.t, "t", n), p: ints(o.p, "p", n) };
  if (o.tx !== undefined || o.ty !== undefined) c.tilt = [ints(o.tx, "tx", n), ints(o.ty, "ty", n)];
  if (o.al !== undefined || o.az !== undefined) c.angle = [ints(o.al, "al", n), ints(o.az, "az", n)];
  if (o.tw !== undefined) c.twist = ints(o.tw, "tw", n);
  const stroke: Stroke = {
    meta: { id: o.id, tool: o.tool, device: o.device, color: o.color, baseWidth: o.w, seed: o.seed } as StrokeMeta,
    samples: samplesOf(c, steps),
  };
  validateStroke(stroke);
  return stroke;
}

// ---------------------------------------------------------------- binary

const MAGIC = 0x59; // "Y"
const VERSION = 1;

class Writer {
  #bytes: number[] = [];
  byte(b: number): void {
    this.#bytes.push(b & 0xff);
  }
  /** Unsigned, any safe integer: seven bits a byte, low first. */
  uvar(v: number): void {
    let n = v;
    while (n >= 0x80) {
      this.#bytes.push((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.#bytes.push(n);
  }
  /** Signed by zig-zag: 0, -1, 1, -2 ... become 0, 1, 2, 3 ... */
  svar(v: number): void {
    this.uvar(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  text(s: string): void {
    const b = new TextEncoder().encode(s);
    this.uvar(b.length);
    for (const x of b) this.#bytes.push(x);
  }
  u32(v: number): void {
    for (let i = 0; i < 4; i++) this.#bytes.push(Math.floor(v / 2 ** (8 * i)) & 0xff);
  }
  done(): Uint8Array {
    return Uint8Array.from(this.#bytes);
  }
}

class Reader {
  #at = 0;
  constructor(readonly bytes: Uint8Array) {}
  byte(): number {
    if (this.#at >= this.bytes.length) bad("bytes", "ends too soon");
    return this.bytes[this.#at++]!;
  }
  uvar(): number {
    let v = 0;
    let mul = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.byte();
      v += (b & 0x7f) * mul;
      if (b < 0x80) {
        if (!Number.isSafeInteger(v)) bad("bytes", "number too large");
        return v;
      }
      mul *= 0x80;
    }
    bad("bytes", "number too long");
  }
  svar(): number {
    const z = this.uvar();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }
  text(max: number): string {
    const n = this.uvar();
    if (n > max) bad("bytes", "text too long");
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(this.byte());
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(out));
  }
  u32(): number {
    let v = 0;
    for (let i = 0; i < 4; i++) v += this.byte() * 2 ** (8 * i);
    return v;
  }
  get atEnd(): boolean {
    return this.#at === this.bytes.length;
  }
}

/** The binary form. */
export function encodeCompact(stroke: Stroke, steps: Steps): Uint8Array {
  validateStroke(stroke);
  const c = columnsOf(stroke.samples, steps);
  const m = stroke.meta;
  const w = new Writer();
  w.byte(MAGIC);
  w.byte(VERSION);
  w.byte((c.tilt ? 1 : 0) | (c.angle ? 2 : 0) | (c.twist ? 4 : 0));
  w.byte(TOOLS.indexOf(m.tool));
  w.byte(DEVICES.indexOf(m.device));
  w.uvar(Math.round(m.baseWidth * 1000));
  w.u32(m.seed);
  w.text(m.id);
  w.text(m.color);
  w.uvar(units(steps.grid, UNITS.grid, "grid"));
  w.uvar(units(steps.time, UNITS.time, "time"));
  w.uvar(steps.pressureLevels);
  if (c.tilt) w.uvar(units(steps.tilt, UNITS.tilt, "tilt"));
  if (c.angle) w.uvar(units(steps.angle, UNITS.angle, "angle"));
  if (c.twist) w.uvar(units(steps.twist, UNITS.twist, "twist"));
  w.uvar(c.t.length);
  for (const v of c.x) w.svar(v);
  for (const v of c.y) w.svar(v);
  for (const v of c.t) w.uvar(v);
  for (const v of c.p) w.svar(v);
  for (const col of [...(c.tilt ?? []), ...(c.angle ?? []), ...(c.twist ? [c.twist] : [])]) for (const v of col) w.svar(v);
  return w.done();
}

/** Reads and checks the binary form; throws StrokeFormatError on any fault. */
export function decodeCompact(bytes: Uint8Array): Stroke {
  const r = new Reader(bytes);
  if (r.byte() !== MAGIC) bad("bytes", "not a compact stroke");
  if (r.byte() !== VERSION) bad("bytes", "an unknown version");
  const flags = r.byte();
  if (flags > 7) bad("bytes", "unknown channels");
  const tool = TOOLS[r.byte()];
  const device = DEVICES[r.byte()];
  if (tool === undefined) bad("tool", "unknown");
  if (device === undefined) bad("device", "unknown");
  const baseWidth = r.uvar() / 1000;
  const seed = r.u32();
  const id = r.text(512);
  const color = r.text(256);
  const grid = r.uvar() / UNITS.grid;
  const time = r.uvar() / UNITS.time;
  const pressureLevels = r.uvar();
  const tilt = flags & 1 ? r.uvar() / UNITS.tilt : 1;
  const angle = flags & 2 ? r.uvar() / UNITS.angle : 1;
  const twist = flags & 4 ? r.uvar() / UNITS.twist : 1;
  if (grid <= 0 || time <= 0 || pressureLevels < 1 || tilt <= 0 || angle <= 0 || twist <= 0) bad("bytes", "a step is zero");
  const n = r.uvar();
  if (n < 1 || n > MAX_COMPACT_SAMPLES) bad("bytes", "must hold 1 to 100000 samples");
  const col = (signed: boolean): number[] => Array.from({ length: n }, () => (signed ? r.svar() : r.uvar()));
  const c: Columns = { x: col(true), y: col(true), t: col(false), p: col(true) };
  if (flags & 1) c.tilt = [col(true), col(true)];
  if (flags & 2) c.angle = [col(true), col(true)];
  if (flags & 4) c.twist = col(true);
  if (!r.atEnd) bad("bytes", "trailing bytes");
  const stroke: Stroke = {
    meta: { id, tool, device, color, baseWidth, seed },
    samples: samplesOf(c, { grid, time, pressureLevels, tilt, angle, twist }),
  };
  validateStroke(stroke);
  return stroke;
}
