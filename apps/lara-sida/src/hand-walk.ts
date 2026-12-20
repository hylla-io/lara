/**
 * The guided walk of "Train your hand", as plain data: what is asked, in what order, and what a
 * written prompt does to the hand. Words first, then lines, digits, and a separate maths part; an
 * all-caps writer is asked for capitals and for small capitals. Each written prompt is cut into
 * letters by handstil (segmentWriting); the sure letters become samples of their glyph (maths
 * symbols under their own "math:" keys), the unsure ones are asked for again alone at the end of
 * the part, and the spacing of the line is measured. Leaving at any point keeps what was written:
 * the hand is fitted from what there is (fitAfter 1). The walk's record travels inside the
 * trainer progress, under "walk", so the server keeps it with the hand.
 */
import {
  type Adjustment,
  applyAdjustments,
  BUILTIN_HAND,
  fitSpacing,
  type GlyphPath,
  type Hand,
  mathKey,
  patchGlyph,
  pieceStrokes,
  type RubOut,
  type SegmentGuides,
  segmentWriting,
  type SpacingSample,
  SYMBOL_ALIASES,
  type Unsure,
  withScript,
} from "handstil";
import { DEFAULT_QUEUE, step, type TrainerSample, type TrainerState } from "handstil/trainer";
import type { Stroke } from "linje";
import { DEFAULT_PEN, type PenProfile, parsePenProfile } from "./pen-profile.ts";
import { parseZoom, ZOOM } from "./hand-surface.ts";

export type WalkPart = "words" | "small" | "lines" | "digits" | "math" | "again" | "paragraph" | "own";
export type Role = "text" | "math";
export type Handed = "right" | "left";

export interface Prompt {
  readonly id: string;
  readonly part: WalkPart;
  /** What to write. */
  readonly text: string;
  readonly role: Role;
  /** For an all-caps writer's small letters: shown as small capitals. */
  readonly small?: true;
  /** Why a letter is asked again, in plain words. */
  readonly why?: string;
  /** Asked before anything else: the person chose to write this letter again. */
  readonly now?: true;
}

export interface WalkSetup {
  readonly handed: Handed;
  readonly allCaps: boolean;
}

/**
 * A change the person made to one fitted shape, kept so a later fit of the same letter honours
 * it: a spot rubbed out and that part drawn again, or an adjustment (a slider, a tweak).
 */
export type Patch = { readonly rubbed: readonly RubOut[]; readonly drawn: readonly GlyphPath[] } | { readonly adjust: Adjustment };

/** A change to a whole-hand setting the person made, kept as an offset over what the walk fits. */
export interface HandEdit {
  readonly setting: string;
  readonly change: number;
}

export interface WalkRecord {
  readonly v: 1;
  readonly setup: WalkSetup;
  /** Prompts written or skipped, by id. */
  readonly done: readonly string[];
  /** Letters asked for again, alone, in the order they are asked. */
  readonly again: readonly Prompt[];
  /** Spacing measured from each written line (the most recent kept). */
  readonly spacing: readonly SpacingSample[];
  readonly pen: PenProfile;
  readonly patches: Readonly<Record<string, readonly Patch[]>>;
  readonly handEdits: readonly HandEdit[];
  /** How far the writing surface is turned, in radians. */
  readonly turn: number;
  /** The writer's zoom on the surface (hand-surface.ts): how large they write on the glass. */
  readonly zoom: number;
}

export const MAX_SPACING = 60;
export const MAX_AGAIN_PER_LETTER = 2;

const WORDS = ["the", "and", "jump", "quiz", "box", "five", "gym", "wake", "lucky", "sort"];
const LINES = ["the quick brown fox", "jumps over the lazy dog", "pack my box with", "five dozen liquor jugs", "how vexingly quick", "daft zebras jump"];
const CAPS_LINES = ["The Quick Brown Fox", "Jumps Over The Lazy Dog", "Pack My Box With", "Five Dozen Liquor Jugs"];
const DIGITS = ["0 1 2 3 4", "5 6 7 8 9", "1984 2025 365"];
const MATH = ["x + y = 1", "n − 1 < 2n", "3x × 4y ÷ 2", "a ± b > c", "α β θ π", "λ σ φ ω", "∫ f dx", "∑ n ∞", "√ x ( y )"];

/** Every prompt of the walk, in order. */
export function walkPlan(setup: WalkSetup): readonly Prompt[] {
  const p = (part: WalkPart, text: string, role: Role = "text", extra: Partial<Prompt> = {}): Prompt => ({ id: part + ":" + text, part, text, role, ...extra });
  const words = setup.allCaps
    ? [...WORDS.map((w) => p("words", w.toUpperCase())), ...WORDS.map((w) => p("small", w, "text", { small: true }))]
    : WORDS.map((w) => p("words", w));
  return [...words, ...(setup.allCaps ? CAPS_LINES : LINES).map((l) => p("lines", l)), ...DIGITS.map((d) => p("digits", d)), ...MATH.map((m) => p("math", m, "math"))];
}

export const PART_WORDS: Readonly<Record<WalkPart, string>> = {
  words: "Write this word",
  small: "Write it in your small capitals",
  lines: "Write this line",
  digits: "Write these numbers",
  math: "Write this as you write maths",
  again: "Once more, just this",
  paragraph: "Write this paragraph",
  own: "Your own text",
};

export function newWalk(setup: WalkSetup): WalkRecord {
  return { v: 1, setup, done: [], again: [], spacing: [], pen: DEFAULT_PEN, patches: {}, handEdits: [], turn: 0, zoom: ZOOM.start };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && s.length <= 200).slice(0, max) : []);
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number" && Number.isFinite(n)).slice(0, 400) : []);

function readPrompt(v: unknown): Prompt | null {
  if (!isObj(v) || typeof v.id !== "string" || typeof v.text !== "string" || v.text.length === 0 || v.text.length > 64) return null;
  const role: Role = v.role === "math" ? "math" : "text";
  return { id: v.id.slice(0, 100), part: "again", text: v.text, role, ...(v.small === true ? { small: true as const } : {}), ...(typeof v.why === "string" ? { why: v.why.slice(0, 200) } : {}), ...(v.now === true ? { now: true as const } : {}) };
}

const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 10;

function readAdjust(v: unknown): Adjustment | null {
  if (!isObj(v) || typeof v.setting !== "string" || v.setting.length > 40 || typeof v.change !== "number" || !Number.isFinite(v.change)) return null;
  const region = isObj(v.region) && typeof v.region.name === "string" ? { region: { name: v.region.name } as Adjustment["region"] & object } : {};
  const direction = typeof v.direction === "string" ? { direction: v.direction as Adjustment["direction"] & string } : {};
  return { ...(typeof v.glyph === "string" ? { glyph: v.glyph.slice(0, 32) } : {}), setting: v.setting, change: v.change, ...region, ...direction };
}

function readPatch(v: unknown): Patch | null {
  if (isObj(v) && isObj(v.adjust)) {
    const adjust = readAdjust(v.adjust);
    return adjust === null ? null : { adjust };
  }
  if (!isObj(v) || !Array.isArray(v.rubbed) || !Array.isArray(v.drawn)) return null;
  const rubbed = v.rubbed.flatMap((r) => (isObj(r) && fin(r.x) && fin(r.y) && fin(r.r) ? [{ x: r.x, y: r.y, r: r.r }] : [])).slice(0, 200);
  const drawn = v.drawn
    .flatMap((p) => (Array.isArray(p) ? [p.flatMap((q) => (isObj(q) && fin(q.x) && fin(q.y) ? [{ x: q.x, y: q.y, ...(fin(q.p) && q.p >= 0 && q.p <= 1 ? { p: q.p } : {}) }] : [])).slice(0, 2000)] : []))
    .filter((p) => p.length > 0)
    .slice(0, 16);
  return { rubbed, drawn };
}

/** The walk record inside stored progress; a fresh one (right-handed, not all caps) when there is none. */
export function readWalk(progress: string | null): WalkRecord {
  let o: unknown;
  try {
    o = progress === null ? null : JSON.parse(progress);
  } catch {
    o = null;
  }
  const w = isObj(o) && isObj(o.walk) ? o.walk : null;
  if (w === null) return newWalk({ handed: "right", allCaps: false });
  const setup: WalkSetup = { handed: isObj(w.setup) && w.setup.handed === "left" ? "left" : "right", allCaps: isObj(w.setup) && w.setup.allCaps === true };
  const spacing = Array.isArray(w.spacing)
    ? w.spacing.flatMap((s): SpacingSample[] => (isObj(s) ? [{ letterGaps: nums(s.letterGaps), wordGaps: nums(s.wordGaps), bottoms: nums(s.bottoms), heights: nums(s.heights), slant: typeof s.slant === "number" && Number.isFinite(s.slant) ? s.slant : undefined }] : [])).slice(-MAX_SPACING)
    : [];
  const patches: Record<string, Patch[]> = {};
  if (isObj(w.patches)) for (const [k, list] of Object.entries(w.patches).slice(0, 200)) if (Array.isArray(list) && k.length <= 32) patches[k] = list.flatMap((p) => readPatch(p) ?? []).slice(0, 16);
  return {
    v: 1,
    setup,
    done: strings(w.done, 400),
    again: Array.isArray(w.again) ? w.again.flatMap((p) => readPrompt(p) ?? []).slice(0, 60) : [],
    spacing,
    pen: parsePenProfile(w.pen),
    patches,
    handEdits: Array.isArray(w.handEdits) ? w.handEdits.flatMap((e): HandEdit[] => (isObj(e) && typeof e.setting === "string" && e.setting.length <= 40 && typeof e.change === "number" && Number.isFinite(e.change) ? [{ setting: e.setting, change: e.change }] : [])).slice(0, 200) : [],
    turn: typeof w.turn === "number" && Number.isFinite(w.turn) ? w.turn : 0,
    zoom: parseZoom(w.zoom),
  };
}

/** The progress text the server keeps: the trainer's own, with the walk record beside it. */
export function progressText(state: TrainerState, walk: WalkRecord): string {
  return JSON.stringify({ ...state, walk });
}

/** What to ask now: letters asked again come when the part they came from is over; null at the end. */
export function nextPrompt(plan: readonly Prompt[], walk: WalkRecord): Prompt | null {
  const now = walk.again.find((p) => p.now === true);
  if (now) return now;
  const done = new Set(walk.done);
  const next = plan.find((p) => !done.has(p.id));
  const last = [...plan].reverse().find((p) => done.has(p.id));
  const again = walk.again[0];
  if (again && (!next || (last !== undefined && next.part !== last.part))) return again;
  return next ?? null;
}

export function progressOf(plan: readonly Prompt[], walk: WalkRecord): { readonly done: number; readonly total: number; readonly fraction: number } {
  const done = walk.done.length;
  const left = plan.filter((p) => !walk.done.includes(p.id)).length + walk.again.length;
  const total = done + left;
  return { done, total, fraction: total === 0 ? 1 : done / total };
}

/** The prompt marked done without writing: Next on an empty surface. */
export function skipPrompt(walk: WalkRecord, prompt: Prompt): WalkRecord {
  return { ...walk, done: [...walk.done, prompt.id], again: walk.again.filter((p) => p.id !== prompt.id) };
}

/** The glyph key a written character trains, or null when the hand keeps no such glyph. */
export function keyFor(char: string, role: Role): string | null {
  const text = BUILTIN_HAND.glyphs[char] ? char : SYMBOL_ALIASES[char] !== undefined && BUILTIN_HAND.glyphs[SYMBOL_ALIASES[char]!] ? SYMBOL_ALIASES[char]! : null;
  if (text === null) return null;
  return role === "math" ? mathKey(text) : text;
}

/** A prompt for one letter alone, three times. */
export function againPrompt(char: string, role: Role, why: string, small = false, n = 1): Prompt {
  return { id: "again:" + role + ":" + char + ":" + n, part: "again", text: [char, char, char].join(" "), role, why, ...(small ? { small: true as const } : {}) };
}

/** The trainer set for the walk: a glyph is fitted from its first writing, and every key it may train is in its queue. */
export function walkTrainer(state: TrainerState, keys: readonly string[] = []): TrainerState {
  const queue = new Set(state.queue);
  const add = [...DEFAULT_QUEUE.map((q) => q.key), ...keys].filter((k) => !queue.has(k));
  const rules = state.rules.fitAfter === 1 ? state.rules : { ...state.rules, fitAfter: 1 };
  return add.length === 0 && rules === state.rules ? state : { ...state, queue: [...state.queue, ...add], rules };
}

/** The glyph with the person's patches applied again, in order; a patch that no longer fits is skipped. */
export function withPatches(state: TrainerState, key: string, patches: readonly Patch[]): TrainerState {
  const glyphs = state.hand.glyphs[key];
  if (!glyphs || patches.length === 0) return state;
  const next = glyphs.map((g) => {
    let out = g;
    for (const p of patches) {
      if ("adjust" in p) continue;
      try {
        out = patchGlyph(out, p.rubbed, p.drawn);
      } catch {
        // A patch that rubs out everything left by a new fit is left out.
      }
    }
    return out;
  });
  let hand: Hand = { ...state.hand, glyphs: { ...state.hand.glyphs, [key]: next } };
  // Adjustments go after, in their own order among the patches: replay the whole list.
  if (patches.some((p) => "adjust" in p)) {
    hand = { ...state.hand };
    for (const p of patches) {
      try {
        if ("adjust" in p) hand = applyAdjustments(hand, [{ ...p.adjust, glyph: key }]).hand;
        else hand = { ...hand, glyphs: { ...hand.glyphs, [key]: hand.glyphs[key]!.map((g) => patchGlyph(g, p.rubbed, p.drawn)) } };
      } catch {
        // One that no longer applies to a new fit is left out.
      }
    }
  }
  return { ...state, hand };
}

/** Takes in samples for keys and accepts each fitted glyph; the current letter stays where it was. */
export function addSamples(state0: TrainerState, items: readonly { key: string; sample: TrainerSample }[], patches: WalkRecord["patches"] = {}): TrainerState {
  if (items.length === 0) return state0;
  let s = walkTrainer(state0, items.map((i) => i.key));
  const back = s.queue[s.index]!;
  s = step(s, { type: "addMany", samples: items, keepSlips: true });
  for (const key of new Set(items.map((i) => i.key))) {
    s = step(s, { type: "goto", key });
    const e = s.entries[key];
    if (e?.fitted && e.status !== "accepted") s = step(s, { type: "accept" });
    s = withPatches(s, key, patches[key] ?? []);
  }
  return step(s, { type: "goto", key: back });
}

/** Sums of the person's own changes to each hand setting. */
export function handOffsets(walk: Pick<WalkRecord, "handEdits">): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of walk.handEdits) out.set(e.setting, (out.get(e.setting) ?? 0) + e.change);
  return out;
}

const RANGES: Readonly<Record<string, readonly [number, number]>> = { slant: [-30, 30], letterGap: [-0.1, 0.4], wordGap: [0.1, 1], baselineWander: [0, 0.1], "jitter.size": [0, 0.2] };
const within = (id: string, v: number): number => {
  const r = RANGES[id];
  return r ? Math.min(r[1], Math.max(r[0], Math.round(v * 1e4) / 1e4)) : v;
};

export interface Written {
  /** Strokes in the surface's upright units. */
  readonly strokes: readonly Stroke[];
  readonly guides: SegmentGuides;
  /** The zoom each stroke was written at, by stroke id; kept with each letter's sample as its scale. */
  readonly scales?: ReadonlyMap<string, number>;
}

export interface WriteResult {
  readonly state: TrainerState;
  readonly walk: WalkRecord;
  /** Letters taken in. */
  readonly letters: number;
  readonly unsure: readonly Unsure[];
}

/**
 * One written prompt into the hand: its letters cut out and added as samples, its spacing kept,
 * and the letters that could not be told apart queued to be asked alone (twice at most each).
 */
export function writePrompt(state: TrainerState, walk: WalkRecord, prompt: Prompt, written: Written): WriteResult {
  const mode = prompt.role === "math" ? "math" : walk.setup.allCaps ? "caps" : "text";
  const seg = segmentWriting({ text: prompt.text, strokes: written.strokes, guides: written.guides, mode, hand: state.hand });
  const items: { key: string; sample: TrainerSample }[] = [];
  for (const l of seg.letters) {
    if (!l.sure) continue;
    const key = keyFor(l.char, prompt.role);
    const strokes = pieceStrokes(written.strokes, l);
    if (key === null || strokes.length === 0) continue;
    const scale = scaleOf(strokes, written.scales);
    items.push({ key, sample: { strokes, baseline: written.guides.baseline, xHeight: written.guides.xHeight, source: "pen", ...(scale !== undefined ? { scale } : {}) } });
  }
  const learned = addSamples(state, items, walk.patches);
  // The trainer learns the slant again from the letters; the person's own change stays on top of it.
  const slantOffset = handOffsets(walk).get("slant") ?? 0;
  const next = items.length > 0 && slantOffset !== 0 ? { ...learned, hand: { ...learned.hand, settings: { ...learned.hand.settings, slant: within("slant", learned.hand.settings.slant + slantOffset) } } } : learned;
  const asked = new Map<string, number>();
  for (const id of [...walk.done, ...walk.again.map((p) => p.id)]) {
    const m = /^again:(text|math):(.+):\d+$/u.exec(id);
    if (m) asked.set(m[1] + ":" + m[2], (asked.get(m[1] + ":" + m[2]) ?? 0) + 1);
  }
  const again = walk.again.filter((p) => p.id !== prompt.id);
  for (const u of seg.unsure) {
    for (const c of u.chars) {
      const k = prompt.role + ":" + c;
      if ((asked.get(k) ?? 0) >= MAX_AGAIN_PER_LETTER || keyFor(c, prompt.role) === null) continue;
      if (again.some((p) => p.text.startsWith(c + " ") && p.role === prompt.role)) continue;
      const n = (asked.get(k) ?? 0) + 1;
      again.push(againPrompt(c, prompt.role, u.words, prompt.small === true, n));
      asked.set(k, n);
    }
  }
  const spacing = prompt.role === "math" || prompt.part === "again" ? walk.spacing : [...walk.spacing, seg.spacing].slice(-MAX_SPACING);
  const w: WalkRecord = { ...walk, done: [...walk.done, prompt.id], again, spacing };
  return { state: withSpacing(next, w), walk: w, letters: items.length, unsure: seg.unsure };
}

/** The mean zoom a letter's strokes were written at, to three places; undefined when none is known. */
function scaleOf(strokes: readonly Stroke[], scales: ReadonlyMap<string, number> | undefined): number | undefined {
  const known = strokes.flatMap((s) => {
    const k = scales?.get(s.meta.id);
    return k !== undefined && Number.isFinite(k) && k > 0 ? [k] : [];
  });
  return known.length === 0 ? undefined : Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 1000) / 1000;
}

/** One ruled line of a written prompt: its part of the prompt, its strokes and its guides. */
export interface WrittenLine {
  readonly text: string;
  readonly strokes: readonly Stroke[];
  readonly guides: SegmentGuides;
}

/**
 * A prompt written over several ruled lines into the hand: each line is cut into letters on its own
 * guides (segmentWriting reads one line), its spacing kept as a line of its own; a line left empty
 * teaches nothing. The prompt is done once, whatever the lines.
 */
export function writeLines(state: TrainerState, walk: WalkRecord, prompt: Prompt, lines: readonly WrittenLine[], scales?: ReadonlyMap<string, number>): WriteResult {
  let s = state;
  let w = walk;
  let letters = 0;
  const unsure: Unsure[] = [];
  for (const line of lines) {
    if (line.strokes.length === 0 || line.text.trim() === "") continue;
    const r = writePrompt(s, w, { ...prompt, text: line.text }, { strokes: line.strokes, guides: line.guides, ...(scales ? { scales } : {}) });
    s = r.state;
    w = r.walk;
    letters += r.letters;
    unsure.push(...r.unsure);
  }
  w = { ...w, done: [...new Set([...w.done, prompt.id])], again: w.again.filter((p) => p.id !== prompt.id) };
  return { state: s, walk: w, letters, unsure };
}

/** The hand's spacing fitted from the lines written so far; a value with too few measures stays. */
export function withSpacing(state: TrainerState, walk: WalkRecord): TrainerState {
  const fit = fitSpacing(walk.spacing);
  const s = state.hand.settings;
  const off = handOffsets(walk);
  const at = (id: string, v: number): number => within(id, v + (off.get(id) ?? 0));
  const settings = {
    ...s,
    ...(fit.letterGap !== undefined ? { letterGap: at("letterGap", fit.letterGap) } : {}),
    ...(fit.wordGap !== undefined ? { wordGap: at("wordGap", fit.wordGap) } : {}),
    ...(fit.baselineWander !== undefined ? { baselineWander: at("baselineWander", fit.baselineWander) } : {}),
    ...(fit.sizeJitter !== undefined ? { jitter: { ...s.jitter, size: at("jitter.size", fit.sizeJitter) } } : {}),
  };
  return JSON.stringify(settings) === JSON.stringify(s) ? state : { ...state, hand: { ...state.hand, settings } };
}

/** Keys the person trained: accepted from their own writing. */
export function ownKeys(state: TrainerState): string[] {
  return Object.entries(state.entries).filter(([, e]) => e.status === "accepted").map(([k]) => k);
}

/** The hand as it is used and saved: the trained glyphs, with small letters set for the script. */
export function publishedHand(state: TrainerState, walk: WalkRecord): Hand {
  return withScript(state.hand, { allCaps: walk.setup.allCaps, own: ownKeys(state) });
}

/** Clears one letter's writing so it can be written again alone. */
export function clearLetter(state: TrainerState, key: string): TrainerState {
  let s = walkTrainer(state, [key]);
  const back = s.queue[s.index]!;
  s = step(s, { type: "goto", key });
  s = step(s, { type: "redo" });
  return step(s, { type: "goto", key: back });
}

/** The character a key writes and its role: "math:integral" is ∫ in maths. */
export function charOfKey(key: string): { readonly char: string; readonly role: Role } {
  const role: Role = key.startsWith("math:") ? "math" : "text";
  const k = role === "math" ? key.slice(5) : key;
  // The sum sign, not the Greek capital that also names it.
  const alias = k === "sum" ? "∑" : Object.entries(SYMBOL_ALIASES).find(([a, t]) => t === k && Array.from(a).length === 1)?.[0];
  return { char: Array.from(k).length === 1 ? k : (alias ?? k), role };
}

/**
 * The person chose to write these letters again: their writing and their changes are cleared, and
 * each is asked alone, three times, before the rest of the walk.
 */
export function retrainLetters(state: TrainerState, walk: WalkRecord, keys: readonly string[]): { state: TrainerState; walk: WalkRecord } {
  let s = state;
  const patches = { ...walk.patches };
  const asked: Prompt[] = [];
  for (const key of keys) {
    s = clearLetter(s, key);
    delete patches[key];
    const { char, role } = charOfKey(key);
    const small = walk.setup.allCaps && role === "text" && /^[a-z]$/.test(char);
    asked.push({ id: "again:" + role + ":" + char + ":retrain", part: "again", text: [char, char, char].join(" "), role, ...(small ? { small: true as const } : {}), now: true });
  }
  const clean = asked;
  return { state: s, walk: { ...walk, patches, again: [...clean, ...walk.again.filter((p) => !clean.some((c) => c.id === p.id))], done: walk.done.filter((id) => !clean.some((c) => c.id === id)) } };
}

/** The whole hand cleared: every trained shape, the walk's progress and the person's changes; which hand, all caps, the pen, the turn and the zoom stay. */
export function startOver(state: TrainerState, walk: WalkRecord): { state: TrainerState; walk: WalkRecord } {
  let s = state;
  for (const key of ownKeys(state)) s = clearLetter(s, key);
  for (const key of Object.keys(s.entries)) s = clearLetter(s, key);
  const fresh = newWalk(walk.setup);
  return { state: { ...s, hand: { ...s.hand, settings: state.baseSlant !== undefined ? { ...s.hand.settings, slant: state.baseSlant } : s.hand.settings } }, walk: { ...fresh, pen: walk.pen, turn: walk.turn, zoom: walk.zoom } };
}
