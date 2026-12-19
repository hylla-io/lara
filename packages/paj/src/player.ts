/**
 * The player core: state, a clock and the narration sync rules, with no DOM.
 * A host drives it with tick(dt) and draws view().frame.
 *
 * Sync rules (from the seed):
 * 1. When a sentence starts speaking, the clock jumps forward to its start if behind.
 * 2. While a sentence is being spoken, the clock may not pass the next sentence's start.
 * So the picture waits for a slow voice and catches up with a fast one.
 * 3. A sentence whose voice has not started within the voice timeout is given up: it is
 *    cancelled and runs on the clock alone. The voice is tried again from the next sentence,
 *    once the clock reaches that sentence's start. One late start costs one sentence, not the
 *    rest of the scene, and a voice that never starts costs at most one timeout per sentence.
 * 4. Under reduced motion the player stops at the end of each scene; the person steps on.
 *
 * Sound the browser blocks: a browser may refuse sound that no tap started (iPadOS does, for a new element or a
 * page that has had no tap). When a voice reports "blocked", the player does not fall back to another voice,
 * which would be blocked too: it runs on its clock with captions in step and says soundBlocked, until a tap
 * calls retrySound (or play, or unmuting).
 *
 * Prepared audio: when a scene carries usable audio and the narrator can play it, the clock is the audio's
 * own clock. It waits until sound starts, then follows the file's time, so rules 1 and 2 hold by
 * construction: the clock reaches a sentence's start exactly when its voice starts, and cannot pass the
 * next start before the voice gets there. If the file fails, or no sound starts within the voice timeout,
 * that scene falls back to sentence-by-sentence speech, and from there to the clock with captions.
 *
 * The clock moves in whole microseconds, so the same elapsed time gives the same clock whatever the frame
 * rate was, and so the same picture.
 */
import { silentNarrator, type Narrator, type SpeechHandle, type TrackHandle, type VoiceFailure } from "./narrator.ts";
import { audioSeconds, sceneDuration, sceneTimeline, sentencesOf, spokenOf, usableAudio, type NarrationAudio, type Scene, type Timeline } from "./scene.ts";
import { clamp } from "./time.ts";

export interface PlayerOptions {
  readonly scenes: readonly Scene[];
  readonly narrator?: Narrator;
  /** Speech rate; it also scales word-rule durations. */
  readonly rate?: number;
  /**
   * When true, frames never animate: each scene shows its final frame while its
   * narration and captions run, and playback steps scene by scene.
   */
  readonly reducedMotion?: boolean;
  /** Pause at the end of a scene before the next one. */
  readonly holdSeconds?: number;
  /** If no voice starts within this time, the player runs on its clock alone. */
  readonly voiceTimeoutSeconds?: number;
  /** Largest step one tick may take, so a hidden tab does not jump the scene. */
  readonly maxStepSeconds?: number;
  /** Start on the final frame of the first scene, as a poster. Defaults to true. */
  readonly startAtEnd?: boolean;
  /** Start with sound off: captions run on the clock. */
  readonly muted?: boolean;
  /**
   * The caption a paused scene shows on its finished picture (the poster): "last" (the default) the sentence that
   * ends it, "first" the scene's first sentence, so a step opened paused says what it is about.
   */
  readonly posterSentence?: "first" | "last";
}

/** What is reading the narration aloud now. */
export type VoiceKind = "audio" | "speech" | "none";

export interface PlayerView {
  readonly sceneIndex: number;
  readonly sceneCount: number;
  readonly scene: Scene;
  readonly clock: number;
  readonly duration: number;
  /** clock / duration, 0..1: where the scrubber sits. */
  readonly progress: number;
  /** The p to draw. Equals progress, except 1 under reduced motion until the user seeks. */
  readonly frame: number;
  readonly playing: boolean;
  /** Caption sentence to highlight, or -1 when the scene has no narration. */
  readonly sentenceIndex: number;
  readonly reducedMotion: boolean;
  /** True while a voice is speaking and holding the clock. */
  readonly speaking: boolean;
  /** What is reading aloud: prepared audio, the browser's speech, or nothing. */
  readonly voice: VoiceKind;
  /** Sound is off by the person's choice. */
  readonly muted: boolean;
  /** The last voice failed; captions run on the clock until a voice starts again. */
  readonly voiceError: boolean;
  /** The browser refused to make sound without a tap; captions run on the clock until retrySound in a tap. */
  readonly soundBlocked: boolean;
}

/** A clock value in whole microseconds, so sums of frame steps do not depend on how time was cut up. */
export const quantizeSeconds = (s: number): number => Math.round(s * 1e6) / 1e6;

export interface SeekOptions {
  /** Restart narration from the sentence at the new position, when playing. Defaults to true. */
  readonly restartNarration?: boolean;
}

export interface Player {
  view(): PlayerView;
  play(): void;
  pause(): void;
  toggle(): void;
  /** Advances by dt seconds of real time. */
  tick(dt: number): void;
  /** Moves within the current scene; progress in 0..1. */
  seek(progress: number, options?: SeekOptions): void;
  goTo(sceneIndex: number): void;
  next(): void;
  prev(): void;
  setRate(rate: number): void;
  setReducedMotion(on: boolean): void;
  setNarrator(narrator: Narrator): void;
  /** Sound off or on; on restarts the voice from where the picture is, when playing. */
  setMuted(on: boolean): void;
  /** Call inside a person's tap after the browser blocked sound: the voice starts again from where the picture is. */
  retrySound(): void;
  /** Called after every change; returns the unsubscribe function. */
  subscribe(listener: (view: PlayerView) => void): () => void;
  dispose(): void;
}

interface Speech {
  token: number;
  active: boolean;
  mode: VoiceKind;
  track: TrackHandle | null;
  heard: boolean;
  sentence: number;
  /** The sentence most recently asked of the narrator. */
  requested: number;
  /** After a late voice (rule 3): the sentence to try the voice on again, or -1. */
  retryFrom: number;
  startedAt: number;
  handle: SpeechHandle | null;
}

export function createPlayer(options: PlayerOptions): Player {
  const scenes = options.scenes;
  if (scenes.length === 0) throw new Error("paj: a player needs at least one scene");
  const timelines: readonly Timeline[] = scenes.map(sceneTimeline);
  const holdSeconds = options.holdSeconds ?? 0.9;
  const voiceTimeout = options.voiceTimeoutSeconds ?? 4;
  const maxStep = options.maxStepSeconds ?? 0.1;

  let narrator = options.narrator ?? silentNarrator;
  let rate = options.rate ?? 1;
  let reduced = options.reducedMotion ?? false;
  let index = 0;
  let playing = false;
  let hold = 0;
  let now = 0;
  let pinned = reduced;
  let muted = options.muted ?? false;
  let voiceError = false;
  let soundBlocked = false;
  /** Scenes whose audio failed; they speak sentence by sentence from then on. */
  const brokenAudio = new Set<number>();
  const listeners = new Set<(view: PlayerView) => void>();
  const speech: Speech = { token: 0, active: false, mode: "none", track: null, heard: false, sentence: -1, requested: -1, retryFrom: -1, startedAt: 0, handle: null };

  const scene = (): Scene => scenes[index] as Scene;
  const timeline = (): Timeline => timelines[index] as Timeline;
  const duration = (): number => sceneDuration(scene(), { rate });
  let clock = options.startAtEnd === false ? 0 : duration();
  /** True while a paused scene shows its finished picture because it was opened, not played or moved to the end. */
  let atPoster = options.startAtEnd !== false;

  const progress = (): number => clamp(clock / duration());

  const view = (): PlayerView => {
    const p = progress();
    const audio = speech.mode === "audio" && speech.active && speech.heard;
    const holding = audio || (speech.active && speech.heard && speech.sentence >= 0);
    return {
      sceneIndex: index,
      sceneCount: scenes.length,
      scene: scene(),
      clock,
      duration: duration(),
      progress: p,
      frame: reduced && pinned ? 1 : p,
      playing,
      sentenceIndex: holding && !audio ? speech.sentence : atPoster && !playing && options.posterSentence === "first" ? timeline().sentenceAt(0) : timeline().sentenceAt(p),
      reducedMotion: reduced,
      speaking: holding,
      voice: speech.active ? speech.mode : "none",
      muted,
      voiceError,
      soundBlocked,
    };
  };

  const emit = (): void => {
    if (listeners.size === 0) return;
    const v = view();
    for (const l of listeners) l(v);
  };

  const stopSpeech = (): void => {
    speech.token += 1;
    const h = speech.handle;
    const tr = speech.track;
    speech.handle = null;
    speech.track = null;
    speech.mode = "none";
    speech.active = false;
    speech.heard = false;
    speech.sentence = -1;
    speech.retryFrom = -1;
    h?.cancel();
    tr?.cancel();
  };

  const speakSentence = (i: number, token: number): void => {
    const sentences = spokenOf(scene().narration);
    const text = sentences[i];
    if (text === undefined) {
      speech.active = false;
      return;
    }
    speech.requested = i;
    const handle = narrator.speak({
      text,
      rate,
      onStart: () => {
        if (token !== speech.token) return;
        speech.heard = true;
        speech.sentence = i;
        voiceError = false;
        clock = Math.max(clock, timeline().at(i) * duration());
        emit();
      },
      onEnd: () => {
        if (token !== speech.token) return;
        if (i + 1 < sentences.length && playing) {
          // Wait for the next sentence's start under the same voice timeout as the first.
          speech.heard = false;
          speech.startedAt = now;
          speakSentence(i + 1, token);
        } else speech.active = false;
        emit();
      },
      onError: (reason?: VoiceFailure) => {
        if (token !== speech.token) return;
        stopSpeech();
        if (reason === "blocked") soundBlocked = true;
        else voiceError = true;
        emit();
      },
    });
    // A narrator may call back synchronously and move on; keep only the newest sentence's handle.
    if (token === speech.token && speech.requested === i) speech.handle = handle;
  };

  /** Plays the scene's audio from where the picture is; the clock waits for it, then follows it. */
  const playTrack = (audio: NarrationAudio, track: NonNullable<Narrator["track"]>): void => {
    const token = speech.token;
    const sceneAt = index;
    speech.active = true;
    speech.mode = "audio";
    speech.heard = false;
    speech.startedAt = now;
    const handle = track.call(narrator, {
      src: audio.src,
      // A scene that is one part of a longer file starts at its offset in that file.
      from: (audio.offset ?? 0) + clock * rate,
      rate,
      onStart: () => {
        if (token !== speech.token) return;
        speech.heard = true;
        voiceError = false;
        emit();
      },
      onEnd: () => {
        if (token !== speech.token) return;
        speech.track = null;
        speech.active = false;
        speech.mode = "none";
        emit();
      },
      onError: (reason?: VoiceFailure) => {
        if (token !== speech.token) return;
        if (reason === "blocked") {
          // The file is fine; the browser wants a tap. Speech now would be refused as well.
          stopSpeech();
          soundBlocked = true;
        } else audioFailed(sceneAt);
        emit();
      },
    });
    if (token === speech.token) speech.track = handle;
  };

  /** The scene's audio is given up: speak from the sentence the picture is in. */
  const audioFailed = (sceneAt: number): void => {
    brokenAudio.add(sceneAt);
    stopSpeech();
    if (playing && sceneAt === index) speakFrom(timeline().sentenceAt(progress()));
  };

  const speakFrom = (k: number): void => {
    stopSpeech();
    if (!narrator.gates || muted || soundBlocked) return;
    const audio = usableAudio(scene().narration);
    if (audio !== null && narrator.track !== undefined && !brokenAudio.has(index)) {
      playTrack(audio, narrator.track);
      return;
    }
    const sentences = sentencesOf(scene().narration);
    if (k < 0 || k >= sentences.length) return;
    speech.active = true;
    speech.mode = "speech";
    speech.heard = false;
    speech.startedAt = now;
    speakSentence(k, speech.token);
  };

  const enter = (i: number): void => {
    index = Math.max(0, Math.min(scenes.length - 1, Math.floor(i)));
    // A scene stepped to while paused shows its finished picture, as the first one does at the start; playing, it
    // starts from its beginning. Play from the end starts the scene again.
    clock = !playing && options.startAtEnd !== false ? duration() : 0;
    atPoster = !playing && options.startAtEnd !== false;
    hold = 0;
    pinned = reduced;
    if (playing) speakFrom(0);
    else stopSpeech();
  };

  const player: Player = {
    view,
    play() {
      if (playing) return;
      playing = true;
      atPoster = false;
      // Play is a person's act: sound the browser blocked before may start now.
      soundBlocked = false;
      if (clock >= duration() - 0.01) clock = 0;
      hold = 0;
      pinned = reduced;
      speakFrom(timeline().sentenceAt(progress()));
      emit();
    },
    pause() {
      if (!playing) return;
      playing = false;
      stopSpeech();
      emit();
    },
    toggle() {
      if (playing) player.pause();
      else player.play();
    },
    tick(dt) {
      const step = clamp(Number.isFinite(dt) ? dt : 0, 0, maxStep);
      now += step;
      if (!playing) return;
      if (speech.active && !speech.heard && now - speech.startedAt > voiceTimeout) {
        if (speech.mode === "audio") audioFailed(index);
        else {
          const missed = speech.requested;
          stopSpeech();
          speech.retryFrom = missed + 1;
        }
      }
      const d = duration();
      if (speech.active && speech.mode === "audio") {
        // The audio is the clock: hold until sound starts, then follow the file.
        const file = speech.heard ? speech.track?.time() : null;
        const part = usableAudio(scene().narration);
        const offset = part?.offset ?? 0;
        const t = file === null || file === undefined ? null : file - offset;
        if (t !== null && Number.isFinite(t)) clock = Math.min(d, quantizeSeconds(Math.max(0, t) / rate));
        // A part of a longer file ends at its own length: the next part's voice is the next scene's.
        if (t !== null && part !== null && part.offset !== undefined && t >= (part.duration ?? audioSeconds(part))) {
          speech.track?.cancel();
          speech.track = null;
          speech.active = false;
          speech.mode = "none";
        }
      } else clock = quantizeSeconds(clock + step);
      if (!speech.active && speech.retryFrom >= 0 && speech.retryFrom < timeline().sentenceCount) {
        if (clock >= timeline().at(speech.retryFrom) * d) speakFrom(speech.retryFrom);
      }
      if (speech.active && speech.mode === "speech" && speech.heard && speech.sentence >= 0) clock = Math.min(clock, timeline().at(speech.sentence + 1) * d);
      if (clock >= d) {
        clock = d;
        if (!speech.active && reduced) {
          // Rule 4: no scene change the person did not ask for.
          playing = false;
          stopSpeech();
        } else if (!speech.active) {
          hold += step;
          if (hold > holdSeconds) {
            if (index < scenes.length - 1) enter(index + 1);
            else {
              playing = false;
              stopSpeech();
            }
          }
        }
      }
      emit();
    },
    seek(p, seekOptions = {}) {
      stopSpeech();
      atPoster = false;
      clock = clamp(p) * duration();
      hold = 0;
      pinned = false;
      if (playing && seekOptions.restartNarration !== false) speakFrom(timeline().sentenceAt(progress()));
      emit();
    },
    goTo(i) {
      enter(i);
      emit();
    },
    next() {
      player.goTo(index + 1);
    },
    prev() {
      player.goTo(index - 1);
    },
    setRate(r) {
      if (!(r > 0)) return;
      const p = progress();
      rate = r;
      clock = p * duration();
      if (playing) speakFrom(timeline().sentenceAt(p));
      emit();
    },
    setReducedMotion(on) {
      reduced = on;
      pinned = on;
      emit();
    },
    setMuted(on) {
      if (muted === on) return;
      muted = on;
      if (!on) soundBlocked = false;
      if (on) stopSpeech();
      else if (playing) speakFrom(timeline().sentenceAt(progress()));
      emit();
    },
    retrySound() {
      if (!soundBlocked) return;
      soundBlocked = false;
      voiceError = false;
      if (playing) speakFrom(timeline().sentenceAt(progress()));
      emit();
    },
    setNarrator(n) {
      stopSpeech();
      narrator = n;
      brokenAudio.clear();
      if (playing) speakFrom(timeline().sentenceAt(progress()));
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      playing = false;
      stopSpeech();
      listeners.clear();
    },
  };
  return player;
}
