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
 */
import { silentNarrator, type Narrator, type SpeechHandle } from "./narrator.ts";
import { sceneDuration, sceneTimeline, type Scene, type Timeline } from "./scene.ts";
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
}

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
}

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
  /** Called after every change; returns the unsubscribe function. */
  subscribe(listener: (view: PlayerView) => void): () => void;
  dispose(): void;
}

interface Speech {
  token: number;
  active: boolean;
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
  const listeners = new Set<(view: PlayerView) => void>();
  const speech: Speech = { token: 0, active: false, heard: false, sentence: -1, requested: -1, retryFrom: -1, startedAt: 0, handle: null };

  const scene = (): Scene => scenes[index] as Scene;
  const timeline = (): Timeline => timelines[index] as Timeline;
  const duration = (): number => sceneDuration(scene(), { rate });
  let clock = options.startAtEnd === false ? 0 : duration();

  const progress = (): number => clamp(clock / duration());

  const view = (): PlayerView => {
    const p = progress();
    const holding = speech.active && speech.heard && speech.sentence >= 0;
    return {
      sceneIndex: index,
      sceneCount: scenes.length,
      scene: scene(),
      clock,
      duration: duration(),
      progress: p,
      frame: reduced && pinned ? 1 : p,
      playing,
      sentenceIndex: holding ? speech.sentence : timeline().sentenceAt(p),
      reducedMotion: reduced,
      speaking: holding,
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
    speech.handle = null;
    speech.active = false;
    speech.heard = false;
    speech.sentence = -1;
    speech.retryFrom = -1;
    h?.cancel();
  };

  const speakSentence = (i: number, token: number): void => {
    const sentences = scene().narration ?? [];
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
      onError: () => {
        if (token !== speech.token) return;
        stopSpeech();
        emit();
      },
    });
    // A narrator may call back synchronously and move on; keep only the newest sentence's handle.
    if (token === speech.token && speech.requested === i) speech.handle = handle;
  };

  const speakFrom = (k: number): void => {
    stopSpeech();
    if (!narrator.gates) return;
    const sentences = scene().narration ?? [];
    if (k < 0 || k >= sentences.length) return;
    speech.active = true;
    speech.heard = false;
    speech.startedAt = now;
    speakSentence(k, speech.token);
  };

  const enter = (i: number): void => {
    index = Math.max(0, Math.min(scenes.length - 1, Math.floor(i)));
    clock = 0;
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
        const missed = speech.requested;
        stopSpeech();
        speech.retryFrom = missed + 1;
      }
      const d = duration();
      clock += step;
      if (!speech.active && speech.retryFrom >= 0 && speech.retryFrom < timeline().sentenceCount) {
        if (clock >= timeline().at(speech.retryFrom) * d) speakFrom(speech.retryFrom);
      }
      if (speech.active && speech.heard && speech.sentence >= 0) clock = Math.min(clock, timeline().at(speech.sentence + 1) * d);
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
    setNarrator(n) {
      stopSpeech();
      narrator = n;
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
