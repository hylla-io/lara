/**
 * The trainer as a pure state machine: plain data in, plain data out. Each step returns a new
 * state and a short notice a screen reader announces.
 */
import { applyAdjustments, type Adjustment, setNatural, setSetting, type SettingId, withVariation } from "../adjust.ts";
import { BUILTIN_HAND } from "../builtin.ts";
import { blendGlyph, fitGlyph } from "../fit.ts";
import { type Glyph, type Hand, HandError, MAX_VARIATION, type NaturalFeatureId, TOOL_PRESETS, type VariationKind } from "../form.ts";
import { glyphsFor } from "../write.ts";
import { hashSeed, type Stroke } from "../linje.ts";
import { charFor, DEFAULT_QUEUE } from "./queue.ts";
import { judgeSample, type SlipVerdict } from "./slip.ts";

export const TRAINER_FORMAT = "handstil.trainer" as const;
export const TRAINER_FORMAT_VERSION = 2 as const;

export interface TrainerRules {
  /** Samples needed before the trainer fits an ideal. */
  readonly fitAfter: number;
  /** Median distance in em, after normalisation, above which a sample is held as a slip. */
  readonly slipThreshold: number;
  /** Samples needed before the slip rule judges at all. */
  readonly minOthers: number;
  readonly maxSamples: number;
  /** Points per path when fitting. */
  readonly points: number;
  /** Share a blended sample moves the ideal; 0 means 1 / (samples + 1). */
  readonly blendWeight: number;
  /** Set the hand's slant from the mean lean of the accepted characters. */
  readonly learnSlant: boolean;
}

export const DEFAULT_RULES: TrainerRules = {
  fitAfter: 3,
  slipThreshold: 0.12,
  minOthers: 2,
  maxSamples: 12,
  points: 32,
  blendWeight: 0,
  learnSlant: true,
};

/**
 * Where a sample came from. linje's strokes name the input device, and a photo is none of its
 * devices, so the trainer sample carries this itself: "pen" for writing in the box, "photo" for
 * letters traced off a picture.
 */
export const SAMPLE_SOURCES = ["pen", "photo"] as const;
export type SampleSource = (typeof SAMPLE_SOURCES)[number];

/** One writing in the guide box: strokes in box units, with the guide lines it was written on. */
export interface TrainerSample {
  readonly strokes: readonly Stroke[];
  /** Where the sample came from; "pen" when absent. */
  readonly source?: SampleSource;
  /** y of the baseline, in the strokes' units. */
  readonly baseline: number;
  /** Height of the x-height line above the baseline, in the strokes' units. */
  readonly xHeight: number;
  /**
   * Screen pixels per stroke unit while it was written (the view's zoom), when the page knew it.
   * The fit never reads it: a sample is put in em by its own xHeight, so the zoom it was written
   * at changes nothing in the shape. It tells how large the writing was on the glass.
   */
  readonly scale?: number;
}

export type EntryStatus = "collecting" | "fitted" | "accepted" | "skipped";

export interface TrainerEntry {
  readonly status: EntryStatus;
  readonly samples: readonly TrainerSample[];
  /** The ideal fitted or blended from the samples. */
  readonly fitted?: Glyph;
  /** Mean lean of the samples, in degrees. */
  readonly slant?: number;
  /** The hand's glyphs before the first accept, so redo can restore them; null when there were none. */
  readonly previous?: readonly Glyph[] | null;
}

export interface TrainerState {
  readonly format: typeof TRAINER_FORMAT;
  readonly version: typeof TRAINER_FORMAT_VERSION;
  readonly hand: Hand;
  readonly queue: readonly string[];
  readonly index: number;
  readonly entries: Readonly<Record<string, TrainerEntry>>;
  /** A sample the slip rule held back, waiting for keep or drop; `key` names its letter when it is not the current one. */
  readonly pending?: { readonly sample: TrainerSample; readonly verdict: SlipVerdict; readonly key?: string };
  readonly rules: TrainerRules;
  /** The seed of the preview writing. */
  readonly seed: number;
  /** The hand's slant before the trainer learned one, so redoing every accept restores it. */
  readonly baseSlant?: number;
  /** Inverses of the last adjustments, for undo. */
  readonly undo?: readonly Adjustment[];
  /** What the last step did, in words. */
  readonly notice: string;
}

export type TrainerAction =
  | { readonly type: "add"; readonly sample: TrainerSample }
  /** A sample for a named letter (a queue key, or the character it writes), which need not be the current one; the current letter stays. */
  | { readonly type: "addTo"; readonly key: string; readonly sample: TrainerSample }
  /**
   * Samples for many letters at once, as from one photo. Samples the slip rule would hold are
   * left out and named in the notice, unless `keepSlips` is set; nothing is held for a question.
   */
  | { readonly type: "addMany"; readonly samples: readonly { readonly key: string; readonly sample: TrainerSample }[]; readonly keepSlips?: boolean }
  | { readonly type: "keepSlip" }
  | { readonly type: "dropSlip" }
  | { readonly type: "remove"; readonly index: number }
  | { readonly type: "accept" }
  | { readonly type: "redo" }
  | { readonly type: "blend"; readonly sample: TrainerSample }
  | { readonly type: "skip" }
  | { readonly type: "next" }
  | { readonly type: "previous" }
  | { readonly type: "goto"; readonly key: string }
  | { readonly type: "set"; readonly setting: SettingId; readonly value: number }
  | { readonly type: "tool"; readonly kind: "pen" | "pencil" }
  | { readonly type: "newSeed" }
  | { readonly type: "adjust"; readonly adjustments: readonly Adjustment[] }
  | { readonly type: "undoAdjust" }
  /** How much the current letter varies: one kind, or `all`, as a multiplier over the hand's jitter. */
  | { readonly type: "vary"; readonly kind: VariationKind | "all"; readonly value: number }
  | { readonly type: "natural"; readonly feature: NaturalFeatureId; readonly on: boolean };

const EMPTY: TrainerEntry = { status: "collecting", samples: [] };

export function createTrainer(options: {
  hand?: Hand;
  queue?: readonly string[];
  rules?: Partial<TrainerRules>;
  seed?: number;
} = {}): TrainerState {
  const queue = options.queue ?? DEFAULT_QUEUE.map((q) => q.key);
  if (queue.length === 0) throw new HandError({ path: "queue", problem: "needs at least one character" });
  return {
    format: TRAINER_FORMAT,
    version: TRAINER_FORMAT_VERSION,
    hand: options.hand ?? BUILTIN_HAND,
    queue: [...queue],
    index: 0,
    entries: {},
    rules: { ...DEFAULT_RULES, ...options.rules },
    seed: (options.seed ?? 1) >>> 0,
    notice: `Write ${describeKey(queue[0]!)} in the box.`,
  };
}

/** The character the person is asked for now. */
export function currentKey(state: TrainerState): string {
  return state.queue[state.index]!;
}

export function entryOf(state: TrainerState, key = currentKey(state)): TrainerEntry {
  return state.entries[key] ?? EMPTY;
}

function describeKey(key: string): string {
  const c = charFor(key);
  return c === key ? `"${c}"` : `"${c}" (${key})`;
}

const joinable = (key: string): boolean => /^[a-zA-Z]$/.test(key);

function refit(state: TrainerState, key: string, samples: readonly TrainerSample[], keep: TrainerEntry): TrainerEntry {
  const base = { samples, ...(keep.previous !== undefined ? { previous: keep.previous } : {}) };
  if (samples.length < state.rules.fitAfter) return { ...base, status: "collecting" };
  const fit = fitGlyph({ samples, points: state.rules.points, metrics: state.hand.metrics, base: state.hand.settings.jitter, joinable: joinable(key) });
  return { ...base, status: "fitted", fitted: fit.glyph, slant: fit.slant };
}

function withEntry(state: TrainerState, key: string, entry: TrainerEntry, notice: string): TrainerState {
  return { ...state, entries: { ...state.entries, [key]: entry }, notice };
}

function learnedSlant(state: TrainerState): Hand {
  if (!state.rules.learnSlant) return state.hand;
  const slants = Object.values(state.entries).filter((e) => e.status === "accepted" && e.slant !== undefined).map((e) => e.slant!);
  if (slants.length === 0) {
    return state.baseSlant === undefined ? state.hand : { ...state.hand, settings: { ...state.hand.settings, slant: state.baseSlant } };
  }
  const mean = slants.reduce((a, b) => a + b, 0) / slants.length;
  const slant = Math.max(-30, Math.min(30, Math.round(mean * 2) / 2));
  return { ...state.hand, settings: { ...state.hand.settings, slant } };
}

function withGlyph(hand: Hand, key: string, glyphs: readonly Glyph[] | null): Hand {
  const next = { ...hand.glyphs };
  if (glyphs === null) delete next[key];
  else next[key] = glyphs;
  return { ...hand, glyphs: next };
}

function moveTo(state: TrainerState, index: number, lead = ""): TrainerState {
  const i = Math.max(0, Math.min(state.queue.length - 1, index));
  const key = state.queue[i]!;
  const e = entryOf(state, key);
  const where = `${i + 1} of ${state.queue.length}`;
  const tail = e.status === "accepted" ? "already accepted" : `${e.samples.length} of ${state.rules.fitAfter} samples`;
  return { ...state, index: i, notice: `${lead}${describeKey(key)}, ${where}, ${tail}.` };
}

/** The next character after the current one that is not yet accepted, or undefined. */
function nextOpen(state: TrainerState): number | undefined {
  for (let i = state.index + 1; i < state.queue.length; i++) {
    if (entryOf(state, state.queue[i]!).status !== "accepted") return i;
  }
  return undefined;
}

function samplesAdded(state: TrainerState, key: string, entry: TrainerEntry): string {
  const n = entry.samples.length;
  if (entry.status === "fitted") return `Sample ${n} of ${describeKey(key)} added. The ideal is fitted: accept, redo, or add more.`;
  return `Sample ${n} of ${state.rules.fitAfter} of ${describeKey(key)} added.`;
}

function verdictWords(v: SlipVerdict): string {
  if (!v.slip) return "";
  return v.reason === "strokes"
    ? `This sample has ${v.got} strokes, the others have ${v.expected}.`
    : `This sample is far from the others (${v.distance.toFixed(2)} em, the limit is ${v.threshold}).`;
}

/** The most samples one batch may carry. */
export const MAX_BATCH = 512;

/** Why a sample cannot go to a letter, or undefined when it can; a slip is judged separately. */
function cannotAdd(state: TrainerState, key: string, entry: TrainerEntry, sample: TrainerSample): string | undefined {
  if (!state.queue.includes(key)) return `${describeKey(key)} is not in the list`;
  if (sample.strokes.length === 0) return "nothing written";
  if (sample.source !== undefined && !(SAMPLE_SOURCES as readonly string[]).includes(sample.source)) return "the source must be pen or photo";
  if (entry.samples.length >= state.rules.maxSamples) return `${describeKey(key)} has ${state.rules.maxSamples} samples, the most`;
  return undefined;
}

function judge(state: TrainerState, entry: TrainerEntry, sample: TrainerSample): SlipVerdict {
  return judgeSample({
    sample,
    others: entry.samples,
    rule: { threshold: state.rules.slipThreshold, minOthers: state.rules.minOthers, points: state.rules.points },
    metrics: state.hand.metrics,
  });
}

/** The queue key for a key or for the character it writes, so "α" finds "alpha"; else the input. */
function queueKey(state: TrainerState, keyOrChar: string): string {
  if (state.queue.includes(keyOrChar)) return keyOrChar;
  return state.queue.find((k) => charFor(k) === keyOrChar) ?? keyOrChar;
}

/** Adds one sample to a named letter, holding it when the slip rule says so; the current letter stays. */
function addTo(state: TrainerState, named: string, sample: TrainerSample): TrainerState {
  if (state.pending) return { ...state, notice: "Keep or drop the held sample first." };
  const key = queueKey(state, named);
  const entry = entryOf(state, key);
  const why = cannotAdd(state, key, entry, sample);
  if (why !== undefined) {
    // Writing in the box keeps its short, familiar notices; a named letter's notice names it.
    if (key === currentKey(state) && sample.strokes.length === 0) return { ...state, notice: "Nothing written yet." };
    if (key === currentKey(state) && entry.samples.length >= state.rules.maxSamples) {
      return { ...state, notice: `${state.rules.maxSamples} samples is the most; remove one first.` };
    }
    return { ...state, notice: `Not added: ${why}.` };
  }
  const verdict = judge(state, entry, sample);
  if (verdict.slip) {
    const pending = key === currentKey(state) ? { sample, verdict } : { sample, verdict, key };
    const of = key === currentKey(state) ? "" : `For ${describeKey(key)}: `;
    return { ...state, pending, notice: `${of}${verdictWords(verdict)} Keep it anyway, or drop it?` };
  }
  const next = refit(state, key, [...entry.samples, sample], entry);
  return withEntry(state, key, next, samplesAdded(state, key, next));
}

/** Adds many samples at once; one notice says what was added and what was left out. */
function addMany(state: TrainerState, items: readonly { key: string; sample: TrainerSample }[], keepSlips: boolean): TrainerState {
  if (state.pending) return { ...state, notice: "Keep or drop the held sample first." };
  if (items.length === 0) return { ...state, notice: "No samples to add." };
  if (items.length > MAX_BATCH) return { ...state, notice: `Not added: at most ${MAX_BATCH} samples at once.` };
  let s = state;
  const added = new Map<string, number>();
  const left: string[] = [];
  for (const item of items) {
    const key = queueKey(s, item.key);
    const sample = item.sample;
    const entry = entryOf(s, key);
    const why = cannotAdd(s, key, entry, sample);
    if (why !== undefined) {
      left.push(why);
      continue;
    }
    if (!keepSlips && judge(s, entry, sample).slip) {
      left.push(`a sample of ${describeKey(key)} far from the others`);
      continue;
    }
    s = withEntry(s, key, refit(s, key, [...entry.samples, sample], entry), "");
    added.set(key, (added.get(key) ?? 0) + 1);
  }
  const n = [...added.values()].reduce((a, b) => a + b, 0);
  const letters = [...added.keys()].map(describeKey);
  const head = n === 0 ? "No samples added." : `Added ${n} sample${n === 1 ? "" : "s"} to ${letters.length === 1 ? letters[0] : `${letters.length} letters: ${letters.join(", ")}`}.`;
  const tail = left.length === 0 ? "" : ` Left out ${left.length}: ${[...new Set(left)].join("; ")}.`;
  return { ...s, notice: head + tail };
}

/** One step of the trainer. A step that cannot apply leaves the state as it was, with a notice saying why. */
export function step(state: TrainerState, action: TrainerAction): TrainerState {
  try {
    return apply(state, action);
  } catch (e) {
    if (e instanceof HandError) return { ...state, notice: `Not done: ${e.message.replace(/^handstil: /, "")}` };
    throw e;
  }
}

function apply(state: TrainerState, action: TrainerAction): TrainerState {
  const key = currentKey(state);
  const entry = entryOf(state, key);
  switch (action.type) {
    case "add":
      return addTo(state, key, action.sample);
    case "addTo":
      return addTo(state, action.key, action.sample);
    case "addMany":
      return addMany(state, action.samples, action.keepSlips === true);
    case "keepSlip": {
      if (!state.pending) return { ...state, notice: "No sample is held." };
      const { pending: _held, ...rest } = state;
      const at = state.pending.key ?? key;
      const held = entryOf(state, at);
      const next = refit(rest, at, [...held.samples, state.pending.sample], held);
      return withEntry(rest, at, next, `Kept. ${samplesAdded(rest, at, next)}`);
    }
    case "dropSlip": {
      if (!state.pending) return { ...state, notice: "No sample is held." };
      const { pending: _held, ...rest } = state;
      return { ...rest, notice: "Dropped the held sample." };
    }
    case "remove": {
      if (!(action.index >= 0 && action.index < entry.samples.length)) return { ...state, notice: "No such sample." };
      const samples = entry.samples.filter((_, i) => i !== action.index);
      const next = refit(state, key, samples, entry);
      return withEntry(state, key, next, `Removed sample ${action.index + 1}; ${samples.length} left.`);
    }
    case "accept": {
      if (!entry.fitted || entry.status === "accepted") return { ...state, notice: "Nothing to accept yet." };
      const previous = entry.previous !== undefined ? entry.previous : (state.hand.glyphs[key] ?? null);
      const accepted: TrainerEntry = { ...entry, status: "accepted", previous };
      const s1 = {
        ...state,
        hand: withGlyph(state.hand, key, [entry.fitted]),
        entries: { ...state.entries, [key]: accepted },
        baseSlant: state.baseSlant ?? state.hand.settings.slant,
      };
      const s2 = { ...s1, hand: learnedSlant(s1) };
      const n = nextOpen(s2);
      const lead = `Accepted ${describeKey(key)}. `;
      return n === undefined ? { ...s2, notice: `${lead}Every character is done.` } : moveTo(s2, n, `${lead}Next: `);
    }
    case "redo": {
      const hand = entry.previous !== undefined ? withGlyph(state.hand, key, entry.previous) : state.hand;
      const { [key]: _gone, ...entries } = state.entries;
      const s1: TrainerState = { ...state, hand, entries };
      return { ...s1, hand: entry.status === "accepted" ? learnedSlant(s1) : hand, notice: `Cleared ${describeKey(key)}; write it again.` };
    }
    case "blend": {
      if (!entry.fitted) return { ...state, notice: "Blend needs a fitted ideal first." };
      const weight = state.rules.blendWeight > 0 ? state.rules.blendWeight : 1 / (entry.samples.length + 1);
      const glyph = blendGlyph({
        glyph: entry.fitted,
        toward: action.sample,
        weight,
        points: state.rules.points,
        metrics: state.hand.metrics,
        base: state.hand.settings.jitter,
        joinable: joinable(key),
      });
      const next: TrainerEntry = { ...entry, samples: [...entry.samples, action.sample], fitted: glyph };
      const hand = entry.status === "accepted" ? withGlyph(state.hand, key, [glyph]) : state.hand;
      return { ...withEntry(state, key, next, `Blended one more sample into ${describeKey(key)}.`), hand };
    }
    case "skip": {
      const skipped: TrainerEntry = entry.status === "accepted" ? entry : { ...entry, status: "skipped" };
      const s1 = { ...state, entries: { ...state.entries, [key]: skipped } };
      return moveTo(s1, Math.min(state.index + 1, state.queue.length - 1), `Skipped ${describeKey(key)}. Next: `);
    }
    case "next":
      return moveTo(state, state.index + 1);
    case "previous":
      return moveTo(state, state.index - 1);
    case "goto": {
      const i = state.queue.indexOf(action.key);
      return i < 0 ? { ...state, notice: "That character is not in the list." } : moveTo(state, i);
    }
    case "set":
      return { ...state, hand: setSetting(state.hand, action.setting, action.value), notice: "" };
    case "tool": {
      const tools = { ...state.hand.tools };
      tools[action.kind] ??= TOOL_PRESETS[action.kind]!;
      return {
        ...state,
        hand: { ...state.hand, tools, settings: { ...state.hand.settings, tool: action.kind } },
        notice: `Writing with a ${action.kind}.`,
      };
    }
    case "newSeed":
      return { ...state, seed: hashSeed(state.seed, "trainer", "next") >>> 0, notice: "A new instance of the preview." };
    case "adjust": {
      const result = applyAdjustments(state.hand, action.adjustments);
      return { ...state, hand: result.hand, undo: result.undo, notice: `Applied ${result.applied.length} adjustments.` };
    }
    case "vary": {
      if (!(Number.isFinite(action.value) && action.value >= 0 && action.value <= MAX_VARIATION)) {
        return { ...state, notice: `Not done: a letter's variation is from 0 to ${MAX_VARIATION} times the hand's.` };
      }
      const set = (g: Glyph): Glyph => withVariation(g, action.kind, action.value);
      const found = glyphsFor(state.hand, key);
      // The hand's glyph changes when it is what the preview writes: accepted, or nothing fitted yet.
      const inHand = found && (entry.status === "accepted" || !entry.fitted);
      const hand = inHand ? { ...state.hand, glyphs: { ...state.hand.glyphs, [found.key]: found.variants.map(set) } } : state.hand;
      if (!entry.fitted && !inHand) return { ...state, notice: `The hand has no ${describeKey(key)} yet.` };
      const entries = entry.fitted ? { ...state.entries, [key]: { ...entry, fitted: set(entry.fitted) } } : state.entries;
      return { ...state, hand, entries, notice: "" };
    }
    case "natural": {
      const hand = setNatural(state.hand, action.feature, action.on);
      return { ...state, hand, notice: "" };
    }
    case "undoAdjust": {
      if (!state.undo) return { ...state, notice: "Nothing to undo." };
      const result = applyAdjustments(state.hand, state.undo);
      const { undo: _done, ...rest } = state;
      return { ...rest, hand: result.hand, notice: "Undid the last adjustments." };
    }
  }
}
