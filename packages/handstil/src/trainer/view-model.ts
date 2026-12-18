/** What the trainer view shows, worked out as plain data so it is tested without a browser. */
import { normaliseSample } from "../fit.ts";
import { type Glyph, type Hand, type HandMetrics, VARIATION_KINDS, type VariationKind } from "../form.ts";
import { hashSeed } from "../linje.ts";
import { glyphsFor, write, type Written } from "../write.ts";
import { guideLines } from "../guide.ts";
import { charFor } from "./queue.ts";
import { currentKey, entryOf, type TrainerSample, type TrainerState } from "./state.ts";

export const DEFAULT_SEED_TEXT = "The quick brown fox jumps over the lazy dog.";
export const DEFAULT_FORMULA = "∫ f(x) dx = π/2 ± √(α+β)";

export { guideLines };


/** A sample from strokes written in a box `height` tall. */
export function sampleFromBox(strokes: TrainerSample["strokes"], metrics: HandMetrics, height: number): TrainerSample {
  const g = guideLines(metrics, height);
  return { strokes, baseline: g.baseline, xHeight: g.baseline - g.xLine };
}

export interface TrainerView {
  readonly key: string;
  readonly char: string;
  readonly position: number;
  readonly total: number;
  readonly accepted: number;
  readonly samples: number;
  readonly need: number;
  readonly status: string;
  readonly canAccept: boolean;
  readonly canBlend: boolean;
  readonly canRedo: boolean;
  readonly canUndoAdjust: boolean;
  /** The question about a held slip, or null. */
  readonly pending: string | null;
  readonly progress: string;
}

export function viewOf(state: TrainerState): TrainerView {
  const key = currentKey(state);
  const e = entryOf(state, key);
  const accepted = state.queue.filter((k) => entryOf(state, k).status === "accepted").length;
  const need = Math.max(0, state.rules.fitAfter - e.samples.length);
  const char = charFor(key);
  const status =
    e.status === "accepted" ? "accepted" : e.status === "fitted" ? "ideal fitted" : need > 0 ? `${need} more sample${need === 1 ? "" : "s"} needed` : e.status;
  return {
    key,
    char,
    position: state.index + 1,
    total: state.queue.length,
    accepted,
    samples: e.samples.length,
    need,
    status,
    canAccept: e.status === "fitted" && e.fitted !== undefined,
    canBlend: e.fitted !== undefined,
    canRedo: e.samples.length > 0 || e.status !== "collecting",
    canUndoAdjust: state.undo !== undefined,
    pending: state.pending ? state.notice : null,
    progress: `Character ${state.index + 1} of ${state.queue.length}: ${char}, ${status}. ${accepted} accepted.`,
  };
}

const f2 = (v: number): string => String(Math.round(v * 100) / 100 + 0);
const f4 = (v: number): string => String(Math.round(v * 10000) / 10000 + 0);

function polyline(points: readonly { x: number; y: number }[], fmt: (v: number) => string): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  if (rest.length === 0) return `M${fmt(first!.x)} ${fmt(first!.y)}h0.001`;
  return `M${fmt(first!.x)} ${fmt(first!.y)}${rest.map((q) => `L${fmt(q.x)} ${fmt(q.y)}`).join("")}`;
}

/** A thumbnail of a sample as it was written: path data per stroke and a view box around them. */
export function sampleThumb(sample: TrainerSample): { viewBox: string; paths: string[] } {
  const pts = sample.strokes.flatMap((s) => s.samples);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 1);
  const minY = Math.min(...ys, sample.baseline - 2 * sample.xHeight);
  const maxY = Math.max(...ys, sample.baseline + sample.xHeight);
  const pad = 0.1 * Math.max(maxX - minX, maxY - minY);
  return {
    viewBox: `${f2(minX - pad)} ${f2(minY - pad)} ${f2(maxX - minX + 2 * pad)} ${f2(maxY - minY + 2 * pad)}`,
    paths: sample.strokes.map((s) => polyline(s.samples, f2)),
  };
}

/** Path data for a glyph in em. */
export function glyphPaths(glyph: Glyph): string[] {
  return glyph.paths.map((p) => polyline(p, f4));
}

/** The samples, normalised, under the fitted ideal, all in em. */
export function compareView(state: TrainerState): { viewBox: string; samples: string[]; ideal: string[] } {
  const e = entryOf(state);
  const m = state.hand.metrics;
  const samples = e.samples.flatMap((s) =>
    normaliseSample(s, { metrics: m, points: state.rules.points }).paths.map((p) => polyline(p, f4)),
  );
  const width = Math.max(1, e.fitted?.advance ?? 0.8);
  return {
    viewBox: `-0.1 ${f4(-m.ascent - 0.1)} ${f4(width + 0.2)} ${f4(m.ascent + m.descent + 0.2)}`,
    samples,
    ideal: e.fitted ? glyphPaths(e.fitted) : [],
  };
}

/** Words for each kind of a letter's variation, for the per-letter panel. */
export const VARIATION_LABELS: Readonly<Record<VariationKind, string>> = {
  starts: "Where strokes start",
  ends: "Where strokes end",
  curvature: "How curves bow",
  width: "Width",
  size: "Size",
  slant: "Lean",
  baseline: "Height on the baseline",
};

/**
 * A slider's value in words, shown beside it and given to assistive technology as its value
 * text, so both read the same: "6 degrees", "40%", "0.6 of 1", "1.5 times the hand".
 */
export function valueText(value: number, unit: string): string {
  const r = (v: number, places: number): string => String(Math.round(v * 10 ** places) / 10 ** places + 0);
  switch (unit) {
    case "share":
      return `${r(value * 100, 1)}%`;
    case "0 to 1":
      return `${r(value, 2)} of 1`;
    case "times":
      return `${r(value, 2)} times`;
    case "degrees":
      return `${r(value, 2)} degree${value === 1 ? "" : "s"}`;
    default:
      return `${r(value, 3)} ${unit}`;
  }
}

/**
 * The one name of the row of fresh writings: the row is a single picture, so a screen reader
 * hears one description instead of twelve pictures.
 */
export function variationRowLabel(char: string, count: number, all: number): string {
  return `${count} fresh writings of ${char}, varying at ${valueText(all, "times")} the hand's variation`;
}

/**
 * How much of the preview to draw at `elapsed` ms into its redraw: `limitMs` is undefined when the
 * whole writing shows, and `done` ends the animation. Under reduced motion it is done at once.
 */
export function previewFrame(elapsed: number, options: { total: number; pace: number; reduced: boolean }): { limitMs: number | undefined; done: boolean } {
  if (options.reduced || !(elapsed < options.total)) return { limitMs: undefined, done: true };
  return { limitMs: Math.max(0, elapsed) * options.pace, done: false };
}

/** How many fresh variations the per-letter panel draws. */
export const VARIATION_COUNT = 12;

export interface LetterVariationView {
  /** The glyph the panel shows: the fitted ideal while it waits for accept, else the hand's. */
  readonly glyph: Glyph | undefined;
  readonly all: number;
  readonly kinds: readonly { readonly kind: VariationKind; readonly label: string; readonly value: number }[];
}

/** The current letter's glyph and its variation multipliers, as the panel's sliders show them. */
export function letterVariation(state: TrainerState): LetterVariationView {
  const key = currentKey(state);
  const e = entryOf(state, key);
  const glyph = e.status !== "accepted" && e.fitted ? e.fitted : glyphsFor(state.hand, key)?.variants[0];
  return {
    glyph,
    all: glyph?.variation?.all ?? 1,
    kinds: VARIATION_KINDS.map((kind) => ({ kind, label: VARIATION_LABELS[kind], value: glyph?.variation?.[kind] ?? 1 })),
  };
}

/**
 * The current letter written `count` times, each from its own seed off the trainer's seed, so the
 * person sees how much it varies. A new seed draws a fresh row.
 */
export function variationRow(state: TrainerState, options: { count?: number; size?: number } = {}): { seed: number; written: Written }[] {
  const key = currentKey(state);
  const { glyph } = letterVariation(state);
  if (!glyph) return [];
  const hand: Hand = { ...state.hand, glyphs: { ...state.hand.glyphs, [key]: [glyph] } };
  const text = glyphsFor(hand, charFor(key))?.key === key ? charFor(key) : key;
  const size = options.size ?? 40;
  return Array.from({ length: options.count ?? VARIATION_COUNT }, (_, i) => {
    const seed = hashSeed(state.seed, "vary", i) >>> 0;
    return { seed, written: write(text, hand, { seed, x: size * 0.3, y: size * 1.05, size, idPrefix: `v${i}-` }) };
  });
}
