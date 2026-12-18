/**
 * A scene is a plain object whose draw is a pure function of progress p in 0..1.
 * Scrubbing, stills and playback all call the same draw, so they never disagree.
 */
import { createPen, type EquationColumn, type Pen } from "./pen.ts";
import { manim, type Palette } from "./palette.ts";
import type { Shape } from "./shapes.ts";
import { svgDocument } from "./svg-string.ts";
import { clamp } from "./time.ts";
import { mapper, type View } from "./vec.ts";

/** How long a scene plays. */
export type DurationRule =
  | { readonly kind: "seconds"; readonly seconds: number }
  /** From the narration's word count: words / (wordsPerSecond * rate) + padSeconds. */
  | { readonly kind: "words"; readonly wordsPerSecond?: number; readonly padSeconds?: number };

export interface Scene {
  readonly title: string;
  /** One string per spoken sentence; also the captions. */
  readonly narration?: readonly string[];
  /** Defaults to the word rule when there is narration, else 4 seconds. */
  readonly duration?: DurationRule;
  /** Where the math origin sits and its scale; defaults to the stage centre at 75 px per unit. */
  readonly view?: View;
  /** Text alternative for the picture as a whole. */
  readonly description?: string;
  /** Draws the frame at progress p. Must depend on p and the pen only. */
  draw(pen: Pen, p: number): void;
}

export interface Stage {
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_STAGE: Stage = { width: 900, height: 520 };

/** About 153 words a minute, as in the seed. */
export const WORDS_PER_SECOND = 2.55;
export const PAD_SECONDS = 1.2;
export const SILENT_SCENE_SECONDS = 4;

export function countWords(text: string): number {
  const t = text.trim();
  return t === "" ? 0 : t.split(/\s+/).length;
}

/**
 * The weight of one sentence in the timeline and in the word rule: its word count, at least 1,
 * so an empty sentence still gets a window and the two never disagree.
 */
export function sentenceWords(text: string): number {
  return Math.max(1, countWords(text));
}

export interface DurationOptions {
  /** Speech rate; 1 is normal. */
  readonly rate?: number;
}

export function sceneDuration(scene: Pick<Scene, "narration" | "duration">, options: DurationOptions = {}): number {
  const rate = options.rate !== undefined && options.rate > 0 ? options.rate : 1;
  const words = (scene.narration ?? []).reduce((n, s) => n + sentenceWords(s), 0);
  const rule: DurationRule = scene.duration ?? (words > 0 ? { kind: "words" } : { kind: "seconds", seconds: SILENT_SCENE_SECONDS });
  if (rule.kind === "seconds") return Math.max(0.1, rule.seconds);
  return Math.max(0.1, words / ((rule.wordsPerSecond ?? WORDS_PER_SECOND) * rate) + (rule.padSeconds ?? PAD_SECONDS));
}

/** Time windows built from narration: sentence i starts at the share of words spoken before it. */
export interface Timeline {
  /** Start fraction of each sentence, then 1 at the end: length is sentences + 1. */
  readonly starts: readonly number[];
  readonly sentenceCount: number;
  /** Start fraction of sentence i; at(sentenceCount) is 1. Out-of-range i is clamped. */
  at(i: number): number;
  /** The [start, end) window of sentence i. */
  window(i: number): readonly [number, number];
  /** Index of the sentence being spoken at progress p, or -1 when there is no narration. */
  sentenceAt(p: number): number;
}

export function narrationTimeline(sentences: readonly string[]): Timeline {
  const words = sentences.map(sentenceWords);
  const total = words.reduce((a, b) => a + b, 0);
  const starts: number[] = [];
  let done = 0;
  for (const w of words) {
    starts.push(done / total);
    done += w;
  }
  starts.push(1);
  const n = sentences.length;
  const at = (i: number): number => starts[Math.max(0, Math.min(n, Math.floor(i)))] ?? 1;
  return {
    starts,
    sentenceCount: n,
    at,
    window: (i) => [at(i), at(i + 1)],
    sentenceAt(p) {
      if (n === 0) return -1;
      let k = 0;
      for (let i = 0; i < n; i += 1) if ((starts[i] ?? 1) <= p + 1e-6) k = i;
      return k;
    },
  };
}

/** The timeline of a scene's own narration. */
export function sceneTimeline(scene: Pick<Scene, "narration">): Timeline {
  return narrationTimeline(scene.narration ?? []);
}

export interface RenderOptions {
  readonly palette?: Palette;
  readonly stage?: Stage;
  readonly column?: EquationColumn;
  readonly reducedMotion?: boolean;
}

export function defaultView(stage: Stage): View {
  return { origin: [stage.width / 2, stage.height / 2], scale: 75 };
}

/** The frame of a scene at progress p, as shape records. */
export function render(scene: Scene, p: number, options: RenderOptions = {}): readonly Shape[] {
  const stage = options.stage ?? DEFAULT_STAGE;
  const pen = createPen({
    map: mapper(scene.view ?? defaultView(stage)),
    palette: options.palette ?? manim,
    ...(options.column === undefined ? {} : { column: options.column }),
    reducedMotion: options.reducedMotion ?? false,
  });
  scene.draw(pen, clamp(p));
  return pen.shapes();
}

/** A still: one frame as a standalone SVG string with its background and text alternative. */
export function renderStill(scene: Scene, p: number, options: RenderOptions = {}): string {
  const stage = options.stage ?? DEFAULT_STAGE;
  const palette = options.palette ?? manim;
  return svgDocument(render(scene, p, { ...options, reducedMotion: true }), {
    width: stage.width,
    height: stage.height,
    background: palette.background,
    title: scene.title,
    ...(scene.description === undefined ? {} : { description: scene.description }),
  });
}
