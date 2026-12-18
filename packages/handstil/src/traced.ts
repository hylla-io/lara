/**
 * Samples from a photo. An agent looks at a photo of handwriting and traces each letter as
 * polylines in image fractions with a box around it; this turns that tracing into clean samples
 * the trainer takes, as if the letter had been written in its guide box.
 *
 * A photo has no pen pressure or timing, so both come from the speed model in speed.ts: the
 * pen's timing follows a lognormal speed profile and pressure rises a little where it is slow.
 */
import { DEFAULT_METRICS, DEFAULT_SETTINGS, HandError, type HandMetrics } from "./form.ts";
import { guideLines } from "./guide.ts";
import { hashSeed, type Sample, type Stroke } from "./linje.ts";
import { relativeSpeeds, speedPressure, strokeTimes } from "./speed.ts";

/** Bounds on the work one tracing may cause. */
export const TRACED_LIMITS = { letters: 512, strokes: 16, points: 2000, totalPoints: 100_000, imageSide: 20_000, strokesAfterSplit: 32 } as const;

/** One letter as an agent traced it from a photo; every number is a fraction of the image, 0..1, y down. */
export interface TracedLetter {
  /** The character the agent read, such as "a" or "∫". */
  readonly char: string;
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Pen paths in writing order. */
  readonly strokes: readonly (readonly { readonly x: number; readonly y: number }[])[];
  /** Which line of the photo the letter is on, from 0; letters on one line share a size estimate. */
  readonly line?: number;
}

/** A clean sample, in the units of a guide box `boxHeight` tall, with the guide lines it sits on. */
export interface TracedSample {
  /** Position of the letter in the input. */
  readonly index: number;
  readonly char: string;
  /** `source` marks it as traced off a photo, as the trainer's samples record. */
  readonly sample: { readonly strokes: readonly Stroke[]; readonly baseline: number; readonly xHeight: number; readonly source: "photo" };
}

export interface TracedResult {
  readonly samples: readonly TracedSample[];
  /** Letters left out, each with a reason in plain words. */
  readonly problems: readonly { readonly index: number; readonly problem: string }[];
}

export interface TracedOptions {
  /** The photo's size in pixels, so a fraction across and a fraction down measure alike. */
  readonly imageSize: { readonly width: number; readonly height: number };
  readonly metrics?: HandMetrics;
  /** Height of the guide box the samples are put into. Default 320, the trainer's box. */
  readonly boxHeight?: number;
}

type Pt = { x: number; y: number };
type Obj = Record<string, unknown>;

class Refused extends Error {}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const fraction = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const X_LETTERS = new Set([..."acemnorsuvwxz"]);
const ASCENDERS = new Set([..."bdfhklt"]);
const DESCENDERS = new Set([..."gpqy"]);

/**
 * What a letter's box says about the line it sits on: its baseline and x-height in pixels, from
 * the letter's kind. Undefined for a character whose kind says nothing, such as a sign.
 */
export function lineFromBox(char: string, box: { top: number; bottom: number }, metrics: HandMetrics): { baseline: number; xHeight: number } | undefined {
  const h = box.bottom - box.top;
  if (X_LETTERS.has(char)) return { baseline: box.bottom, xHeight: h };
  if (ASCENDERS.has(char)) return { baseline: box.bottom, xHeight: (h * metrics.xHeight) / metrics.ascent };
  if (/^[A-Z0-9]$/.test(char)) return { baseline: box.bottom, xHeight: (h * metrics.xHeight) / metrics.capHeight };
  if (DESCENDERS.has(char)) {
    const unit = h / (metrics.xHeight + metrics.descent);
    return { baseline: box.bottom - unit * metrics.descent, xHeight: unit * metrics.xHeight };
  }
  return undefined;
}

/** Points closer than `minStep` to the last kept one are dropped; the last point is always kept. */
export function dropDuplicates(points: readonly Pt[], minStep: number): Pt[] {
  const out: Pt[] = [];
  points.forEach((q, i) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(q.x - last.x, q.y - last.y) >= minStep) out.push(q);
    else if (i === points.length - 1 && out.length > 1) out[out.length - 1] = q;
  });
  return out;
}

/** A path cut wherever one step is longer than `maxJump`: such a step is a lift the tracing missed. */
export function splitJumps(points: readonly Pt[], maxJump: number): Pt[][] {
  const out: Pt[][] = [];
  for (const q of points) {
    const run = out[out.length - 1];
    const last = run?.[run.length - 1];
    if (!run || !last || Math.hypot(q.x - last.x, q.y - last.y) > maxJump) out.push([q]);
    else run.push(q);
  }
  return out;
}

/** One pass of a [1, 2, 1] / 4 filter; the ends stay where they are. */
export function smoothPath(points: readonly Pt[]): Pt[] {
  return points.map((q, i) => {
    const a = points[i - 1];
    const b = points[i + 1];
    return a && b ? { x: (a.x + 2 * q.x + b.x) / 4, y: (a.y + 2 * q.y + b.y) / 4 } : { ...q };
  });
}

function readLetter(v: unknown, at: string): TracedLetter {
  if (!isObj(v)) throw new Refused(`${at} must be an object with char, box and strokes.`);
  if (typeof v.char !== "string" || v.char.length === 0 || v.char.length > 32) throw new Refused(`${at}: char must be text of 1 to 32 characters.`);
  const b = v.box;
  if (!isObj(b) || !fraction(b.x) || !fraction(b.y) || !fraction(b.width) || !fraction(b.height)) {
    throw new Refused(`${at}: the box needs x, y, width and height, each a fraction of the image from 0 to 1.`);
  }
  if (b.width <= 0 || b.height <= 0 || b.x + b.width > 1 + 1e-9 || b.y + b.height > 1 + 1e-9) {
    throw new Refused(`${at}: the box must have a size and lie inside the image.`);
  }
  if (!Array.isArray(v.strokes) || v.strokes.length === 0 || v.strokes.length > TRACED_LIMITS.strokes) {
    throw new Refused(`${at}: strokes must be a list of 1 to ${TRACED_LIMITS.strokes} lines.`);
  }
  const strokes = v.strokes.map((s: unknown, i: number) => {
    if (!Array.isArray(s) || s.length === 0 || s.length > TRACED_LIMITS.points) {
      throw new Refused(`${at}, stroke ${i + 1}: must be a list of 1 to ${TRACED_LIMITS.points} points.`);
    }
    return s.map((q: unknown, j: number) => {
      if (!isObj(q) || !fraction(q.x) || !fraction(q.y)) throw new Refused(`${at}, stroke ${i + 1}, point ${j + 1}: x and y must be fractions of the image from 0 to 1.`);
      return { x: q.x, y: q.y };
    });
  });
  if (v.line !== undefined && !(Number.isInteger(v.line) && (v.line as number) >= 0 && (v.line as number) < 10_000)) {
    throw new Refused(`${at}: line must be a whole number from 0.`);
  }
  return { char: v.char, box: { x: b.x, y: b.y, width: b.width, height: b.height }, strokes, ...(v.line !== undefined ? { line: v.line as number } : {}) };
}

/** The tracing's points with time and pressure from the speed model, in output units. */
function timed(points: readonly Pt[], emUnits: number): Sample[] {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  const total = lengths[lengths.length - 1]!;
  const shares = strokeTimes({ lengths, sigma: 0.3, amount: 1 });
  const speeds = relativeSpeeds(lengths, shares);
  const duration = total / ((DEFAULT_SETTINGS.speed * emUnits) / 1000);
  return points.map((q, i) => ({ x: q.x, y: q.y, t: shares[i]! * duration, pressure: Math.min(1, Math.max(0, 0.5 * speedPressure(speeds[i]!, 1))) }));
}

/**
 * Clean samples from letters traced off a photo. A bad letter is left out and named in
 * `problems`; a tracing too big to read at all, or a bad image size, throws HandError.
 */
export function fromTraced(letters: unknown, options: TracedOptions): TracedResult {
  const { width, height } = options.imageSize ?? { width: NaN, height: NaN };
  const side = (v: number): boolean => Number.isFinite(v) && v >= 1 && v <= TRACED_LIMITS.imageSide;
  if (!side(width) || !side(height)) throw new HandError({ path: "imageSize", problem: `width and height must be pixels from 1 to ${TRACED_LIMITS.imageSide}` });
  if (!Array.isArray(letters)) throw new HandError({ path: "letters", problem: "must be a list of traced letters" });
  if (letters.length > TRACED_LIMITS.letters) throw new HandError({ path: "letters", problem: `holds more than ${TRACED_LIMITS.letters} letters; send them in parts` });
  let points = 0;
  for (const l of letters) {
    if (isObj(l) && Array.isArray(l.strokes)) for (const s of l.strokes.slice(0, TRACED_LIMITS.strokes + 1)) points += Array.isArray(s) ? s.length : 0;
  }
  if (points > TRACED_LIMITS.totalPoints) throw new HandError({ path: "letters", problem: `holds more than ${TRACED_LIMITS.totalPoints} points in all; send them in parts` });

  const metrics = options.metrics ?? DEFAULT_METRICS;
  const guide = guideLines(metrics, options.boxHeight ?? 320);
  const guideX = guide.baseline - guide.xLine;
  const problems: { index: number; problem: string }[] = [];
  const read: { index: number; letter: TracedLetter; top: number; bottom: number; left: number; size: number }[] = [];
  letters.forEach((v, index) => {
    try {
      const letter = readLetter(v, `Letter ${index + 1}`);
      const b = letter.box;
      read.push({ index, letter, top: b.y * height, bottom: (b.y + b.height) * height, left: b.x * width, size: Math.max(b.width * width, b.height * height) });
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      problems.push({ index, problem: e.message });
    }
  });

  const lines = new Map<number, { baselines: number[]; xHeights: number[]; bottoms: number[] }>();
  const known = new Map<number, { baseline: number; xHeight: number }>();
  for (const r of read) {
    const key = r.letter.line ?? 0;
    const g = lines.get(key) ?? { baselines: [], xHeights: [], bottoms: [] };
    lines.set(key, g);
    g.bottoms.push(r.bottom);
    const est = lineFromBox(r.letter.char, r, metrics);
    if (est) {
      known.set(r.index, est);
      g.baselines.push(est.baseline);
      g.xHeights.push(est.xHeight);
    }
  }

  const samples: TracedSample[] = [];
  for (const r of read) {
    const g = lines.get(r.letter.line ?? 0)!;
    const own = known.get(r.index);
    const baseline = own?.baseline ?? median(g.baselines) ?? median(g.bottoms)!;
    const xHeight = median(g.xHeights) ?? ((r.bottom - r.top) * metrics.xHeight) / metrics.capHeight;
    if (!(xHeight > 0)) {
      problems.push({ index: r.index, problem: `Letter ${r.index + 1}: its height could not be measured.` });
      continue;
    }
    const k = guideX / xHeight;
    const runs = r.letter.strokes.flatMap((s) => {
      const px = s.map((q) => ({ x: q.x * width, y: q.y * height }));
      return splitJumps(dropDuplicates(px, r.size * 0.005), r.size * 0.6).map(smoothPath);
    });
    if (runs.length > TRACED_LIMITS.strokesAfterSplit) {
      problems.push({ index: r.index, problem: `Letter ${r.index + 1}: its lines break into more than ${TRACED_LIMITS.strokesAfterSplit} strokes.` });
      continue;
    }
    const strokes = runs.map((run, i): Stroke => ({
      meta: { id: `traced-${r.index}-${i}`, tool: "pen", color: "#1b1a18", baseWidth: 3, seed: hashSeed("traced", r.index, i), device: "pencil" },
      samples: timed(run.map((q) => ({ x: guide.em * 0.3 + (q.x - r.left) * k, y: guide.baseline + (q.y - baseline) * k })), guide.em),
    }));
    samples.push({ index: r.index, char: r.letter.char, sample: { strokes, baseline: guide.baseline, xHeight: guideX, source: "photo" } });
  }
  problems.sort((a, b) => a.index - b.index);
  return { samples, problems };
}
