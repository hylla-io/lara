/**
 * Letters traced from a photo, made into trainer samples. The reader gives each writing's paths
 * and box in fractions of the image; here they become pen strokes in the image's pixels, with a
 * baseline and an x-height read from the photo's own letters, so the trainer fits them as it
 * fits writing from the box. Each writing waits for the person to accept or reject it.
 */
import { SYMBOL_ALIASES } from "handstil";
import type { TrainerSample } from "handstil/trainer";
import type { Stroke } from "linje";
import type { TracedLetter, TracedSample } from "./hand-api.ts";

/** Letters whose top sits on the x-height line, so their box height is the x-height. */
const X_HEIGHT = new Set(Array.from("acemnorsuvwxz"));
/** Letters that reach below the baseline, so their baseline is an x-height under their top. */
const DESCENDS = new Set(Array.from("gjpqy"));
const MAX_STROKES = 32;

export type Decision = "undecided" | "accepted" | "rejected";

export interface TraceItem {
  readonly id: string;
  readonly char: string;
  /** The trainer's key for the character, or undefined when the trainer does not ask for it. */
  readonly key: string | undefined;
  readonly traced: TracedSample;
  readonly decision: Decision;
}

/** The trainer's key for a character: itself, or the symbol name it stands for. */
export function keyForChar(char: string, queue: readonly string[]): string | undefined {
  if (queue.includes(char)) return char;
  const alias = SYMBOL_ALIASES[char];
  return alias !== undefined && queue.includes(alias) ? alias : undefined;
}

const median = (xs: readonly number[]): number | undefined => {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** The photo's x-height in pixels: the middle height of its small round letters, or of all its writings. */
export function photoXHeight(letters: readonly TracedLetter[], size: { readonly width: number; readonly height: number }): number {
  const heights = (pick: (c: string) => boolean): number[] =>
    letters.filter((l) => pick(l.char)).flatMap((l) => l.samples.map((s) => s.box.h * size.height));
  const small = median(heights((c) => X_HEIGHT.has(c)));
  if (small !== undefined && small > 0) return small;
  const all = median(heights(() => true));
  return all !== undefined && all > 0 ? all * 0.6 : Math.max(1, size.height * 0.05);
}

/** One traced writing as a trainer sample, in the photo's pixels. */
export function sampleFromTrace(options: {
  readonly char: string;
  readonly traced: TracedSample;
  readonly size: { readonly width: number; readonly height: number };
  readonly xHeight: number;
  readonly id: string;
}): TrainerSample {
  const { traced, size, xHeight } = options;
  const top = traced.box.y * size.height;
  const bottom = (traced.box.y + traced.box.h) * size.height;
  const strokes: Stroke[] = traced.paths.slice(0, MAX_STROKES).map((path, i) => ({
    meta: { id: options.id + "-" + i, tool: "pen", color: "#1b1a18", baseWidth: Math.max(1, xHeight / 12), seed: i + 1, device: "pencil" },
    samples: path.map(([x, y], j) => ({ x: x * size.width, y: y * size.height, t: j * 10, pressure: 0.5 })),
  }));
  const baseline = DESCENDS.has(options.char) ? Math.min(bottom, top + xHeight) : bottom;
  return { strokes, baseline, xHeight };
}

/** Every traced writing as an item waiting for a decision. */
export function traceItems(letters: readonly TracedLetter[], queue: readonly string[]): TraceItem[] {
  return letters.flatMap((l, i) =>
    l.samples.map((traced, j) => ({ id: "t" + i + "-" + j, char: l.char, key: keyForChar(l.char, queue), traced, decision: "undecided" as const })),
  );
}

/** The items with one decided; a writing the trainer does not ask for cannot be accepted. */
export function decide(items: readonly TraceItem[], id: string, decision: Decision): TraceItem[] {
  return items.map((it) => (it.id === id && !(decision === "accepted" && it.key === undefined) ? { ...it, decision } : it));
}

/** The accepted writings as samples for their trainer keys, in the photo's order. */
export function acceptedSamples(items: readonly TraceItem[], letters: readonly TracedLetter[], size: { readonly width: number; readonly height: number }): { key: string; sample: TrainerSample }[] {
  const xHeight = photoXHeight(letters, size);
  return items.flatMap((it) =>
    it.decision === "accepted" && it.key !== undefined ? [{ key: it.key, sample: sampleFromTrace({ char: it.char, traced: it.traced, size, xHeight, id: it.id }) }] : [],
  );
}

/** An SVG path of a traced writing in the photo's pixels, for the overlay. */
export function overlayPath(traced: TracedSample, size: { readonly width: number; readonly height: number }): string {
  const f = (v: number): string => String(Math.round(v * 10) / 10);
  return traced.paths.map((p) => p.map(([x, y], i) => (i === 0 ? "M" : "L") + f(x * size.width) + " " + f(y * size.height)).join("")).join("");
}

/** "3 accepted, 1 rejected, 2 to decide." */
export function decisionSummary(items: readonly TraceItem[]): string {
  const n = (d: Decision): number => items.filter((i) => i.decision === d).length;
  return n("accepted") + " accepted, " + n("rejected") + " rejected, " + n("undecided") + " to decide.";
}
