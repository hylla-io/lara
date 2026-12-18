/** What the trainer view shows, worked out as plain data so it is tested without a browser. */
import { normaliseSample } from "../fit.ts";
import type { Glyph, HandMetrics } from "../form.ts";
import { charFor } from "./queue.ts";
import { currentKey, entryOf, type TrainerSample, type TrainerState } from "./state.ts";

export const DEFAULT_SEED_TEXT = "The quick brown fox jumps over the lazy dog.";
export const DEFAULT_FORMULA = "∫ f(x) dx = π/2 ± √(α+β)";

/** The guide lines in a box `height` tall: one em is 0.6 of the box, the baseline at 0.72. */
export function guideLines(metrics: HandMetrics, height: number): {
  em: number;
  baseline: number;
  xLine: number;
  capLine: number;
  descender: number;
} {
  const em = height * 0.6;
  const baseline = height * 0.72;
  return {
    em,
    baseline,
    xLine: baseline - metrics.xHeight * em,
    capLine: baseline - metrics.capHeight * em,
    descender: baseline + metrics.descent * em,
  };
}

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
