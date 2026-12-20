/**
 * POST {base}/audio/transcriptions in its two shapes, the answer read, and every failure as a plain
 * reason. Facts checked 2026-12-20 on OpenRouter's and OpenAI's pages; verify before relying:
 * multipart fields file, model, prompt, language, response_format, keyterms[] (repeated); the JSON
 * shape {model, input_audio: {data, format}, prompt, language, keyterms} (OpenRouter only); 25 MB
 * a request; providers stop work after 60 seconds; usage {seconds, cost, ...} in the answer.
 */
import type { KeyTermsField, ListenerSpec } from "./catalog.ts";
import { listenerCost } from "./catalog.ts";
import type { ChatAnswer, ChatCall, Transport, UploadCall, UploadTransport } from "./transport.ts";

/** One recording. */
export interface AudioClip {
  readonly bytes: Uint8Array;
  /** As recorded, such as "audio/mp4" or "audio/webm;codecs=opus". */
  readonly mediaType: string;
  readonly seconds: number;
}

/** The most bytes a provider takes in one request (OpenAI and OpenRouter: 25 MB). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** One part of a speech turn's cost. */
export interface CostPart {
  /** Dollars, or null when unknown. */
  readonly usd: number | null;
  /** reported: the provider said so; estimated: from the list price and the length. */
  readonly kind: "reported" | "estimated" | "free" | "subscription" | "unknown";
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export type SpeechErrorKind =
  | "no-key"
  | "key-refused"
  | "no-credit"
  | "busy"
  | "too-long"
  | "unsupported-format"
  | "unsupported-option"
  | "provider-down"
  | "unreachable"
  | "bad-response"
  | "aborted"
  | "refused";

export interface SpeechError {
  readonly kind: SpeechErrorKind;
  /** One or two plain sentences for the person. Never holds a body, a key or the transcript. */
  readonly words: string;
  readonly status?: number;
  readonly retryAfterMs?: number;
}

export type TranscribeResult =
  | { readonly ok: true; readonly text: string; readonly seconds: number; readonly cost: CostPart }
  | { readonly ok: false; readonly error: SpeechError };

/** The format name and file name for a recorded media type, or null when no listener takes it. */
export function audioFormat(mediaType: string): { readonly format: string; readonly fileName: string; readonly mediaType: string } | null {
  const t = mediaType.toLowerCase().split(";")[0]?.trim() ?? "";
  const known: Record<string, string> = {
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/aac": "aac",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/flac": "flac",
  };
  const format = known[t];
  return format === undefined ? null : { format, fileName: "speech." + format, mediaType: t };
}

export interface TranscriptionAsk {
  readonly model: string;
  readonly clip: AudioClip;
  readonly prompt?: string;
  readonly language?: string;
  readonly keyTerms?: { readonly field: KeyTermsField; readonly terms: readonly string[] };
}

const enc = new TextEncoder();

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A boundary of letters and digits from the given random source. */
export function makeBoundary(random: () => number = Math.random): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "----tal";
  for (let i = 0; i < 24; i++) s += chars[Math.floor(random() * chars.length)] ?? "x";
  return s;
}

/** The multipart/form-data request. The boundary is passed in, so the body is the same each time. */
export function buildMultipart(ask: TranscriptionAsk, boundary: string): UploadCall {
  const fmt = audioFormat(ask.clip.mediaType);
  if (fmt === null) throw new Error("unsupported audio format");
  if (!/^[A-Za-z0-9'()+_,\-./:=?]{1,70}$/u.test(boundary)) throw new Error("the boundary is not plain");
  const fields: [string, string][] = [["model", ask.model], ["response_format", "json"]];
  if (ask.language !== undefined) fields.push(["language", ask.language]);
  if (ask.prompt !== undefined && ask.prompt !== "") fields.push(["prompt", ask.prompt]);
  if (ask.keyTerms !== undefined) for (const t of ask.keyTerms.terms) fields.push([ask.keyTerms.field.field, t]);
  const parts: Uint8Array[] = [];
  for (const [name, value] of fields) {
    if (value.includes(boundary)) throw new Error("a field holds the boundary");
    parts.push(enc.encode("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + value + "\r\n"));
  }
  parts.push(enc.encode("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + fmt.fileName + "\"\r\nContent-Type: " + fmt.mediaType + "\r\n\r\n"));
  parts.push(ask.clip.bytes);
  parts.push(enc.encode("\r\n--" + boundary + "--\r\n"));
  return { path: "audio/transcriptions", headers: { "content-type": "multipart/form-data; boundary=" + boundary, accept: "application/json" }, body: concat(parts) };
}

/** Bytes as base64, in pieces so a long recording does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) s += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(s);
}

/** The JSON request with the audio as base64 (OpenRouter). Its body is text, so uttag's transports carry it. */
export function buildJsonBase64(ask: TranscriptionAsk): ChatCall {
  const fmt = audioFormat(ask.clip.mediaType);
  if (fmt === null) throw new Error("unsupported audio format");
  const body: Record<string, unknown> = { model: ask.model, input_audio: { data: toBase64(ask.clip.bytes), format: fmt.format }, response_format: "json" };
  if (ask.language !== undefined) body.language = ask.language;
  if (ask.prompt !== undefined && ask.prompt !== "") body.prompt = ask.prompt;
  if (ask.keyTerms !== undefined && ask.keyTerms.terms.length > 0) body[ask.keyTerms.field.field.replace(/\[\]$/u, "")] = [...ask.keyTerms.terms];
  return { path: "audio/transcriptions", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body), stream: false };
}

/** A Retry-After (seconds, or an HTTP date) in milliseconds, at most a minute. */
export function retryAfterMs(value: string | undefined, now: number): number | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/u.test(v)) return Math.min(60_000, Math.round(Number(v) * 1000));
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.min(60_000, Math.max(0, at - now));
}

function errorText(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const m = typeof j.error === "object" && j.error !== null ? j.error.message : typeof j.error === "string" ? j.error : j.message;
    return typeof m === "string" ? m.toLowerCase() : "";
  } catch {
    return "";
  }
}

/** An error status as a plain reason. The body is read only for a few known words; it is never shown. */
export function speechErrorOf(status: number, body: string, retryAfter: string | undefined, now: number): SpeechError {
  const said = errorText(body);
  const wait = retryAfterMs(retryAfter, now);
  const waitPart = wait !== undefined ? { retryAfterMs: wait } : {};
  if (status === 401 || status === 403) return { kind: "key-refused", status, words: "The provider refused the key. Check it in Settings." };
  if (status === 402) return { kind: "no-credit", status, words: "The provider's account is out of credit." };
  if (status === 413) return { kind: "too-long", status, words: "The recording is too long for the provider. Keep it shorter." };
  if (status === 429) {
    const when = wait === undefined ? " Try again shortly." : " Try again in " + Math.max(1, Math.round(wait / 1000)) + " seconds.";
    return { kind: "busy", status, words: "The provider is busy." + when, ...waitPart };
  }
  if (status === 408 || status === 504) return { kind: "too-long", status, words: "The provider took too long. Keep recordings under a minute or two." };
  if (status >= 500) return { kind: "provider-down", status, words: "The provider is not working right now. Try again later, or use Apple dictation.", ...waitPart };
  if (status === 415 || (status === 400 && /format|codec|decode|unsupported (file|audio|media)|invalid (file|audio)/u.test(said))) {
    return { kind: "unsupported-format", status, words: "The provider cannot read this recording's format." };
  }
  if (status === 400 && /keyterm|keyword/u.test(said)) return { kind: "unsupported-option", status, words: "This listener does not take key terms. Pick another way to fix." };
  if (status === 400 && /too (long|large)|duration|exceed/u.test(said)) return { kind: "too-long", status, words: "The recording is too long for the provider. Keep it shorter." };
  return { kind: "refused", status, words: "The provider turned the request down (" + status + ")." };
}

/** The answer of a 2xx, read: the text, the seconds and the reported cost when there is one. */
export function readTranscription(answer: ChatAnswer, listener: ListenerSpec, clip: AudioClip): TranscribeResult {
  let j: unknown;
  try {
    j = JSON.parse(answer.body);
  } catch {
    return { ok: false, error: { kind: "bad-response", words: "The provider's answer did not read." } };
  }
  if (typeof j !== "object" || j === null || typeof (j as { text?: unknown }).text !== "string") {
    return { ok: false, error: { kind: "bad-response", words: "The provider's answer had no text." } };
  }
  const root = j as { text: string; duration?: unknown; usage?: Record<string, unknown> };
  const u = typeof root.usage === "object" && root.usage !== null ? root.usage : {};
  const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  const seconds = num(u.seconds) ?? num(root.duration) ?? clip.seconds;
  const inputTokens = num(u.input_tokens);
  const outputTokens = num(u.output_tokens);
  const tokens = { ...(inputTokens !== undefined ? { inputTokens } : {}), ...(outputTokens !== undefined ? { outputTokens } : {}) };
  const reported = num(u.cost);
  let cost: CostPart;
  if (reported !== undefined) cost = { usd: reported, kind: "reported", ...tokens };
  else {
    const est = listenerCost(listener, seconds);
    cost = { usd: est.usd, kind: est.kind === "estimate" ? "estimated" : est.kind, ...tokens };
  }
  return { ok: true, text: root.text.trim(), seconds, cost };
}

export interface TranscribeInput {
  readonly listener: ListenerSpec;
  readonly clip: AudioClip;
  /** The page's terms as a prompt; left out for a listener that does not take one. */
  readonly prompt?: string;
  /** Sent only when the listener takes key terms. */
  readonly keyterms?: readonly string[];
  readonly language?: string;
  /** The most bytes the route takes in one body (the device's host connection: 13 MiB). */
  readonly maxBodyBytes?: number;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
  readonly boundary?: string;
}

export interface Transports {
  /** Carries the JSON base64 shape; uttag's transports fit. */
  readonly json?: Transport;
  /** Carries the multipart shape. */
  readonly upload?: UploadTransport;
}

const tooLarge = (limit: number): SpeechError => ({
  kind: "too-long",
  words: "The recording is too large to send this way (limit " + Number((limit / (1024 * 1024)).toFixed(1)) + " MB). Keep it shorter.",
});

const noWay: SpeechError = { kind: "unreachable", words: "There is no way to send this recording from here." };

/** Sends one recording and reads the answer. Never throws; a failure is a plain reason. */
export async function transcribe(input: TranscribeInput, transports: Transports): Promise<TranscribeResult> {
  const now = input.now ?? Date.now;
  const ep = input.listener.endpoint;
  if (ep === undefined) return { ok: false, error: { kind: "refused", words: "This listener takes no recording: use the keyboard's microphone key." } };
  if (audioFormat(input.clip.mediaType) === null) return { ok: false, error: { kind: "unsupported-format", words: "This recording's format cannot be sent to a listener." } };
  if (input.clip.bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: tooLarge(MAX_UPLOAD_BYTES) };
  const ask: TranscriptionAsk = {
    model: ep.model,
    clip: input.clip,
    ...(input.listener.takesPrompt && input.prompt !== undefined && input.prompt !== "" ? { prompt: input.prompt } : {}),
    ...(input.language !== undefined ? { language: input.language } : {}),
    ...(input.listener.keyTerms !== null && input.keyterms !== undefined && input.keyterms.length > 0 ? { keyTerms: { field: input.listener.keyTerms, terms: input.keyterms } } : {}),
  };
  const signal = input.signal !== undefined ? { signal: input.signal } : {};
  let answer: ChatAnswer;
  try {
    if (ep.shape === "json-base64") {
      if (transports.json === undefined) return { ok: false, error: noWay };
      const call = buildJsonBase64(ask);
      const limit = input.maxBodyBytes ?? MAX_UPLOAD_BYTES * 2;
      if (call.body.length > limit) return { ok: false, error: tooLarge(limit) };
      answer = await transports.json({ ...call, ...signal });
    } else {
      if (transports.upload === undefined) return { ok: false, error: noWay };
      const call = buildMultipart(ask, input.boundary ?? makeBoundary());
      if (input.maxBodyBytes !== undefined && call.body.length > input.maxBodyBytes) return { ok: false, error: tooLarge(input.maxBodyBytes) };
      answer = await transports.upload({ ...call, ...signal });
    }
  } catch (e) {
    return { ok: false, error: thrown(e, input.signal) };
  }
  if (answer.status < 200 || answer.status > 299) return { ok: false, error: speechErrorOf(answer.status, answer.body, answer.retryAfter, now()) };
  return readTranscription(answer, input.listener, input.clip);
}

/** A transport's throw as a reason: aborted, a cap, a missing key, or no answer. Its words are never passed on. */
export function thrown(e: unknown, signal: AbortSignal | undefined): SpeechError {
  const kind = typeof e === "object" && e !== null ? (e as { kind?: unknown }).kind : undefined;
  const message = e instanceof Error ? e.message : "";
  if (signal?.aborted === true || kind === "aborted") return { kind: "aborted", words: "Stopped." };
  if (kind === "refused-by-limits" || /for today/u.test(message)) return { kind: "busy", words: "Today's cap for this connection is used up. It resets at midnight." };
  if (/key of .* is missing|no key/u.test(message)) return { kind: "no-key", words: "There is no key for this provider. Add it in Settings." };
  return { kind: "unreachable", words: "The provider could not be reached. Check the connection, or use Apple dictation." };
}
