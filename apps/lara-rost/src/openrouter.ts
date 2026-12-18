/**
 * OpenRouter's speech endpoint, POST https://openrouter.ai/api/v1/audio/speech (OpenAI-shaped body), as its
 * guide describes it (https://openrouter.ai/docs/guides/overview/multimodal/tts.md, read 2026-12-18).
 * Every request is pinned to Together with fallbacks off: provider.only restricts routing to the listed
 * providers and allow_fallbacks: false stops it falling back, so the text never reaches another provider.
 * Kokoro 82M is also served by DeepInfra; this module never lets a request go there.
 *
 * Word timings: with timestamp_granularities ["word"] the answer is JSON, {audio (base64), media_type, words},
 * each word {text, start, end} in seconds from the start of the audio. A request is routed only to endpoints
 * that return the timings, and fails with 404 if none do. On 2026-12-18 Together's endpoints for Kokoro and
 * Qwen3-TTS did not list them (only DeepInfra's Kokoro did), so the catalog leaves the option off for both.
 */
import type { EnvReader, FetchLike } from "./edges.ts";
import { MissingKeyError, providerError } from "./openai.ts";
import { probeBytes, type Probe } from "./probe.ts";
import { checkFormat, MEDIA_TYPES, type PaidSpeaker, type WordTiming } from "./types.ts";

export const OPENROUTER_SPEECH_URL = "https://openrouter.ai/api/v1/audio/speech";
export const OPENROUTER_KEY_VAR = "OPENROUTER_API_KEY";
/** OpenRouter's provider slug for Together, the only provider a request may reach. */
export const ALLOWED_PROVIDERS: readonly string[] = ["together"];

export interface OpenRouterSpeakerOptions {
  readonly model: string;
  readonly usdPerMillionChars: number;
  readonly fetch: FetchLike;
  readonly env: EnvReader;
  readonly probe: Probe;
  /** Ask for word timings; only for a model whose Together endpoint returns them. */
  readonly wordTimings?: boolean;
}

/** The JSON answer to a timed request. */
export function parseTimedSpeech(value: unknown): { audio: Uint8Array; words: WordTiming[] } {
  const body = (typeof value === "object" && value !== null ? value : {}) as { audio?: unknown; words?: unknown };
  if (typeof body.audio !== "string" || body.audio === "") throw new Error("lara-rost: OpenRouter sent timings without audio");
  const raw = atob(body.audio);
  const audio = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) audio[i] = raw.charCodeAt(i);
  const words: WordTiming[] = [];
  for (const w of Array.isArray(body.words) ? body.words : []) {
    const { text, start, end } = (w ?? {}) as { text?: unknown; start?: unknown; end?: unknown };
    if (typeof text === "string" && typeof start === "number" && typeof end === "number" && Number.isFinite(start) && end >= start) {
      words.push({ text, start, end });
    }
  }
  return { audio, words };
}

export function createOpenRouterSpeaker(options: OpenRouterSpeakerOptions): PaidSpeaker {
  const timed = options.wordTimings === true;
  const speaker: PaidSpeaker = {
    id: `openrouter:${options.model}`,
    // OpenRouter's wav is Gemini only; mp3 is what these models send.
    formats: ["mp3"],
    estimateUsd: (request) => (request.text.length * options.usdPerMillionChars) / 1_000_000,
    async speak(request) {
      checkFormat(speaker, request.format);
      const key = options.env(OPENROUTER_KEY_VAR);
      if (key === undefined) throw new MissingKeyError(OPENROUTER_KEY_VAR);
      const body = {
        model: options.model,
        input: request.text,
        voice: request.voice,
        response_format: request.format,
        ...(request.speed !== undefined && request.speed !== 1 ? { speed: request.speed } : {}),
        ...(request.instructions === undefined ? {} : { instructions: request.instructions }),
        ...(timed ? { timestamp_granularities: ["word"] } : {}),
        provider: { only: [...ALLOWED_PROVIDERS], allow_fallbacks: false },
      };
      const response = await options.fetch(OPENROUTER_SPEECH_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw await providerError("OpenRouter", response);
      const type = response.headers.get("content-type") ?? "";
      let audio: Uint8Array;
      let words: WordTiming[] | undefined;
      if (timed && type.startsWith("application/json")) {
        ({ audio, words } = parseTimedSpeech(await response.json()));
      } else {
        if (!type.startsWith("audio/")) throw new Error(`lara-rost: OpenRouter sent ${type || "no content type"}, not audio`);
        audio = new Uint8Array(await response.arrayBuffer());
      }
      if (audio.length === 0) throw new Error("lara-rost: OpenRouter sent no audio");
      const seconds = await probeBytes(options.probe, audio, request.format);
      return { audio, mediaType: MEDIA_TYPES[request.format], seconds, ...(words === undefined || words.length === 0 ? {} : { words }) };
    },
  };
  return speaker;
}
