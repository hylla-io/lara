/** Text to strokes: lay glyphs on a baseline, join, jitter, slant, time and press. */
import { SYMBOL_ALIASES } from "./builtin.ts";
import { type Glyph, type Hand, HandError, type HandSettings, type JitterAmounts, type ToolProfile } from "./form.ts";
import { jitterRun, noiseFields, smoothAt } from "./jitter.ts";
import { createRandom, hashSeed, type Sample, type Stroke, type WidthProfile } from "./linje.ts";
import { arcLengths, densify, joinCurve, type PenPoint } from "./shape.ts";
import { findTool, resolveTool } from "./tool.ts";

/** The longest text one call writes; it bounds the work a hostile input can cause. */
export const MAX_TEXT = 20_000;

export interface SettingsOverride extends Partial<Omit<HandSettings, "jitter">> {
  readonly jitter?: Partial<JitterAmounts>;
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
  return { ...base, ...over, jitter: { ...base.jitter, ...over.jitter } };
}

/** One thing to lay down: a glyph, or a gap. */
export type Item =
  | { readonly kind: "glyph"; readonly char: string; readonly key: string; readonly glyph: Glyph }
  | { readonly kind: "space" | "newline" | "missing"; readonly char: string };

export interface ComposeOptions {
  readonly items: readonly Item[];
  readonly hand: Hand;
  readonly settings: HandSettings;
  readonly seed: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly tool?: string | ToolProfile;
  readonly idPrefix: string;
}

interface Run {
  points: PenPoint[];
  line: number;
}

const JOIN_TOLERANCE = 0.06;

function near(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= JOIN_TOLERANCE;
}

/** The layout and drawing core shared by `write` and the math glyph source. */
export function compose(options: ComposeOptions): Written {
  const { items, hand, settings, size, idPrefix } = options;
  const seed = options.seed >>> 0;
  const fields = noiseFields(seed);
  const js = settings.jitterScale;
  const jit = settings.jitter;
  const resolved = resolveTool({ profile: findTool({ hand, ...(options.tool ? { tool: options.tool } : {}) }), size });
  const runs: Run[] = [];
  const placed: { item: Item; index: number; penX: number; advance: number; line: number; joined: boolean }[] = [];
  let penX = 0;
  let line = 0;
  let prev: { glyph: Glyph; penX: number; scale: number } | undefined;
  items.forEach((item, index) => {
    if (item.kind !== "glyph") {
      const gap = item.kind === "newline" ? 0 : settings.wordGap + js * jit.gaps * smoothAt(fields.gaps, index * 0.53);
      placed.push({ item, index, penX, advance: gap, line, joined: false });
      if (item.kind === "newline") {
        line += 1;
        penX = 0;
      } else penX += gap;
      prev = undefined;
      return;
    }
    const { glyph } = item;
    const scale = 1 + js * jit.width * smoothAt(fields.width, index * 0.37);
    const own = glyph.paths.map((path) =>
      densify(path, index).map((q) => ({ ...q, x: penX + q.x * scale })),
    );
    let joined = false;
    const last = runs[runs.length - 1];
    const first = own[0];
    if (settings.joined && prev?.glyph.exit && glyph.entry && last && first && first.length > 0) {
      const exit = { x: prev.penX + prev.glyph.exit.x * prev.scale, y: prev.glyph.exit.y };
      const entry = { x: penX + glyph.entry.x * scale, y: glyph.entry.y };
      if (near(last.points[last.points.length - 1]!, exit) && near(first[0]!, entry)) {
        last.points = [...last.points, ...joinCurve(last.points, first), ...first];
        own.shift();
        joined = true;
      }
    }
    for (const points of own) runs.push({ points, line });
    const advance = glyph.advance * scale;
    placed.push({ item, index, penX, advance, line, joined });
    prev = { glyph, penX, scale };
    penX += advance + settings.letterGap + js * jit.gaps * smoothAt(fields.gaps, index * 0.53);
  });

  const tanSlant = Math.tan((settings.slant * Math.PI) / 180);
  const toOut = (q: PenPoint, ln: number): { x: number; y: number } => {
    const wander = js * settings.baselineWander * smoothAt(fields.wander, q.x * 0.35 + ln * 7.1);
    const ex = q.x - q.y * tanSlant;
    const ey = ln * settings.lineHeight + q.y + wander;
    return { x: options.x + ex * size, y: options.y + ey * size };
  };
  const glyphOf = new Map(items.map((it, i) => [i, it.kind === "glyph" ? it.glyph : undefined]));
  const speed = (settings.speed * size) / 1000;
  const strokes: Stroke[] = [];
  const timeline: { start: number; end: number }[] = [];
  const ink = new Map<number, { minX: number; minY: number; maxX: number; maxY: number }>();
  let clock = 0;
  let along = 0;
  runs.forEach((run, k) => {
    const g0 = glyphOf.get(run.points[0]!.g);
    const g1 = glyphOf.get(run.points[run.points.length - 1]!.g);
    const amounts = {
      starts: js * (g0?.jitter?.starts ?? jit.starts),
      ends: js * (g1?.jitter?.ends ?? jit.ends),
      curvature: js * (g0?.jitter?.curvature ?? jit.curvature),
    };
    const moved = jitterRun({ run: run.points, amounts, fields, index: k, along });
    const lengths = arcLengths(moved);
    const total = lengths[lengths.length - 1] ?? 0;
    along += total;
    const samples: Sample[] = [];
    let t = 0;
    moved.forEach((q, i) => {
      const out = toOut(q, run.line);
      const d = lengths[i]!;
      if (i > 0) {
        const seg = (d - lengths[i - 1]!) * size;
        const envelope = 0.35 + 0.65 * Math.sin((Math.PI * d) / Math.max(total, 1e-9));
        t += seg / (speed * envelope);
      }
      const taper = Math.min(1, d / 0.04, (total - d) / 0.04);
      const wobble = 1 + js * jit.pressure * smoothAt(fields.pressure, (along - total + d) * 1.7);
      const pressure = Math.min(1, Math.max(0, q.p * resolved.pressureGain * wobble * (0.7 + 0.3 * Math.max(0, taper))));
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
      x: options.x + p.penX * size,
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
  return { strokes, timeline, duration, boxes, missing, widthProfile: resolved.profile };
}

/** Writes text in a hand. Deterministic for the seed; spaces, tabs and line breaks lay out as gaps. */
export function write(text: string, hand: Hand, options: WriteOptions): Written {
  if (!Number.isInteger(options.seed) || options.seed < 0 || options.seed > 0xffffffff) {
    throw new HandError({ path: "seed", problem: "must be an unsigned 32-bit integer" });
  }
  const chars = Array.from(text);
  if (chars.length > MAX_TEXT) throw new HandError({ path: "text", problem: `longer than ${MAX_TEXT} characters` });
  const settings = mergeSettings(hand.settings, options.settings);
  const items: Item[] = chars.map((char, i) => {
    if (char === "\n") return { kind: "newline", char };
    if (char === " " || char === "\t") return { kind: "space", char };
    const found = glyphsFor(hand, char);
    if (!found) return { kind: "missing", char };
    const pick = createRandom(hashSeed(options.seed, "variant", i)).int(found.variants.length);
    return { kind: "glyph", char, key: found.key, glyph: found.variants[pick]! };
  });
  return compose({
    items,
    hand,
    settings,
    seed: options.seed,
    x: options.x ?? 0,
    y: options.y ?? 0,
    size: options.size ?? settings.size,
    ...(options.tool !== undefined ? { tool: options.tool } : {}),
    idPrefix: options.idPrefix ?? "h",
  });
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
