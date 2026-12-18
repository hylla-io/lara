/**
 * Scenes one after another as one scene. Each part keeps its own picture and its own sentences; the whole
 * narration is the parts' sentences in order, and each part plays while its sentences are spoken, so a voice for
 * the whole, words or prepared audio, keeps every part in step.
 */
import { createPen, type Pen } from "../pen.ts";
import { DEFAULT_STAGE, defaultView, readOf, sentencesOf, spokenOf, type Narration, type NarrationAudio, type Scene, type Timeline } from "../scene.ts";
import type { Shape } from "../shapes.ts";
import { clamp } from "../time.ts";
import { mapper } from "../vec.ts";
import { fail } from "./check.ts";
import { addPlacedLabels, placedLabels } from "./kit.ts";

export type Transition = "cut" | "fade";

export interface SequenceOptions {
  /** How each part hands over to the next: one for all, or one per boundary. "fade" by default. */
  readonly transitions?: Transition | readonly Transition[];
  readonly title?: string;
  readonly description?: string;
  /** Seconds; by default the words of all the sentences set the length. */
  readonly duration?: number;
  /** Prepared audio for the whole narration, one mark per sentence of all parts in order. */
  readonly audio?: NarrationAudio;
}

/** A scene made of parts, with where each part's sentences begin. */
export interface SequenceScene extends Scene {
  readonly parts: readonly Scene[];
  /** Index of each part's first sentence in the whole narration, then the total. */
  readonly firsts: readonly number[];
  readonly narration: Narration;
}

/** How much of a part's window a fade takes at each end. */
const FADE = 0.06;

/** Part of the whole timeline as a part's own: its sentences' windows, stretched to fill 0..1. */
function partTimeline(whole: Timeline, first: number, count: number): Timeline {
  const a = whole.at(first);
  const b = whole.at(first + count);
  const span = b - a || 1;
  const starts = [...Array.from({ length: count }, (_, i) => (whole.at(first + i) - a) / span), 1];
  const at = (i: number): number => starts[Math.max(0, Math.min(count, Math.floor(i)))] ?? 1;
  return {
    starts,
    sentenceCount: count,
    at,
    window: (i) => [at(i), at(i + 1)],
    sentenceAt(p) {
      let k = 0;
      for (let i = 0; i < count; i += 1) if ((starts[i] ?? 1) <= p + 1e-6) k = i;
      return k;
    },
  };
}

const fadeShape = (s: Shape, k: number, prefix: string): Shape => ({ ...s, key: prefix + s.key, opacity: s.opacity * k });

/** The parts one after another, with cuts or fades between them. Every part needs at least one sentence. */
export function sequence(parts: readonly Scene[], options: SequenceOptions = {}): SequenceScene {
  if (parts.length === 0) fail("scenes", "a sequence needs at least one scene");
  const firsts: number[] = [];
  const sentences: string[] = [];
  const spoken: string[] = [];
  const read: string[] = [];
  parts.forEach((s, i) => {
    const own = sentencesOf(s.narration);
    if (own.length === 0) fail("scenes[" + i + "]", "has no narration; each part plays while its sentences are spoken");
    firsts.push(sentences.length);
    sentences.push(...own);
    spoken.push(...spokenOf(s.narration));
    read.push(...readOf(s.narration));
  });
  firsts.push(sentences.length);
  const transitionAt = (i: number): "cut" | "fade" => {
    const t = options.transitions ?? "fade";
    return typeof t === "string" ? t : t[i] ?? "fade";
  };
  const said = { sentences, ...(spoken.some((w, i) => w !== sentences[i]) ? { spoken } : {}), ...(read.some((w, i) => w !== spoken[i]) ? { read } : {}) };
  const narration: Narration = options.audio === undefined ? said : { ...said, audio: options.audio };
  return {
    title: options.title ?? parts.map((s) => s.title).join(", then "),
    description: options.description ?? parts.map((s) => s.description ?? s.title).join(" "),
    narration,
    ...(options.duration === undefined ? {} : { duration: { kind: "seconds" as const, seconds: options.duration } }),
    // A sequence is drawn on its first part's stage; the parts of one spec share a frame.
    ...(parts[0]?.stage === undefined ? {} : { stage: parts[0].stage }),
    parts,
    firsts,
    draw(pen: Pen, p: number) {
      const whole = pen.timeline;
      parts.forEach((part, i) => {
        const first = firsts[i] ?? 0;
        const count = (firsts[i + 1] ?? first) - first;
        const a = whole.at(first);
        const b = whole.at(first + count);
        const last = i === parts.length - 1;
        // A fading part lingers a little past its window while the next comes in; a cut part does not.
        const fadeIn = i > 0 && transitionAt(i - 1) === "fade" && !pen.reducedMotion;
        const fadeOut = !last && transitionAt(i) === "fade" && !pen.reducedMotion;
        const span = b - a;
        const pad = span * FADE;
        const inside = p >= a && (p < b || (last && p <= b));
        const lingering = fadeOut && p >= b && p < b + pad;
        if (!inside && !lingering) return;
        const local = clamp(span > 0 ? (p - a) / span : 1);
        const sub = createPen({
          map: mapper(part.view ?? defaultView(part.stage ?? DEFAULT_STAGE)),
          theme: pen.theme,
          timeline: partTimeline(whole, first, count),
          column: pen.column,
          reducedMotion: pen.reducedMotion,
        });
        part.draw(sub, local);
        let k = 1;
        if (fadeIn) k = Math.min(k, clamp((p - a) / pad));
        if (lingering) k = Math.min(k, 1 - clamp((p - b) / pad));
        pen.add(sub.shapes().map((s) => fadeShape(s, k, "s" + i + ":")));
        addPlacedLabels(pen, placedLabels(sub).map((l) => ({ ...l, key: "s" + i + ":" + l.key })));
      });
    },
  };
}

