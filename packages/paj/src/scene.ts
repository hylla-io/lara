/**
 * A scene is a plain object whose draw is a pure function of progress p in 0..1.
 * Scrubbing, stills and playback all call the same draw, so they never disagree.
 */
import { createPen, type EquationColumn, type Pen } from "./pen.ts";
import { stageTheme, type Theme } from "./theme.ts";
import type { Shape } from "./shapes.ts";
import { svgDocument } from "./svg-string.ts";
import { clamp } from "./time.ts";
import { mapper, type View } from "./vec.ts";

/** How long a scene plays. */
export type DurationRule =
  | { readonly kind: "seconds"; readonly seconds: number }
  /** From the narration's word count: words / (wordsPerSecond * rate) + padSeconds. */
  | { readonly kind: "words"; readonly wordsPerSecond?: number; readonly padSeconds?: number };

/** Where one sentence is spoken in a narration's audio file, in seconds of that file. */
export interface VoiceMark {
  readonly sentence: number;
  readonly start: number;
  readonly end: number;
}

/** Prepared narration audio: one file for the scene and where each sentence sits in it. */
export interface NarrationAudio {
  readonly src: string;
  /** One mark per sentence. */
  readonly marks: readonly VoiceMark[];
  /** Length of the file in seconds, when known; for a part (offset set), the part's own length. */
  readonly duration?: number;
  /**
   * Seconds into the file where this scene's part starts, when the scene plays one part of a longer file (one step
   * of an explainer narrated as a whole). Its marks are then counted from there, and the player stops the file at
   * the part's end, so the next part's voice belongs to the next scene.
   */
  readonly offset?: number;
}

/** Narration with optional prepared audio. */
export interface Narration {
  /** The captions. A caption may hold mathematics between dollar signs, "the graph of $y = x^2$", drawn as mathematics. */
  readonly sentences: readonly string[];
  /**
   * What a voice says for each sentence when it differs from the caption, as a teacher says the mathematics aloud:
   * "the graph of y equals x squared". One per sentence, else the captions are said.
   */
  readonly spoken?: readonly string[];
  /** What a screen reader gets for each sentence when it differs from the caption: its mathematics said exactly. */
  readonly read?: readonly string[];
  readonly audio?: NarrationAudio;
}

/** A plain list of sentences, or sentences with audio. */
export type NarrationInput = readonly string[] | Narration;

const isSentenceList = (n: NarrationInput): n is readonly string[] => Array.isArray(n);

/** Any narration input as sentences and audio. */
export function narrationOf(input: NarrationInput | undefined): Narration {
  if (input === undefined) return { sentences: [] };
  return isSentenceList(input) ? { sentences: input } : input;
}

/** The sentences of a narration input, which are also the captions. */
export function sentencesOf(input: NarrationInput | undefined): readonly string[] {
  return narrationOf(input).sentences;
}

/** What a voice says for each sentence: the spoken words when there is one per sentence, else the captions. */
export function spokenOf(input: NarrationInput | undefined): readonly string[] {
  const n = narrationOf(input);
  return n.spoken !== undefined && n.spoken.length === n.sentences.length ? n.spoken : n.sentences;
}

/** What a screen reader gets for each sentence: the exact words when there is one per sentence, else the spoken ones. */
export function readOf(input: NarrationInput | undefined): readonly string[] {
  const n = narrationOf(input);
  return n.read !== undefined && n.read.length === n.sentences.length ? n.read : spokenOf(input);
}

/**
 * The audio of a narration when it can drive the clock: one finite mark per sentence, starts in order,
 * no mark ending before it starts. Marks come back sorted by sentence. Anything else gives null, and the
 * narration times itself by its words.
 */
export function usableAudio(input: NarrationInput | undefined): NarrationAudio | null {
  const n = narrationOf(input);
  const audio = n.audio;
  if (audio === undefined || n.sentences.length === 0 || audio.src === "") return null;
  const marks = [...audio.marks].sort((a, b) => a.sentence - b.sentence);
  if (marks.length !== n.sentences.length) return null;
  let last = 0;
  for (let i = 0; i < marks.length; i += 1) {
    const m = marks[i] as VoiceMark;
    if (m.sentence !== i || !Number.isFinite(m.start) || !Number.isFinite(m.end) || m.start < last || m.end < m.start) return null;
    last = m.start;
  }
  return { ...audio, marks };
}

/** The scene length, at rate 1, that a narration's audio needs: the file, or the last sentence and a pause. */
export function audioSeconds(audio: NarrationAudio): number {
  const lastEnd = audio.marks.reduce((t, m) => Math.max(t, m.end), 0);
  return Math.max(audio.duration ?? 0, lastEnd + PAD_SECONDS, 0.1);
}

export interface Scene {
  readonly title: string;
  /** One string per spoken sentence (also the captions), or sentences with prepared audio. */
  readonly narration?: NarrationInput;
  /** Defaults to the word rule when there is narration, else 4 seconds. Usable audio sets the length itself. */
  readonly duration?: DurationRule;
  /** Where the math origin sits and its scale; defaults to the stage centre at 75 px per unit. */
  readonly view?: View;
  /** Text alternative for the picture as a whole. */
  readonly description?: string;
  /** The stage the scene is drawn for, when it is not the default 900 by 520, as a compact frame for a phone. */
  readonly stage?: Stage;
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
  const audio = usableAudio(scene.narration);
  if (audio !== null) return audioSeconds(audio) / rate;
  const words = spokenOf(scene.narration).reduce((n, s) => n + sentenceWords(s), 0);
  const rule: DurationRule = scene.duration ?? (words > 0 ? { kind: "words" } : { kind: "seconds", seconds: SILENT_SCENE_SECONDS });
  if (rule.kind === "seconds") return Math.max(0.1, rule.seconds);
  return Math.max(0.1, words / ((rule.wordsPerSecond ?? WORDS_PER_SECOND) * rate) + (rule.padSeconds ?? PAD_SECONDS));
}

/**
 * Time windows built from narration: sentence i starts at the share of words spoken before it, or, with
 * usable audio, where its voice starts in the file.
 */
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

export function narrationTimeline(input: NarrationInput): Timeline {
  // The words said aloud set the windows: a formula in a caption is short to read and long to say.
  const sentences = spokenOf(input);
  const audio = usableAudio(input);
  const starts: number[] = [];
  if (audio !== null) {
    const total = audioSeconds(audio);
    for (const m of audio.marks) starts.push(Math.min(1, m.start / total));
  } else {
    const words = sentences.map(sentenceWords);
    const total = words.reduce((a, b) => a + b, 0);
    let done = 0;
    for (const w of words) {
      starts.push(done / total);
      done += w;
    }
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
  readonly theme?: Theme;
  /** @deprecated The old name of theme. */
  readonly palette?: Theme;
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
    theme: options.theme ?? options.palette ?? stageTheme,
    timeline: sceneTimeline(scene),
    ...(options.column === undefined ? {} : { column: options.column }),
    reducedMotion: options.reducedMotion ?? false,
  });
  scene.draw(pen, clamp(p));
  return pen.shapes();
}

/** A still: one frame as a standalone SVG string with its background and text alternative. */
export function renderStill(scene: Scene, p: number, options: RenderOptions = {}): string {
  const stage = options.stage ?? DEFAULT_STAGE;
  const theme = options.theme ?? options.palette ?? stageTheme;
  return svgDocument(render(scene, p, { ...options, theme, reducedMotion: true }), {
    width: stage.width,
    height: stage.height,
    background: theme.background,
    title: scene.title,
    ...(scene.description === undefined ? {} : { description: scene.description }),
  });
}

export interface VoiceTimingOptions {
  /** Silence before the first sentence in the file, in seconds. */
  readonly lead?: number;
  /** Silence between sentences in the file, in seconds. */
  readonly gap?: number;
}

/**
 * Marks for a file built from sentences of the given measured lengths, laid one after another with the
 * given silences. A length that is not a finite number above 0 counts as 0.
 */
export function voiceMarks(durations: readonly number[], options: VoiceTimingOptions = {}): VoiceMark[] {
  const lead = Math.max(0, options.lead ?? 0.25);
  const gap = Math.max(0, options.gap ?? 0.4);
  let t = lead;
  return durations.map((d, sentence) => {
    const len = Number.isFinite(d) && d > 0 ? d : 0;
    const mark = { sentence, start: t, end: t + len };
    t += len + gap;
    return mark;
  });
}

export interface VoiceTiming extends VoiceTimingOptions {
  readonly src: string;
  /** Measured length of each sentence's voice, in seconds, in order. */
  readonly durations: readonly number[];
  /** Length of the whole file, when known. */
  readonly duration?: number;
}

/**
 * The scene with its time windows rebuilt from measured sentence lengths: each sentence's window starts
 * where its voice starts and lasts at least as long as its voice, so the animation waits for the voice.
 * A scene that draws by pen.timeline follows the new windows with no other change. A length list that
 * does not match the sentences leaves the scene as it was.
 */
export function withVoiceTiming(scene: Scene, timing: VoiceTiming): Scene {
  const sentences = sentencesOf(scene.narration);
  if (timing.durations.length !== sentences.length || sentences.length === 0) return scene;
  const audio: NarrationAudio = {
    src: timing.src,
    marks: voiceMarks(timing.durations, timing),
    ...(timing.duration === undefined ? {} : { duration: timing.duration }),
  };
  const { duration: _rule, ...rest } = scene;
  return { ...rest, narration: { ...narrationOf(scene.narration), sentences, audio } };
}
