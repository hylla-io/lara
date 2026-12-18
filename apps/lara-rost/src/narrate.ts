/**
 * A scene's sentences as one clip each, plus the marks paj's audio narration plays against:
 * sentence i sounds from start to end seconds, measured from the audio itself, or, when the provider sent word
 * timings, from its first word's start to its last word's end inside the clip. With a joiner it also
 * writes the whole scene as one file, in the shape of paj's NarrationAudio ({ src, marks, duration }).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SpeakOptions } from "./engine.ts";
import type { Joiner } from "./join.ts";
import { spokenText } from "./spoken.ts";
import type { AudioFormat, SpeechClip, WordTiming } from "./types.ts";

/** The same shape as paj's VoiceMark. */
export interface AudioMark {
  readonly sentence: number;
  /** Seconds from the start of the scene's narration. */
  readonly start: number;
  readonly end: number;
}

export interface NarratedClip {
  readonly sentence: number;
  readonly text: string;
  /** The clip's file name inside the out folder. */
  readonly file: string;
  readonly mediaType: string;
  readonly seconds: number;
  readonly bytes: number;
  /** The provider's word timings inside this clip, when it sent them. */
  readonly words?: readonly WordTiming[];
}

/** The same shape as paj's NarrationAudio: src is the joined file's name inside the out folder. */
export interface SceneAudio {
  readonly src: string;
  readonly marks: readonly AudioMark[];
  readonly duration: number;
}

export interface Narration {
  readonly voice: string;
  /** Present when the clips were joined into one file. */
  readonly audio?: SceneAudio;
  readonly clips: readonly NarratedClip[];
  readonly marks: readonly AudioMark[];
  readonly seconds: number;
}

/** The narrate side of a voice engine. */
export type SpeakFn = (voiceId: string, text: string, options?: SpeakOptions) => Promise<{ readonly clip: SpeechClip; readonly format: AudioFormat }>;

export interface NarrateOptions {
  readonly sentences: readonly string[];
  readonly voice: string;
  readonly speak: SpeakFn;
  readonly outDir: string;
  readonly speed?: number;
  /** Delivery directions for a voice that takes them. */
  readonly instructions?: string;
  /** Joins the clips into one scene file; without it only the sentence files are written. */
  readonly join?: Joiner;
}

/** Back to back, in order; a mark's length is its clip's measured length. */
export function marksFromDurations(seconds: readonly number[]): AudioMark[] {
  let t = 0;
  return seconds.map((s, sentence) => {
    const start = t;
    t += s;
    return { sentence, start, end: t };
  });
}

/**
 * Marks for clips laid back to back. A clip with word timings is marked from its first word's start to its last
 * word's end, so silence the voice leaves around a sentence is not counted as speech; one without is marked whole.
 */
export function marksFromParts(seconds: readonly number[], words: readonly (readonly WordTiming[] | undefined)[] = []): AudioMark[] {
  let t = 0;
  return seconds.map((s, sentence) => {
    const offset = t;
    t += s;
    const w = words[sentence];
    const first = w?.[0];
    const last = w?.at(-1);
    if (first === undefined || last === undefined) return { sentence, start: offset, end: t };
    const start = offset + Math.min(Math.max(0, first.start), s);
    const end = offset + Math.min(Math.max(last.end, first.start), s);
    return { sentence, start, end: Math.max(start, end) };
  });
}

/**
 * Writes sentence-01.<ext>, sentence-02.<ext>, ..., scene.<ext> when joining, and narration.json into outDir. Each
 * caption is said as its spoken words (spokenText), and each clip's text is those words.
 */
export async function narrate(options: NarrateOptions): Promise<Narration> {
  const sentences = options.sentences.map(spokenText);
  if (sentences.length === 0 || sentences.some((s) => s === "")) throw new Error("lara-rost: every sentence needs words");
  await mkdir(options.outDir, { recursive: true });
  const width = Math.max(2, String(sentences.length).length);
  const clips: NarratedClip[] = [];
  const audio: Uint8Array[] = [];
  let format: AudioFormat | undefined;
  // One at a time: the spending cap and the Mac's speech engine both want calls in order.
  for (const [i, text] of sentences.entries()) {
    const made = await options.speak(options.voice, text, {
      ...(options.speed === undefined ? {} : { speed: options.speed }),
      ...(options.instructions === undefined ? {} : { instructions: options.instructions }),
    });
    const { clip } = made;
    format = made.format;
    const file = `sentence-${String(i + 1).padStart(width, "0")}.${format}`;
    await writeFile(join(options.outDir, file), clip.audio);
    audio.push(clip.audio);
    clips.push({
      sentence: i,
      text,
      file,
      mediaType: clip.mediaType,
      seconds: clip.seconds,
      bytes: clip.audio.length,
      ...(clip.words === undefined || clip.words.length === 0 ? {} : { words: clip.words }),
    });
  }
  let narration: Narration;
  if (options.join !== undefined && format !== undefined) {
    const joined = await options.join(audio, format);
    const src = `scene.${format}`;
    await writeFile(join(options.outDir, src), joined.audio);
    // Marks come from the parts' lengths inside the joined file, so they match what plays.
    const marks = marksFromParts(joined.partSeconds, clips.map((c) => c.words));
    narration = { voice: options.voice, audio: { src, marks, duration: joined.seconds }, clips, marks, seconds: joined.seconds };
  } else {
    const marks = marksFromParts(
      clips.map((c) => c.seconds),
      clips.map((c) => c.words),
    );
    narration = { voice: options.voice, clips, marks, seconds: clips.reduce((n, c) => n + c.seconds, 0) };
  }
  await writeFile(join(options.outDir, "narration.json"), JSON.stringify(narration, null, 2) + "\n");
  return narration;
}

/** A scene file is either a list of sentences or an object with a narration list (paj's Scene shape). */
export function sentencesFromScene(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "object" && value !== null ? (value as { narration?: unknown }).narration : undefined;
  if (!Array.isArray(list) || !list.every((s): s is string => typeof s === "string")) {
    throw new Error("lara-rost: a scene file holds a list of sentences, or an object whose narration is one");
  }
  return list;
}
