/** Trainer progress as plain JSON, so a session can stop and go on later. Every field is checked on load. */
import { HandError, type JitterAmounts } from "../form.ts";
import { type Stroke, validateStroke } from "../linje.ts";
import { validateGlyph, validateHand } from "../validate.ts";
import {
  DEFAULT_RULES,
  type EntryStatus,
  SAMPLE_SOURCES,
  type SampleSource,
  TRAINER_FORMAT,
  TRAINER_FORMAT_VERSION,
  type TrainerEntry,
  type TrainerRules,
  type TrainerSample,
  type TrainerState,
} from "./state.ts";

/** Bounds on the work a hostile file can cause. */
export const TRAINER_LIMITS = { queue: 4096, samples: 64, strokes: 32 } as const;

type Obj = Record<string, unknown>;

function fail(path: string, problem: string): never {
  throw new HandError({ path, problem });
}

function obj(v: unknown, path: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(path, "must be an object");
  return v as Obj;
}

function num(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) fail(path, `must be a number from ${min} to ${max}`);
  return v;
}

function list(v: unknown, path: string, max: number): readonly unknown[] {
  if (!Array.isArray(v) || v.length > max) fail(path, `must be an array of at most ${max} items`);
  return v;
}

function sample(v: unknown, path: string): TrainerSample {
  const o = obj(v, path);
  const strokes = list(o.strokes, `${path}.strokes`, TRAINER_LIMITS.strokes).map((s, i) => {
    try {
      validateStroke(s as Stroke);
    } catch (e) {
      fail(`${path}.strokes[${i}]`, e instanceof Error ? e.message : "is not a stroke");
    }
    return s as Stroke;
  });
  const out = {
    strokes,
    baseline: num(o.baseline, `${path}.baseline`, -1e7, 1e7),
    xHeight: num(o.xHeight, `${path}.xHeight`, 1e-6, 1e7),
    ...(o.scale !== undefined ? { scale: num(o.scale, `${path}.scale`, 0.01, 100) } : {}),
  };
  if (o.source === undefined) return out;
  if (!(SAMPLE_SOURCES as readonly unknown[]).includes(o.source)) fail(`${path}.source`, `must be one of ${SAMPLE_SOURCES.join(", ")}`);
  return { ...out, source: o.source as SampleSource };
}

const STATUSES: readonly EntryStatus[] = ["collecting", "fitted", "accepted", "skipped"];

function entry(v: unknown, path: string, base: JitterAmounts): TrainerEntry {
  const o = obj(v, path);
  if (!STATUSES.includes(o.status as EntryStatus)) fail(`${path}.status`, `must be one of ${STATUSES.join(", ")}`);
  const out: { -readonly [K in keyof TrainerEntry]: TrainerEntry[K] } = {
    status: o.status as EntryStatus,
    samples: list(o.samples, `${path}.samples`, TRAINER_LIMITS.samples).map((s, i) => sample(s, `${path}.samples[${i}]`)),
  };
  if (o.fitted !== undefined) out.fitted = validateGlyph(o.fitted, `${path}.fitted`, base);
  if (o.slant !== undefined) out.slant = num(o.slant, `${path}.slant`, -90, 90);
  if (o.previous !== undefined) {
    out.previous = o.previous === null ? null : list(o.previous, `${path}.previous`, 16).map((g, i) => validateGlyph(g, `${path}.previous[${i}]`, base));
  }
  return out;
}

function rules(v: unknown): TrainerRules {
  const o = obj(v ?? {}, "rules");
  const pick = (k: keyof TrainerRules, min: number, max: number): number =>
    o[k] === undefined ? (DEFAULT_RULES[k] as number) : num(o[k], `rules.${k}`, min, max);
  if (o.learnSlant !== undefined && typeof o.learnSlant !== "boolean") fail("rules.learnSlant", "must be true or false");
  return {
    fitAfter: pick("fitAfter", 1, 64),
    slipThreshold: pick("slipThreshold", 0, 10),
    minOthers: pick("minOthers", 1, 64),
    maxSamples: pick("maxSamples", 1, TRAINER_LIMITS.samples),
    points: pick("points", 4, 256),
    blendWeight: pick("blendWeight", 0, 1),
    learnSlant: (o.learnSlant as boolean | undefined) ?? DEFAULT_RULES.learnSlant,
  };
}

function pickNumbers(o: Obj): Partial<JitterAmounts> {
  const out: Partial<Record<keyof JitterAmounts, number>> = {};
  for (const k of ["starts", "ends", "curvature"] as const) if (typeof o[k] === "number") out[k] = o[k];
  return out;
}

/** The progress as JSON text. */
export function saveTrainer(state: TrainerState): string {
  return JSON.stringify(state);
}

function parse(text: string, path: string): Obj {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail(path, "is not valid JSON");
  }
  return obj(parsed, path);
}

/**
 * Progress JSON split into the hand and the rest, so a store that keeps the hand on its own
 * need not keep or send it twice. Both parts are JSON text; `joinProgress` puts them back.
 * Nothing is checked here beyond the outline: `loadTrainer` checks the joined progress.
 */
export function splitProgress(text: string): { hand: string; progress: string } {
  const o = parse(text, "trainer");
  if (o.format !== TRAINER_FORMAT) fail("format", `must be "${TRAINER_FORMAT}"`);
  const { hand, ...rest } = o;
  return { hand: JSON.stringify(obj(hand, "hand")), progress: JSON.stringify(rest) };
}

/**
 * The progress JSON again from its two parts. The hand goes back where `saveTrainer` puts it,
 * after the version, so joining what `splitProgress` made gives the same text.
 */
export function joinProgress(parts: { hand: string; progress: string }): string {
  const hand = parse(parts.hand, "hand");
  const rest = parse(parts.progress, "trainer");
  if (rest.format !== TRAINER_FORMAT) fail("format", `must be "${TRAINER_FORMAT}"`);
  if (Object.hasOwn(rest, "hand")) fail("hand", "the progress part must not hold a hand of its own");
  const out: Obj = {};
  for (const [k, v] of Object.entries(rest)) {
    out[k] = v;
    if (k === "version") out.hand = hand;
  }
  if (!Object.hasOwn(out, "hand")) out.hand = hand;
  return JSON.stringify(out);
}

/** Progress from JSON text; throws HandError on bad JSON or a bad field. A held slip is not kept. */
export function loadTrainer(text: string): TrainerState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail("trainer", "is not valid JSON");
  }
  const o = obj(parsed, "trainer");
  if (o.format !== TRAINER_FORMAT) fail("format", `must be "${TRAINER_FORMAT}"`);
  if (o.hand === undefined) fail("hand", "is missing; join the hand and the progress with joinProgress first");
  // Version 1 differs only in the hand and glyphs inside it, which the hand reader migrates.
  if (o.version !== 1 && o.version !== TRAINER_FORMAT_VERSION) fail("version", `this build reads versions 1 and ${TRAINER_FORMAT_VERSION}`);
  const rawHand = obj(o.hand, "hand");
  const rawJitter = obj(obj(rawHand.settings, "hand.settings").jitter, "hand.settings.jitter");
  const hand = validateHand(rawHand);
  // A version 1 glyph's jitter was in em of the hand it was fitted for; the stored hand's amounts read it back.
  const base = { ...hand.settings.jitter, ...pickNumbers(rawJitter) };
  const queue = list(o.queue, "queue", TRAINER_LIMITS.queue).map((k, i) => {
    if (typeof k !== "string" || k.length === 0 || k.length > 32) fail(`queue[${i}]`, "must be a short string");
    return k;
  });
  if (queue.length === 0) fail("queue", "needs at least one character");
  const e = obj(o.entries, "entries");
  const entries: Record<string, TrainerEntry> = {};
  for (const k of Object.keys(e)) {
    if (!queue.includes(k)) fail(`entries.${k.slice(0, 32)}`, "is not in the queue");
    entries[k] = entry(e[k], `entries.${k}`, base);
  }
  const seed = num(o.seed, "seed", 0, 0xffffffff);
  const baseSlant = o.baseSlant === undefined ? undefined : num(o.baseSlant, "baseSlant", -45, 45);
  if (!Number.isInteger(seed)) fail("seed", "must be an integer");
  return {
    format: TRAINER_FORMAT,
    version: TRAINER_FORMAT_VERSION,
    hand,
    queue,
    index: Math.floor(num(o.index, "index", 0, queue.length - 1)),
    entries,
    rules: rules(o.rules),
    seed,
    ...(baseSlant !== undefined ? { baseSlant } : {}),
    notice: "Progress loaded.",
  };
}
