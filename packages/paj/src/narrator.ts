/** Narration as an abstract voice. The player knows only this interface. */

/**
 * Why a voice failed: "blocked" when the browser refused to make sound without a person's tap (iPadOS does this
 * for sound started outside a tap), "failed" for anything else, such as a file that does not load.
 */
export type VoiceFailure = "blocked" | "failed";

export interface SpeakRequest {
  readonly text: string;
  /** 1 is normal speed. */
  readonly rate: number;
  /** The voice has started this sentence. */
  readonly onStart: () => void;
  /** The voice has finished this sentence. */
  readonly onEnd: () => void;
  /** The voice failed; the player then runs on its clock alone. */
  readonly onError: (reason?: VoiceFailure) => void;
}

export interface SpeechHandle {
  /** Stops this sentence. Callbacks may still arrive afterwards; the player ignores stale ones. */
  cancel(): void;
}

/** A request to play a scene's prepared narration audio from a point in the file. */
export interface TrackRequest {
  readonly src: string;
  /** Seconds into the file to start from. */
  readonly from: number;
  /** 1 is normal speed. */
  readonly rate: number;
  /** Sound is playing. */
  readonly onStart: () => void;
  /** The file has played to its end. */
  readonly onEnd: () => void;
  /** The file could not load or play ("failed"), or the browser refused to play it ("blocked"). */
  readonly onError: (reason?: VoiceFailure) => void;
}

export interface TrackHandle extends SpeechHandle {
  /** Seconds into the file now, or null while no sound has started. The player's clock follows it. */
  time(): number | null;
}

export interface Narrator {
  /**
   * True when the voice's timing should hold the picture (the seed's two sync rules).
   * False for a narrator that never speaks: the player runs on its clock and never calls speak.
   */
  readonly gates: boolean;
  /**
   * False when this narrator cannot read a sentence aloud without a scene's prepared audio: a scene that has no
   * audio then plays as silent captions, and the player says that no narration has been made for it. Unset means
   * it can (a narrator written by hand that speaks).
   */
  readonly speaksText?: boolean;
  speak(request: SpeakRequest): SpeechHandle;
  /** Plays prepared audio. A narrator without it speaks sentence by sentence instead. */
  track?(request: TrackRequest): TrackHandle;
  /**
   * Called inside a person's tap (the Play button, the keyboard's toggle, the Sound button), after the player has
   * acted on it. It makes sure the narrator's audio element and speech have made sound once during a tap, so the
   * browser lets them play later sentences and scenes from the frame loop, where no tap is going on.
   */
  unlock?(): void;
}

const noHandle: SpeechHandle = { cancel() {} };

/** Clock only: no voice, captions follow the clock. */
export const silentNarrator: Narrator = {
  gates: false,
  speaksText: false,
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
  let unlocked = false;
  /** Utterances asked for and not yet ended, failed or cancelled. */
  let speaking = 0;
  return {
    gates: true,
    speaksText: true,
    voices: () => synth.getVoices(),
    unlock() {
      if (unlocked) return;
      unlocked = true;
      // A sentence asked for in this same tap already counts as speech started by a person.
      if (speaking > 0) return;
      const u = makeUtterance("");
      u.volume = 0;
      synth.speak(u);
    },
    speak(request) {
      const u = makeUtterance(request.text);
      const voice = options.voice?.();
      if (voice !== undefined) {
        u.voice = voice;
        u.lang = voice.lang;
      }
      u.rate = request.rate;
      let live = true;
      let counted = true;
      speaking += 1;
      const done = (): void => {
        if (!counted) return;
        counted = false;
        speaking -= 1;
      };
      u.onstart = () => {
        if (live) request.onStart();
      };
      u.onend = () => {
        done();
        if (live) request.onEnd();
      };
      u.onerror = (event?: { readonly error?: string }) => {
        done();
        // "not-allowed" is the browser refusing speech that no tap started.
        if (live) request.onError(event?.error === "not-allowed" ? "blocked" : "failed");
      };
      synth.speak(u);
      return {
        cancel() {
          done();
          if (!live) return;
          live = false;
          synth.cancel();
        },
      };
    },
  };
}

/**
 * The parts of HTMLAudioElement the audio narrator uses, so tests pass a fake. An HTMLAudioElement is one.
 */
export interface AudioElementLike {
  src: string;
  currentTime: number;
  playbackRate: number;
  play(): Promise<void> | undefined;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/**
 * A tenth of a second of silence as WAV bytes (8 kHz, 8-bit mono), played and paused inside the first tap so the
 * audio element has made sound during a person's act. A page served with a Content-Security-Policy that keeps
 * media-src to its own origin serves these bytes as a file and passes its URL as unlockSrc.
 */
export const SILENT_WAV_BYTES: Uint8Array = (() => {
  const samples = 800;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const put = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i += 1) bytes[at + i] = s.charCodeAt(i);
  };
  put(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  put(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  put(36, "data");
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  return bytes;
})();

/** SILENT_WAV_BYTES as a data URL: the default unlock clip, for a page whose policy allows data: media. */
export const SILENT_WAV: string = (() => {
  let raw = "";
  for (const b of SILENT_WAV_BYTES) raw += String.fromCharCode(b);
  return "data:audio/wav;base64," + btoa(raw);
})();

/** True when a play() refusal is the browser's autoplay rule rather than a broken file. */
export function isAutoplayRefusal(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "NotAllowedError";
}

export interface AudioNarratorOptions {
  /**
   * Makes the one audio element the narrator reuses, on its first track. Defaults to new Audio().
   * One element for every scene, because iPadOS lets an element that a tap has started play again later
   * without a tap, and refuses a fresh one.
   */
  readonly makeAudio?: () => AudioElementLike;
  /**
   * Speaks sentences when a scene has no audio or its audio fails; none (the default) makes every sentence fail at
   * once, so a scene without prepared audio plays as silent captions.
   */
  readonly speech?: Narrator;
  /** The silent clip unlock() plays; defaults to SILENT_WAV. */
  readonly unlockSrc?: string;
}

export interface AudioNarrator extends Narrator {
  track(request: TrackRequest): TrackHandle;
  unlock(): void;
}

/** True when this page can make an audio element. */
export function hasAudioElement(): boolean {
  return typeof globalThis.Audio === "function";
}

/** A speech part that fails each sentence at once, so the player runs on its clock with captions. */
const noSpeech: Narrator = {
  gates: true,
  speaksText: false,
  speak(request) {
    request.onError();
    return noHandle;
  },
};

/**
 * Plays a scene's prepared audio and lets the player follow its clock. Sound must first start from a
 * user's tap: the player starts it inside the Play button's own click handler, before any await.
 */
export function createAudioNarrator(options: AudioNarratorOptions = {}): AudioNarrator {
  const makeAudio = options.makeAudio ?? ((): AudioElementLike => new globalThis.Audio());
  const speech = options.speech ?? noSpeech;
  const unlockSrc = options.unlockSrc ?? SILENT_WAV;
  let el: AudioElementLike | null = null;
  let loaded = "";
  let current: { stop(): void } | null = null;
  let unlocked = false;
  return {
    gates: true,
    speaksText: speech.speaksText !== false,
    speak: (request) => speech.speak(request),
    unlock() {
      speech.unlock?.();
      const audio = el ?? (el = makeAudio());
      if (unlocked) return;
      unlocked = true;
      // A scene's file asked for in this same tap has already called play() during the tap.
      if (current !== null) return;
      audio.src = unlockSrc;
      loaded = unlockSrc;
      try {
        audio.play()?.then(
          () => {
            if (current === null) audio.pause();
          },
          (error: unknown) => {
            // Refused even in a tap: the next tap tries again. A play cut short by a scene's file is fine.
            if (isAutoplayRefusal(error)) unlocked = false;
          },
        );
      } catch {
        unlocked = false;
      }
    },
    track(request) {
      current?.stop();
      const audio = el ?? (el = makeAudio());
      let live = true;
      let started = false;
      const detach = (): void => {
        audio.removeEventListener("playing", onPlaying);
        audio.removeEventListener("ended", onEnded);
        audio.removeEventListener("error", onFailed);
      };
      const finish = (): boolean => {
        if (!live) return false;
        live = false;
        detach();
        if (current === self) current = null;
        return true;
      };
      function onPlaying(): void {
        if (!live || started) return;
        started = true;
        request.onStart();
      }
      function onEnded(): void {
        if (finish()) request.onEnd();
      }
      function onError(reason: VoiceFailure = "failed"): void {
        if (!finish()) return;
        audio.pause();
        request.onError(reason);
      }
      const onFailed = (): void => onError("failed");
      const self = {
        stop(): void {
          if (finish()) audio.pause();
        },
      };
      current = self;
      audio.addEventListener("playing", onPlaying);
      audio.addEventListener("ended", onEnded);
      audio.addEventListener("error", onFailed);
      if (loaded !== request.src) {
        audio.src = request.src;
        loaded = request.src;
      }
      audio.playbackRate = request.rate;
      try {
        audio.currentTime = Math.max(0, request.from);
        // Called here, in the same task as the tap that asked for it. Later scenes call play() on this same
        // element, which a tap has already started, from the frame loop; a browser that still refuses says
        // NotAllowedError, and the player then asks for a tap.
        audio.play()?.catch((error: unknown) => onError(isAutoplayRefusal(error) ? "blocked" : "failed"));
      } catch (error) {
        onError(isAutoplayRefusal(error) ? "blocked" : "failed");
      }
      return {
        cancel: self.stop,
        time: () => (started && live ? audio.currentTime : null),
      };
    },
  };
}

export interface AutoNarratorOptions extends SpeechNarratorOptions {
  /**
   * Opt in to the browser's own speech (speechSynthesis) for a scene that has no prepared audio. Off by default:
   * narration comes from a voice model through an API, made before the scene plays, and the browser's speech gave
   * no sound at all in a WKWebView-based browser. synth and makeUtterance are used only when this is true.
   */
  readonly browserSpeech?: boolean;
  /** Makes the audio element; defaults to new Audio() where the page has it. */
  readonly makeAudio?: () => AudioElementLike;
  /** The silent clip the audio narrator's unlock() plays; defaults to SILENT_WAV. */
  readonly unlockSrc?: string;
}

/**
 * The narrator a page mounts by default: a scene's prepared audio (made by a voice model through an API), else
 * silent captions, which say that no narration has been made for the scene yet. The browser's own speech is used
 * only when browserSpeech is true; then the player falls from audio to speech to captions when one fails.
 */
export function createAutoNarrator(options: AutoNarratorOptions = {}): Narrator {
  const canSpeak = options.browserSpeech === true && (options.synth !== undefined || hasSpeechSynthesis());
  const canPlay = options.makeAudio !== undefined || hasAudioElement();
  if (!canSpeak && !canPlay) return silentNarrator;
  const speech = canSpeak ? createSpeechNarrator(options) : noSpeech;
  if (!canPlay) return speech;
  return createAudioNarrator({
    speech,
    ...(options.makeAudio === undefined ? {} : { makeAudio: options.makeAudio }),
    ...(options.unlockSrc === undefined ? {} : { unlockSrc: options.unlockSrc }),
  });
}
