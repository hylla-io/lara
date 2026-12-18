/** Narration as an abstract voice. The player knows only this interface. */

export interface SpeakRequest {
  readonly text: string;
  /** 1 is normal speed. */
  readonly rate: number;
  /** The voice has started this sentence. */
  readonly onStart: () => void;
  /** The voice has finished this sentence. */
  readonly onEnd: () => void;
  /** The voice failed; the player then runs on its clock alone. */
  readonly onError: () => void;
}

export interface SpeechHandle {
  /** Stops this sentence. Callbacks may still arrive afterwards; the player ignores stale ones. */
  cancel(): void;
}

export interface Narrator {
  /**
   * True when the voice's timing should hold the picture (the seed's two sync rules).
   * False for a narrator that never speaks: the player runs on its clock and never calls speak.
   */
  readonly gates: boolean;
  speak(request: SpeakRequest): SpeechHandle;
}

const noHandle: SpeechHandle = { cancel() {} };

/** Clock only: no voice, captions follow the clock. */
export const silentNarrator: Narrator = {
  gates: false,
  speak: () => noHandle,
};

/** The parts of the Web Speech API this narrator uses, so tests can pass a fake. */
export interface SpeechSynthesisLike {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
}

export interface SpeechNarratorOptions {
  /** Defaults to globalThis.speechSynthesis. */
  readonly synth?: SpeechSynthesisLike;
  /** Defaults to new globalThis.SpeechSynthesisUtterance(text). */
  readonly makeUtterance?: (text: string) => SpeechSynthesisUtterance;
  /** Picks the voice for each sentence; undefined leaves the browser's default. */
  readonly voice?: () => SpeechSynthesisVoice | undefined;
}

export interface SpeechNarrator extends Narrator {
  voices(): readonly SpeechSynthesisVoice[];
}

/** True when this page has the browser's own speech synthesis. */
export function hasSpeechSynthesis(): boolean {
  return typeof globalThis.speechSynthesis !== "undefined" && typeof globalThis.SpeechSynthesisUtterance === "function";
}

/**
 * The browser's built-in speech (an assistive voice the user chose appears here).
 * Start playback from a click the first time: browsers refuse speech without a user gesture.
 */
export function createSpeechNarrator(options: SpeechNarratorOptions = {}): SpeechNarrator {
  const synth = options.synth ?? (hasSpeechSynthesis() ? globalThis.speechSynthesis : undefined);
  if (synth === undefined) throw new Error("paj: this page has no speech synthesis; use silentNarrator");
  const makeUtterance = options.makeUtterance ?? ((text: string) => new globalThis.SpeechSynthesisUtterance(text));
  return {
    gates: true,
    voices: () => synth.getVoices(),
    speak(request) {
      const u = makeUtterance(request.text);
      const voice = options.voice?.();
      if (voice !== undefined) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      u.rate = request.rate;
      let live = true;
      u.onstart = () => {
        if (live) request.onStart();
      };
      u.onend = () => {
        if (live) request.onEnd();
      };
      u.onerror = () => {
        if (live) request.onError();
      };
      synth.speak(u);
      return {
        cancel() {
          if (!live) return;
          live = false;
          synth.cancel();
        },
      };
    },
  };
}
