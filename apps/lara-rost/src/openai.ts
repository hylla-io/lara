/**
 * OpenAI's speech endpoint, POST https://api.openai.com/v1/audio/speech, with the fields its
 * reference lists: model, voice, input, instructions, response_format, speed. Paid; the text is sent to OpenAI.
 * tts-1, tts-1-hd and gpt-4o-mini-tts shut down on 6 January 2027 (OpenAI's deprecations page).
 */
import type { EnvReader, FetchLike } from "./edges.ts";
import { probeBytes, type Probe } from "./probe.ts";
import { checkFormat, MEDIA_TYPES, type PaidSpeaker } from "./types.ts";

export const OPENAI_SPEECH_URL = "https://api.openai.com/v1/audio/speech";
export const OPENAI_KEY_VAR = "OPENAI_API_KEY";
/** The reference's limit on input. */
export const OPENAI_MAX_INPUT = 4096;

export interface OpenAiSpeakerOptions {
  readonly model: string;
  /** A cautious price in US dollars per million characters, for the spending cap. */
  readonly usdPerMillionChars: number;
  /** Style directions; the reference says only gpt-4o-mini-tts takes them. */
  readonly instructions?: string;
  readonly fetch: FetchLike;
  readonly env: EnvReader;
  readonly probe: Probe;
}

export class MissingKeyError extends Error {
  constructor(readonly variable: string) {
    super(`lara-rost: set ${variable} in the environment to use this voice`);
  }
}

/** The error text a provider sent back, cut short; it never holds our key. */
export async function providerError(name: string, response: Response): Promise<Error> {
  let detail = "";
  try {
    const body = (await response.json()) as { error?: { message?: unknown } | unknown };
    const err = (body as { error?: unknown }).error;
    const message = typeof err === "object" && err !== null ? (err as { message?: unknown }).message : err;
    if (typeof message === "string") detail = ": " + message.slice(0, 200);
  } catch {
    // A body that is not JSON adds nothing a person can act on.
  }
  return new Error(`lara-rost: ${name} answered ${response.status}${detail}`);
}

export function createOpenAiSpeaker(options: OpenAiSpeakerOptions): PaidSpeaker {
  const speaker: PaidSpeaker = {
    id: `openai:${options.model}`,
    formats: ["mp3", "wav"],
    estimateUsd: (request) => (request.text.length * options.usdPerMillionChars) / 1_000_000,
    async speak(request) {
      checkFormat(speaker, request.format);
      if (request.text.length > OPENAI_MAX_INPUT) throw new Error(`lara-rost: OpenAI takes at most ${OPENAI_MAX_INPUT} characters at once`);
      const key = options.env(OPENAI_KEY_VAR);
      if (key === undefined) throw new MissingKeyError(OPENAI_KEY_VAR);
      const body: Record<string, string | number> = {
        model: options.model,
        voice: request.voice,
        input: request.text,
        response_format: request.format,
      };
      if (request.speed !== undefined && request.speed !== 1) body.speed = Math.min(4, Math.max(0.25, request.speed));
      const instructions = request.instructions ?? options.instructions;
      if (instructions !== undefined) body.instructions = instructions;
      const response = await options.fetch(OPENAI_SPEECH_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw await providerError("OpenAI", response);
      const audio = new Uint8Array(await response.arrayBuffer());
      if (audio.length === 0) throw new Error("lara-rost: OpenAI sent no audio");
      const seconds = await probeBytes(options.probe, audio, request.format);
      return { audio, mediaType: MEDIA_TYPES[request.format], seconds };
    },
  };
  return speaker;
}
