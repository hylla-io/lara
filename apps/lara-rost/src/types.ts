/** The shapes every speaker shares. */

/** Audio containers a browser can play. */
export type AudioFormat = "m4a" | "mp3" | "wav";

export const MEDIA_TYPES: Readonly<Record<AudioFormat, string>> = {
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  wav: "audio/wav",
};

export interface SpeakRequest {
  readonly text: string;
  /** The voice name as the provider knows it, such as "Samantha" or "marin". */
  readonly voice: string;
  readonly format: AudioFormat;
  /** 1 is the voice's normal speed. */
  readonly speed?: number;
  /** Delivery directions for a speaker that takes them, such as "Calm and clear." */
  readonly instructions?: string;
}

/** When one word is spoken, in seconds from the start of its clip. */
export interface WordTiming {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface SpeechClip {
  readonly audio: Uint8Array;
  readonly mediaType: string;
  /** Measured from the audio itself, not estimated from the text. */
  readonly seconds: number;
  /** Word timings from the provider, when it sent them. */
  readonly words?: readonly WordTiming[];
}

export interface Speaker {
  /** Names the engine and model, such as "mac" or "openai:tts-1-hd"; part of every cache key. */
  readonly id: string;
  readonly formats: readonly AudioFormat[];
  speak(request: SpeakRequest): Promise<SpeechClip>;
}

/** A speaker that costs money: it can price a text before it is sent. */
export interface PaidSpeaker extends Speaker {
  /** A cautious estimate in US dollars, used to refuse a call before it is made. */
  estimateUsd(request: SpeakRequest): number;
}

export function isPaid(speaker: Speaker): speaker is PaidSpeaker {
  return typeof (speaker as Partial<PaidSpeaker>).estimateUsd === "function";
}

export function checkFormat(speaker: Speaker, format: AudioFormat): void {
  if (!speaker.formats.includes(format)) {
    throw new Error(`lara-rost: ${speaker.id} cannot make ${format}; it makes ${speaker.formats.join(", ")}`);
  }
}
