/**
 * Where a turn's recording and words go: to the Mac (POST /api/speech/transcribe and /fix, the Mac holding the key),
 * or with the Mac off, through this device's connection in Zephium (appletHost.connections, the key staying in
 * Zephium). Both keep Lära's provider rule: OpenRouter only on Together for listening and on wafer, sail-research
 * and together for fixing, OpenAI directly, nothing else.
 *
 * Through a connection (BRIDGE.md, connections.request): an OpenRouter listener sends tal's JSON base64 shape through
 * uttag's connection transport, at most 13 MiB; OpenAI's multipart shape goes through tal's connectionUpload with a
 * Uint8Array body. The fixer is uttag's OpenAI-compatible client over the same connection, counted against Lära's own
 * daily token limit on this device, as the Mac-off tutor is.
 */
import {
  type AudioClip,
  CONNECTION_BODY_BYTES,
  type ConnectionUploadHost,
  connectionUpload,
  type FixOutcome,
  type ListenerSpec,
  type PageTerms,
  type PriceModel,
  runFix,
  type SpeechSettings,
  type TranscribeResult,
  toBase64,
  transcribe,
  type Transport as TalTransport,
} from "tal";
import { connectionTransport, type ConnectionHost, openAiChat, type StreamEvents, withDayTokens, withReasoning } from "uttag/core";
import { NOT_ALLOWED_WORDS, routedBody, SPEECH_LISTEN_PROVIDERS, type FixerModel } from "lara-delat";
import { APP_TITLE, KV_USAGE, localDay, readUsage } from "./device-settings.ts";
import { API_SPEECH_FIX, API_SPEECH_TRANSCRIBE } from "./speech-data.ts";

/** One turn's two calls. */
export interface SpeechCalls {
  transcribe(clip: AudioClip, signal: AbortSignal): Promise<TranscribeResult>;
  fix(raw: string, signal: AbortSignal): Promise<FixOutcome>;
}

/** What the page's server call gives back: a status (null: no answer) and the JSON body. */
export interface Answer {
  readonly status: number | null;
  readonly body: unknown;
}

export interface MacDeps {
  /** POSTs to the Mac: a form in a browser, JSON inside Zephium (the host carries text only). */
  readonly post: (path: string, body: { readonly form: FormData } | { readonly json: string }) => Promise<Answer>;
  /** Inside Zephium: JSON with the audio as base64. */
  readonly inApplet: boolean;
  readonly terms: () => PageTerms;
  /** This device's own settings ("Only on this device"), sent with each call; null or left out: the Mac's. */
  readonly own?: () => SpeechSettings | null;
}

export const MAC_AWAY = "Lära on your Mac is not answering. Try again, or use Apple dictation.";

const failed = (words: string): TranscribeResult => ({ ok: false, error: { kind: "unreachable", words } });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The Mac's answer as tal's result; anything else as a plain reason. */
export function readTranscribed(a: Answer): TranscribeResult {
  if (a.status === null) return failed(MAC_AWAY);
  const b = a.body;
  if (a.status === 200 && isObj(b) && b.ok === true && typeof b.text === "string" && isObj(b.cost)) return b as unknown as TranscribeResult;
  if (a.status === 200 && isObj(b) && b.ok === false && isObj(b.error) && typeof b.error.words === "string") return b as unknown as TranscribeResult;
  const message = isObj(b) && typeof b.message === "string" ? b.message : "";
  if (a.status === 413) return { ok: false, error: { kind: "too-long", words: "The recording is too large to send. Keep it shorter." } };
  return failed(message !== "" ? "Lära on your Mac turned the recording down: " + message : "Lära on your Mac could not take the recording.");
}

export function readFixed(a: Answer, raw: string): FixOutcome {
  const b = a.body;
  if (a.status === 200 && isObj(b) && typeof b.text === "string" && Array.isArray(b.changes) && (b.result === "fixed" || b.result === "kept" || b.result === "failed") && isObj(b.cost)) return b as unknown as FixOutcome;
  return { text: raw, changes: [], result: "failed", reason: a.status === null ? "the Mac is not answering" : "the Mac could not fix it", cost: { usd: 0, kind: "free" } };
}

/** The calls through the Mac. */
export function macCalls(deps: MacDeps): SpeechCalls {
  return {
    async transcribe(clip) {
      const terms = deps.terms().keyterms;
      const own = deps.own?.() ?? null;
      if (deps.inApplet) {
        const json = JSON.stringify({ audio: toBase64(clip.bytes), mediaType: clip.mediaType, seconds: clip.seconds, ...(terms.length > 0 ? { terms } : {}), ...(own !== null ? { settings: own } : {}) });
        return readTranscribed(await deps.post(API_SPEECH_TRANSCRIBE, { json }));
      }
      const form = new FormData();
      form.set("file", new Blob([clip.bytes as Uint8Array<ArrayBuffer>], { type: clip.mediaType }), "speech");
      form.set("seconds", String(clip.seconds));
      if (terms.length > 0) form.set("terms", JSON.stringify(terms));
      if (own !== null) form.set("settings", JSON.stringify(own));
      return readTranscribed(await deps.post(API_SPEECH_TRANSCRIBE, { form }));
    },
    async fix(raw) {
      const terms = deps.terms().keyterms;
      const own = deps.own?.() ?? null;
      return readFixed(await deps.post(API_SPEECH_FIX, { json: JSON.stringify({ raw, ...(terms.length > 0 ? { terms } : {}), ...(own !== null ? { settings: own } : {}) }) }), raw);
    },
  };
}

/** The part of appletHost.connections speech uses: text bodies (uttag) and byte bodies (tal). */
export type SpeechConnections = ConnectionHost & ConnectionUploadHost;

export interface DeviceDeps {
  readonly host: SpeechConnections;
  readonly events: StreamEvents;
  readonly connection: string;
  readonly listener: ListenerSpec;
  readonly fixer: FixerModel | null;
  readonly fixPrice: PriceModel;
  readonly language?: string;
  readonly terms: () => PageTerms;
  /** This device's kv, for Lära's own token limit with the Mac off. */
  readonly kv: { get(key: string): Promise<unknown>; set(key: string, value: never): Promise<void> };
  readonly capTokens: () => number;
  readonly now?: () => number;
}

/** The calls through this device's connection. */
export function deviceCalls(deps: DeviceDeps): SpeechCalls {
  const now = deps.now ?? (() => Date.now());
  const plain = connectionTransport({ host: deps.host, events: deps.events, connection: deps.connection });
  const ep = deps.listener.endpoint;
  // OpenRouter is kept on Together, with no fallbacks, whatever the body held.
  const routed: TalTransport = async (call) => plain({ ...call, body: ep?.host === "openrouter.ai" ? routedBody(call.body, SPEECH_LISTEN_PROVIDERS) : call.body });
  return {
    async transcribe(clip, signal) {
      if (ep === undefined) return { ok: false, error: { kind: "refused", words: "Apple dictation takes no recording." } };
      if (ep.host !== "openrouter.ai" && ep.host !== "api.openai.com") return { ok: false, error: { kind: "refused", words: NOT_ALLOWED_WORDS } };
      const t = deps.terms();
      return transcribe(
        {
          listener: deps.listener,
          clip,
          ...(t.prompt !== "" ? { prompt: t.prompt, keyterms: t.keyterms } : {}),
          ...(deps.language !== undefined ? { language: deps.language } : {}),
          maxBodyBytes: CONNECTION_BODY_BYTES,
          signal,
          now,
        },
        { json: routed, upload: connectionUpload(deps.host, deps.connection) },
      );
    },
    async fix(raw, signal) {
      const m = deps.fixer;
      if (m === null) return { text: raw, changes: [], result: "failed", reason: "no chat model", cost: { usd: 0, kind: "free" } };
      // OpenRouter's routing: the fixer's providers in order and no other (openRouter: Lära's allowed list checked); thinking off.
      const chat = withDayTokens(withReasoning(openAiChat({ transport: plain, model: m.id, providerOrder: m.providers, headers: { "x-title": APP_TITLE }, openRouter: true }), "off"), {
        read: async () => readUsage(await deps.kv.get(KV_USAGE).catch(() => null)),
        write: (count) => deps.kv.set(KV_USAGE, count as never),
        cap: deps.capTokens,
        today: () => localDay(now()),
      });
      return runFix(chat, { raw, terms: deps.terms().terms.map((x) => x.text), ...(deps.language !== undefined ? { language: deps.language } : {}) }, deps.fixPrice, { signal });
    },
  };
}
