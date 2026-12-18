/** Text to strokes: lay glyphs on a baseline, join, jitter, slant, time and press. */
import { SYMBOL_ALIASES } from "./aliases.ts";
import { contextShift, pullStart } from "./context.ts";
import { type DriftFields, driftAt, driftFields, mixDrift } from "./drift.ts";
import {
  type Glyph,
  type GlyphPath,
  type Hand,
  HandError,
  type HandSettings,
  type JitterAmounts,
  NATURAL_FEATURES,
  type NaturalFeature,
  type Naturalness,
  type ToolProfile,
} from "./form.ts";
import { jitterRun, type NoiseFields, noiseFields, smoothAt } from "./jitter.ts";
import { applyModes } from "./shape-space.ts";
import { relativeSpeeds, speedPressure, strokeTimes } from "./speed.ts";
import { variationOf } from "./variation.ts";
import { createRandom, hashSeed, type Sample, type Stroke, type WidthProfile } from "./linje.ts";
import { arcLengths, densify, joinCurve, type PenPoint } from "./shape.ts";
import { findTool, resolveTool } from "./tool.ts";

/** The longest text one call writes; it bounds the work a hostile input can cause. */
export const MAX_TEXT = 20_000;

export interface SettingsOverride extends Partial<Omit<HandSettings, "jitter" | "natural">> {
  readonly jitter?: Partial<JitterAmounts>;
  readonly natural?: { readonly [K in keyof Naturalness]?: Partial<NaturalFeature> };
}

export interface WriteOptions {
  /** Unsigned 32-bit. The same seed writes the same strokes; another seed, another instance. */
  readonly seed: number;
  readonly x?: number;
  /** The first baseline. */
  readonly y?: number;
  /** Output units per em; defaults to the hand's size. */
  readonly size?: number;
  /** A tool name or a whole profile; defaults to the hand's tool. */
  readonly tool?: string | ToolProfile;
  /** Settings that win over the hand's, for live tuning. */
  readonly settings?: SettingsOverride;
  /** Prefix for stroke ids. Default "h". */
  readonly idPrefix?: string;
  /**
   * How tidy, 0..1. 1 (the default) writes the ideal with only the hand's chosen jitter; toward 0
   * the measured spread of the person's samples comes back in: steps along the shape modes,
   * baseline drift and uneven gaps, so a section can look as loose as the person really writes.
   */
  readonly clean?: number;
}

export interface CharBox {
  /** Position of the character in the text, by code point. */
  readonly index: number;
  readonly char: string;
  /** The glyph key used, or undefined for a space, a line break or a character the hand lacks. */
  readonly key: string | undefined;
  /** The advance box: from the pen position over the advance, from ascent down to descent. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly baseline: number;
  /** The box around the ink drawn for this character, if any. */
  readonly ink: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number } | undefined;
  /** This character's first stroke continues the one before it. */
  readonly joined: boolean;
}

export interface Written {
  readonly strokes: readonly Stroke[];
  /** When each stroke starts and ends, in ms from the first; sample times are from each stroke's start. */
  readonly timeline: readonly { readonly start: number; readonly end: number }[];
  readonly duration: number;
  readonly boxes: readonly CharBox[];
  /** Characters the hand has no glyph for; each was left as a gap. */
  readonly missing: readonly string[];
  /** Width model for drawing these strokes, for linje's strokePath. */
  readonly widthProfile: WidthProfile;
}

/** The variants for a character or symbol name, through the aliases. */
export function glyphsFor(hand: Hand, key: string): { key: string; variants: readonly Glyph[] } | undefined {
  const direct = hand.glyphs[key];
  if (direct) return { key, variants: direct };
  const alias = SYMBOL_ALIASES[key];
  const via = alias === undefined ? undefined : hand.glyphs[alias];
  return alias !== undefined && via ? { key: alias, variants: via } : undefined;
}

export function mergeSettings(base: HandSettings, over: SettingsOverride | undefined): HandSettings {
  if (!over) return base;
  const natural = { ...base.natural };
  for (const k of NATURAL_FEATURES) {
    const o = over.natural?.[k];
    if (o) natural[k] = { ...base.natural[k], ...o };
  }
  return { ...base, ...over, jitter: { ...base.jitter, ...over.jitter }, natural };
}

/** One thing to lay down: a glyph, or a gap. */
export type Item =
  | { readonly kind: "glyph"; readonly char: string; readonly key: string; readonly glyph: Glyph }
  | { readonly kind: "space" | "newline" | "missing"; readonly char: string };

export interface ComposeOptions {
  readonly items: readonly Item[];
  /** Where these items start in the whole text, so a part composes as it would inside the whole. */
  readonly from?: ComposeState;
  /** Em added to each line's x, by line number from the first line of the text; for alignment. */
  readonly lineOffsets?: readonly number[];
  /** 0..1, as WriteOptions.clean. */
  readonly clean?: number;
  readonly hand: Hand;
  readonly settings: HandSettings;
  readonly seed: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly tool?: string | ToolProfile;
  readonly idPrefix: string;
}

/** The running state between items, so composing part of a text continues as the whole would. */
export interface ComposeState {
  /** Index in the whole text of the first item. */
  readonly index: number;
  readonly line: number;
  readonly word: number;
  /** Strokes already written. */
  readonly runs: number;
  /** Em of stroke already written. */
  readonly along: number;
}

export const START: ComposeState = { index: 0, line: 0, word: 0, runs: 0, along: 0 };

/** compose's result, with which item drew each sample (-1 for a joining line) and the state after. */
export interface Composed extends Written {
  readonly owners: readonly (readonly number[])[];
  readonly end: ComposeState;
}

/**
 * How far toward his real spread clean 0 goes, per kind. Shape: steps along the modes, in
 * standard deviations, about where his own samples sat. Loose: a glyph with no measured spread
 * gets its point jitter multiplied up by this much. The rest are em.
 */
const MESS = { shape: 1.5, loose: 2, gaps: 0.06, wander: 0.03, baseline: 0.02 } as const;

interface Run {
  points: PenPoint[];
  line: number;
}

type Xy = { readonly x: number; readonly y: number };

const JOIN_TOLERANCE = 0.06;

function near(a: Xy, b: Xy): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= JOIN_TOLERANCE;
}

const on = (f: NaturalFeature): number => (f.on ? f.amount : 0);

/** What one placed letter varies by, worked out once and read again when its strokes are drawn. */
interface Letter {
  /** From the glyph's em to the line's em. */
  readonly place: (q: Xy) => Xy;
  readonly scale: number;
  /** Share of point jitter kept: less where the letter varies along its own shape modes. */
  readonly pointShare: number;
  readonly glyph: Glyph;
}

/**
 * Where a glyph lands and how it is bent for this one writing: width, size, extra slant and
 * height on the baseline, each the hand's amount times the letter's multiplier times noise
 * (moved toward the line's drift when drift is on), and steps along its shape modes.
 */
function letterOf(options: {
  glyph: Glyph;
  index: number;
  penX: number;
  line: number;
  word: number;
  settings: HandSettings;
  fields: NoiseFields;
  drift: DriftFields;
  mess: number;
}): { letter: Letter; paths: readonly GlyphPath[] } {
  const { glyph, index, penX, line, word, settings, fields, mess } = options;
  const js = settings.jitterScale;
  const jit = settings.jitter;
  const nat = settings.natural;
  const own = { size: smoothAt(fields.size, index * 0.41), slant: smoothAt(fields.slant, index * 0.29), baseline: smoothAt(fields.baseline, index * 0.33) };
  const driftAmount = on(nat.drift) + mess * (1 - on(nat.drift));
  const d = driftAmount > 0 ? driftAt(options.drift, { x: penX, line, word }) : undefined;
  const mix = (k: "size" | "slant" | "baseline"): number => (d ? mixDrift(own[k], d[k], driftAmount) : own[k]);
  const scale = 1 + js * jit.width * variationOf(glyph, "width") * smoothAt(fields.width, index * 0.37);
  const grow = 1 + js * jit.size * variationOf(glyph, "size") * mix("size");
  const lean = Math.tan((js * jit.slant * variationOf(glyph, "slant") * mix("slant") * Math.PI) / 180);
  const lift = (js * jit.baseline * variationOf(glyph, "baseline") + mess * MESS.baseline) * mix("baseline");
  const place = (q: Xy): Xy => ({ x: penX + grow * (q.x * scale - q.y * lean), y: grow * q.y + lift });
  const shapeAmount = on(nat.shape);
  const modes = glyph.modes ?? [];
  const shapeK = js * shapeAmount + mess * MESS.shape;
  if (shapeK === 0 || modes.length === 0) return { letter: { place, scale: scale * grow, pointShare: 1, glyph }, paths: glyph.paths };
  const point = (variationOf(glyph, "starts") + variationOf(glyph, "ends") + variationOf(glyph, "curvature")) / 3;
  const k = shapeK * point;
  // Perlin noise stays within about half its range; doubling it gives steps of about one standard deviation.
  const coefficients = modes.map((_, m) => k * 2 * fields.shape.noise2(index * 0.43 + 0.5, m * 5 + 0.5));
  return {
    letter: { place, scale: scale * grow, pointShare: 1 - shapeAmount, glyph },
    paths: applyModes(glyph.paths, modes, coefficients),
  };
}

/**
 * Extra point jitter at full mess, per kind: none where shape modes carry the spread, the mean
 * spread fit measured where there is one, else the hand's own jitter multiplied up.
 */
function looseness(glyph: Glyph | undefined, jit: JitterAmounts, kind: "starts" | "ends" | "curvature"): number {
  if (!glyph || (glyph.modes?.length ?? 0) > 0) return 0;
  let sum = 0;
  let n = 0;
  for (const path of glyph.paths) for (const q of path) if (q.s !== undefined) {
    sum += q.s;
    n += 1;
  }
  return n > 0 ? sum / n : MESS.loose * jit[kind];
}

/** The clean option as a mess amount 0..1; throws HandError outside 0..1. */
export function messOf(clean: number | undefined): number {
  if (clean === undefined) return 0;
  if (!(typeof clean === "number" && clean >= 0 && clean <= 1)) throw new HandError({ path: "clean", problem: "must be a number from 0 to 1" });
  return 1 - clean;
}

/** The layout and drawing core shared by `write`, the box and path layouts and the math glyph source. */
export function compose(options: ComposeOptions): Composed {
  const { items, hand, settings, size, idPrefix } = options;
  const seed = options.seed >>> 0;
  const mess = messOf(options.clean);
  const from = options.from ?? START;
  const offsets = options.lineOffsets ?? [];
  const fields = noiseFields(seed);
  const drift = driftFields(seed);
  const js = settings.jitterScale;
  const jit = settings.jitter;
  const nat = settings.natural;
  const gapNoise = js * jit.gaps + mess * MESS.gaps;
  const resolved = resolveTool({ profile: findTool({ hand, ...(options.tool ? { tool: options.tool } : {}) }), size });
  const runs: Run[] = [];
  const placed: { item: Item; index: number; penX: number; advance: number; line: number; joined: boolean }[] = [];
  const letters = new Map<number, Letter>();
  let penX = 0;
  let line = from.line;
  let word = from.word;
  let prev: { glyph: Glyph; letter: Letter; exit: Xy } | undefined;
  items.forEach((item, at) => {
    const index = from.index + at;
    if (item.kind !== "glyph") {
      const gap = item.kind === "newline" ? 0 : settings.wordGap + gapNoise * smoothAt(fields.gaps, index * 0.53);
      placed.push({ item, index, penX, advance: gap, line, joined: false });
      if (item.kind === "newline") {
        line += 1;
        penX = 0;
      } else penX += gap;
      if (prev) word += 1;
      prev = undefined;
      return;
    }
    const { glyph } = item;
    let { letter, paths } = letterOf({ glyph, index, penX, line, word, settings, fields, drift, mess });
    let own = paths.map((path) => densify(path, index).map((q) => ({ ...q, ...letter.place(q) })));
    let joined = false;
    const last = runs[runs.length - 1];
    const first = own[0];
    if (settings.joined && prev?.glyph.exit && glyph.entry && last && first && first.length > 0) {
      const exit = prev.letter.place(prev.glyph.exit);
      const entry = letter.place(glyph.entry);
      if (near(last.points[last.points.length - 1]!, exit) && near(first[0]!, entry)) {
        last.points = [...last.points, ...joinCurve(last.points, first), ...first];
        own.shift();
        joined = true;
      }
    }
    const context = on(nat.context);
    if (!joined && context > 0 && prev && own[0] && own[0].length > 0) {
      const shift = contextShift({ exit: prev.exit, entry: own[0][0]!, amount: context });
      if (shift.gap !== 0) {
        penX += shift.gap;
        ({ letter, paths } = letterOf({ glyph, index, penX, line, word, settings, fields, drift, mess }));
        own = paths.map((path) => densify(path, index).map((q) => ({ ...q, ...letter.place(q) })));
      }
      own[0] = pullStart(own[0]!, shift.pull);
    }
    for (const points of own) runs.push({ points, line });
    letters.set(index, letter);
    const advance = glyph.advance * letter.scale;
    placed.push({ item, index, penX, advance, line, joined });
    const lastRun = runs[runs.length - 1]?.points;
    const exit = lastRun?.[lastRun.length - 1] ?? letter.place({ x: glyph.advance, y: 0 });
    prev = { glyph, letter, exit: { x: exit.x, y: exit.y } };
    penX += advance + settings.letterGap + gapNoise * smoothAt(fields.gaps, index * 0.53);
  });

  const tanSlant = Math.tan((settings.slant * Math.PI) / 180);
  const toOut = (q: PenPoint, ln: number): Xy => {
    const wander = (js * settings.baselineWander + mess * MESS.wander) * smoothAt(fields.wander, q.x * 0.35 + ln * 7.1);
    const ex = q.x - q.y * tanSlant + (offsets[ln] ?? 0);
    const ey = ln * settings.lineHeight + q.y + wander;
    return { x: options.x + ex * size, y: options.y + ey * size };
  };
  const speedOut = (settings.speed * size) / 1000;
  const speedAmount = on(nat.speed);
  const strokes: Stroke[] = [];
  const timeline: { start: number; end: number }[] = [];
  const ink = new Map<number, { minX: number; minY: number; maxX: number; maxY: number }>();
  const owners: number[][] = [];
  let clock = 0;
  let along = from.along;
  runs.forEach((run, local) => {
    const k = from.runs + local;
    const l0 = letters.get(run.points[0]!.g);
    const l1 = letters.get(run.points[run.points.length - 1]!.g);
    const amounts = {
      starts: js * jit.starts * variationOf(l0?.glyph, "starts") * (l0?.pointShare ?? 1) + mess * looseness(l0?.glyph, jit, "starts"),
      ends: js * jit.ends * variationOf(l1?.glyph, "ends") * (l1?.pointShare ?? 1) + mess * looseness(l1?.glyph, jit, "ends"),
      curvature: js * jit.curvature * variationOf(l0?.glyph, "curvature") * (l0?.pointShare ?? 1) + mess * looseness(l0?.glyph, jit, "curvature"),
    };
    const moved = jitterRun({ run: run.points, amounts, fields, index: k, along });
    const lengths = arcLengths(moved);
    const total = lengths[lengths.length - 1] ?? 0;
    along += total;
    const outPoints = moved.map((q) => toOut(q, run.line));
    const outLengths = arcLengths(outPoints.map((q) => ({ ...q, p: 0, g: 0 })));
    const outTotal = outLengths[outLengths.length - 1] ?? 0;
    // Each stroke's speed profile is a little more or less lopsided, as a hand's strokes are.
    const sigma = 0.3 + 0.08 * smoothAt(fields.speed, k * 0.61);
    const shares = speedAmount > 0 ? strokeTimes({ lengths: outLengths, sigma, amount: speedAmount }) : undefined;
    const speeds = shares ? relativeSpeeds(outLengths, shares) : undefined;
    const samples: Sample[] = [];
    let t = 0;
    moved.forEach((q, i) => {
      const out = outPoints[i]!;
      const d = lengths[i]!;
      if (shares) t = (shares[i]! * outTotal) / speedOut;
      else if (i > 0) {
        const seg = outLengths[i]! - outLengths[i - 1]!;
        const envelope = 0.35 + 0.65 * Math.sin((Math.PI * d) / Math.max(total, 1e-9));
        t += seg / (speedOut * envelope);
      }
      const taper = Math.min(1, d / 0.04, (total - d) / 0.04);
      const wobble = 1 + js * jit.pressure * smoothAt(fields.pressure, (along - total + d) * 1.7);
      const follow = speeds ? speedPressure(speeds[i]!, speedAmount) : 1;
      const pressure = Math.min(1, Math.max(0, q.p * resolved.pressureGain * wobble * follow * (0.7 + 0.3 * Math.max(0, taper))));
      samples.push({ x: out.x, y: out.y, t, pressure, altitude: resolved.altitude, azimuth: resolved.azimuth });
      if (q.g >= 0) {
        const b = ink.get(q.g);
        ink.set(q.g, b
          ? { minX: Math.min(b.minX, out.x), minY: Math.min(b.minY, out.y), maxX: Math.max(b.maxX, out.x), maxY: Math.max(b.maxY, out.y) }
          : { minX: out.x, minY: out.y, maxX: out.x, maxY: out.y });
      }
    });
    strokes.push({
      meta: {
        id: `${idPrefix}${k}`,
        tool: resolved.tool,
        color: resolved.color,
        baseWidth: resolved.baseWidth,
        seed: hashSeed(seed, "stroke", k),
        device: "pencil",
      },
      samples,
    });
    owners.push(moved.map((q) => q.g));
    timeline.push({ start: clock, end: clock + t });
    clock += t + settings.liftMs;
  });

  const { ascent, descent } = hand.metrics;
  const boxes: CharBox[] = placed.map((p) => {
    const baseline = options.y + p.line * settings.lineHeight * size;
    return {
      index: p.index,
      char: p.item.char,
      key: p.item.kind === "glyph" ? p.item.key : undefined,
      x: options.x + (p.penX + (offsets[p.line] ?? 0)) * size,
      y: baseline - ascent * size,
      width: p.advance * size,
      height: (ascent + descent) * size,
      baseline,
      ink: ink.get(p.index),
      joined: p.joined,
    };
  });
  const missing = items.filter((it) => it.kind === "missing").map((it) => it.char);
  const duration = timeline.length === 0 ? 0 : timeline[timeline.length - 1]!.end;
  const end: ComposeState = { index: from.index + items.length, line, word, runs: from.runs + runs.length, along };
  return { strokes, timeline, duration, boxes, missing, widthProfile: resolved.profile, owners, end };
}

/** The items for a text: a glyph variant per character, picked by the seed, or a gap. */
export function itemsFor(chars: readonly string[], hand: Hand, seed: number): Item[] {
  return chars.map((char, i) => {
    if (char === "\n") return { kind: "newline", char };
    if (char === " " || char === "\t") return { kind: "space", char };
    const found = glyphsFor(hand, char);
    if (!found) return { kind: "missing", char };
    const pick = createRandom(hashSeed(seed, "variant", i)).int(found.variants.length);
    return { kind: "glyph", char, key: found.key, glyph: found.variants[pick]! };
  });
}

/** Throws HandError unless the seed is an unsigned 32-bit integer. */
export function checkSeed(seed: number): void {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new HandError({ path: "seed", problem: "must be an unsigned 32-bit integer" });
  }
}

/** The text as code points; throws HandError past MAX_TEXT. */
export function charsOf(text: string): string[] {
  const chars = Array.from(text);
  if (chars.length > MAX_TEXT) throw new HandError({ path: "text", problem: `longer than ${MAX_TEXT} characters` });
  return chars;
}

/** Writes text in a hand. Deterministic for the seed; spaces, tabs and line breaks lay out as gaps. */
export function write(text: string, hand: Hand, options: WriteOptions): Written {
  checkSeed(options.seed);
  const chars = charsOf(text);
  const settings = mergeSettings(hand.settings, options.settings);
  const { owners: _owners, end: _end, ...written } = compose({
    items: itemsFor(chars, hand, options.seed),
    hand,
    settings,
    seed: options.seed,
    x: options.x ?? 0,
    y: options.y ?? 0,
    size: options.size ?? settings.size,
    ...(options.tool !== undefined ? { tool: options.tool } : {}),
    ...(options.clean !== undefined ? { clean: options.clean } : {}),
    idPrefix: options.idPrefix ?? "h",
  });
  return written;
}

/** The strokes as they stand at `ms` into the replay: whole, cut part-way, or not yet begun. */
export function strokesAt(written: Written, ms: number): Stroke[] {
  const out: Stroke[] = [];
  written.strokes.forEach((stroke, i) => {
    const span = written.timeline[i];
    if (!span || ms < span.start) return;
    const local = ms - span.start;
    // The tolerance absorbs rounding between a stroke's own times and the timeline's sums.
    const samples = stroke.samples.filter((s) => s.t <= local + 1e-6);
    if (samples.length > 0) out.push({ meta: stroke.meta, samples });
  });
  return out;
}
