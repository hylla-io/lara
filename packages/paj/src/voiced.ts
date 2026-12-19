/**
 * A scene with real narration audio: lara-rost's narrate() makes one clip per sentence, joins them into one scene
 * file and measures where each sentence sits in it. withNarration takes that result and gives the scene its audio,
 * so the scene's length and its sentence windows come from the real durations, not from a word count.
 */
import { narrationOf, spokenOf, usableAudio, type NarrationAudio, type Scene, type VoiceMark } from "./scene.ts";

/** One sentence's clip, as narrate() reports it. */
export interface NarratedClipInput {
  readonly sentence: number;
  readonly text: string;
  /** The clip's file name. */
  readonly file: string;
  readonly seconds: number;
}

/** What lara-rost's narrate() returns (and writes as narration.json); the fields withNarration reads. */
export interface NarrationResult {
  /** The joined scene file: its name, each sentence's place in it, and its length. */
  readonly audio?: { readonly src: string; readonly marks: readonly VoiceMark[]; readonly duration: number };
  readonly clips: readonly NarratedClipInput[];
}

export interface WithNarrationOptions {
  /** Where the files are served, such as "/narration/01-the-unit-circle/"; file names are joined to it. */
  readonly base?: string;
}

export class NarrationMismatchError extends Error {}

/** A plain file name: no folder, no way out of the base. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const joinBase = (base: string, name: string): string => (base === "" ? name : base.endsWith("/") ? base + name : base + "/" + name);

/**
 * The scene with the narration's audio and its time windows rebuilt from the measured durations. The narration
 * must be for this scene's spoken sentences (spokenOf), in order, and must hold the joined scene file: a player plays one file per
 * scene, so no sentence needs a new play() of its own. Anything else throws NarrationMismatchError, so stale or
 * foreign clips are never played against the wrong words.
 */
export function withNarration(scene: Scene, narration: NarrationResult, options: WithNarrationOptions = {}): Scene {
  // A voice said the spoken words, so they are what the clips must match; the captions stay as they are.
  const sentences = spokenOf(scene.narration);
  const where = `paj: narration for "${scene.title}"`;
  if (sentences.length === 0) throw new NarrationMismatchError(`${where}: the scene has no sentences`);
  if (narration.clips.length !== sentences.length) {
    throw new NarrationMismatchError(`${where} has ${narration.clips.length} clips for ${sentences.length} sentences`);
  }
  narration.clips.forEach((clip, i) => {
    if (clip.sentence !== i || clip.text.trim() !== (sentences[i] ?? "").trim()) {
      throw new NarrationMismatchError(`${where}: clip ${i + 1} is for other words; make the narration again`);
    }
  });
  const joined = narration.audio;
  if (joined === undefined) throw new NarrationMismatchError(`${where} has no joined scene file; narrate with a joiner`);
  if (!FILE_NAME.test(joined.src)) throw new NarrationMismatchError(`${where}: the scene file must be a plain file name`);
  const audio: NarrationAudio = { src: joinBase(options.base ?? "", joined.src), marks: joined.marks, duration: joined.duration };
  const narrated: Scene = { ...withoutDuration(scene), narration: { ...narrationOf(scene.narration), audio } };
  if (usableAudio(narrated.narration) === null) {
    throw new NarrationMismatchError(`${where}: its marks do not give one window per sentence, in order`);
  }
  return narrated;
}

/** Audio sets a narrated scene's length, so a duration rule written for the word count is dropped. */
function withoutDuration(scene: Scene): Scene {
  const { duration: _rule, ...rest } = scene;
  return rest;
}

/**
 * Scenes played one after another (one explainer's steps) with one narration made for them all, as one scene would
 * be (their spoken sentences in order): each scene gets its own part of the joined file, so its voice starts and ends
 * with its own sentences, and a person who jumps to a step hears that step. A part runs from halfway through the
 * silence before its first sentence to halfway through the silence after its last; the first starts at 0 and the
 * last runs to the end of the file. Any mismatch throws NarrationMismatchError, as withNarration does.
 */
export function withNarrationParts(parts: readonly Scene[], narration: NarrationResult, options: WithNarrationOptions = {}): Scene[] {
  const counts = parts.map((p) => spokenOf(p.narration).length);
  const whole: Scene = {
    title: parts.map((p) => p.title).join(", "),
    narration: { sentences: parts.flatMap((p) => spokenOf(p.narration)) },
    draw: () => {},
  };
  const narrated = withNarration(whole, narration, options);
  const audio = usableAudio(narrated.narration);
  if (audio === null) throw new NarrationMismatchError("paj: the narration's marks do not give one window per sentence");
  const marks = audio.marks;
  const end = audio.duration ?? (marks[marks.length - 1]?.end ?? 0);
  let first = 0;
  return parts.map((part, i) => {
    const count = counts[i] ?? 0;
    const last = first + count;
    const before = marks[first - 1];
    const own = marks.slice(first, last);
    const after = marks[last];
    const from = before === undefined || own[0] === undefined ? 0 : (before.end + own[0].start) / 2;
    const to = after === undefined || own[own.length - 1] === undefined ? end : ((own[own.length - 1] as VoiceMark).end + after.start) / 2;
    first = last;
    if (count === 0) return part;
    const slice: NarrationAudio = {
      src: audio.src,
      offset: from,
      duration: Math.max(0.1, to - from),
      marks: own.map((m, k) => ({ sentence: k, start: m.start - from, end: m.end - from })),
    };
    return { ...withoutDuration(part), narration: { ...narrationOf(part.narration), audio: slice } };
  });
}
