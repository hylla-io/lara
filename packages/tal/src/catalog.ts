/**
 * What can listen and what can fix, with what each needs, where the audio or text goes, and what it
 * costs. Plain data and pure functions; the owner picks every choice in Settings › Speech.
 * Prices were read from the providers' pages on 2026-12-20; verify before relying on them.
 */

/** How a price is counted. */
export type PriceModel =
  | { readonly per: "free" }
  | { readonly per: "second"; readonly usd: number }
  | { readonly per: "minute"; readonly usd: number }
  | { readonly per: "token"; readonly inputPerMTokUsd: number; readonly outputPerMTokUsd: number }
  /** Billed to a subscription the owner already pays (Claude Code on the Mac): no charge per call. */
  | { readonly per: "subscription" }
  | { readonly per: "unknown" };

/** What a choice is expected to cost before it runs. */
export interface Estimate {
  /** Dollars, or null when the price is unknown. 0 for free and subscription. */
  readonly usd: number | null;
  readonly kind: "free" | "estimate" | "subscription" | "unknown";
  /** One plain line, such as "about $0.0009 for 2 minutes". */
  readonly words: string;
}

/** The two body shapes of POST {base}/audio/transcriptions. */
export type Shape = "multipart" | "json-base64";

/** How a listener takes a list of terms to bias spelling, when it does. */
export interface KeyTermsField {
  /** The multipart field, repeated once per term ("keyterms[]", "keywords[]"); the JSON key drops the "[]". */
  readonly field: string;
}

export type ListenerId = "apple-dictation" | "whisper-large-v3@openrouter" | "parakeet@openrouter" | "gpt-transcribe@openai" | "custom";
export type FixerId = "none" | "chat" | "harness" | "keywords";

export interface ListenerSpec {
  readonly id: ListenerId;
  readonly name: string;
  /** "system": the keyboard's own dictation types the text; "audio": tal records and sends audio. */
  readonly capture: "system" | "audio";
  /** For audio listeners: the endpoint. */
  readonly endpoint?: {
    readonly base: string;
    /** The base's host, matched against a device connection's host. */
    readonly host: string;
    /** The Mac's key name for this host ("openrouter", "openai", or the host for a custom one). */
    readonly keyName: string;
    readonly model: string;
    readonly shape: Shape;
  };
  /** Whether a prompt (the page's terms) is used; a listener that ignores it is not sent one. */
  readonly takesPrompt: boolean;
  readonly keyTerms: KeyTermsField | null;
  readonly needs: string;
  readonly sendsTo: string;
  readonly price: PriceModel;
  /** False only for apple-dictation, which is always offered. */
  readonly removable: boolean;
}

export interface FixerSpec {
  readonly id: FixerId;
  readonly name: string;
  readonly needs: string;
  readonly sendsTo: string;
  readonly price: PriceModel;
}

/** What a custom listener is: any OpenAI-compatible base and model the owner types. */
export interface CustomListener {
  readonly name?: string;
  /** https://host[:port][/prefix] */
  readonly base: string;
  readonly model: string;
  readonly shape: Shape;
  readonly takesPrompt: boolean;
  /** The multipart field for key terms, such as "keyterms[]", or null. */
  readonly keyTermsField: string | null;
  /** The owner's price, when known; absent means unknown. */
  readonly pricePerMinuteUsd?: number;
}

export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
export const OPENAI_BASE = "https://api.openai.com/v1";

export const APPLE_DICTATION: ListenerSpec = {
  id: "apple-dictation",
  name: "Apple dictation",
  capture: "system",
  takesPrompt: false,
  keyTerms: null,
  needs: "Nothing. Use the microphone key on the keyboard.",
  sendsTo: "Apple's dictation writes out your voice, on the device or on Apple's servers as your device's settings say. Lära gets only the text.",
  price: { per: "free" },
  removable: false,
};

export const LISTENERS: readonly ListenerSpec[] = [
  APPLE_DICTATION,
  {
    id: "whisper-large-v3@openrouter",
    name: "Whisper large v3 (OpenRouter)",
    capture: "audio",
    endpoint: { base: OPENROUTER_BASE, host: "openrouter.ai", keyName: "openrouter", model: "openai/whisper-large-v3", shape: "json-base64" },
    takesPrompt: true,
    keyTerms: null,
    needs: "An OpenRouter key, on the Mac or as a connection on this device.",
    sendsTo: "Your recording goes to OpenRouter, which passes it to Together to write it out.",
    price: { per: "second", usd: 0.0000075 },
    removable: true,
  },
  {
    id: "parakeet@openrouter",
    name: "Parakeet TDT 0.6B v3 (OpenRouter)",
    capture: "audio",
    endpoint: { base: OPENROUTER_BASE, host: "openrouter.ai", keyName: "openrouter", model: "nvidia/parakeet-tdt-0.6b-v3", shape: "json-base64" },
    takesPrompt: false,
    keyTerms: null,
    needs: "An OpenRouter key, on the Mac or as a connection on this device. It does not use the page's terms.",
    sendsTo: "Your recording goes to OpenRouter, which passes it to Together to write it out.",
    price: { per: "second", usd: 0.0000166667 },
    removable: true,
  },
  {
    id: "gpt-transcribe@openai",
    name: "GPT Transcribe (OpenAI)",
    capture: "audio",
    endpoint: { base: OPENAI_BASE, host: "api.openai.com", keyName: "openai", model: "gpt-transcribe", shape: "multipart" },
    takesPrompt: true,
    keyTerms: { field: "keywords[]" },
    needs: "An OpenAI key, on the Mac or as a connection on this device.",
    sendsTo: "Your recording goes to OpenAI to be written out.",
    price: { per: "minute", usd: 0.0045 },
    removable: true,
  },
];

/** The host of an https base, or null when it is not one. Browser-safe: no URL parsing beyond a pattern. */
export function hostOf(base: string): string | null {
  const m = /^https:\/\/([a-z0-9.-]+(?::\d{1,5})?)(?:\/[A-Za-z0-9\-._~/]*)?$/u.exec(base.trim().toLowerCase());
  if (m === null || m[1] === undefined) return null;
  return m[1].replace(/:443$/u, "");
}

export function customListener(c: CustomListener): ListenerSpec {
  const host = hostOf(c.base) ?? c.base;
  return {
    id: "custom",
    name: c.name ?? `${c.model} (${host})`,
    capture: "audio",
    endpoint: { base: c.base.replace(/\/+$/u, ""), host, keyName: host, model: c.model, shape: c.shape },
    takesPrompt: c.takesPrompt,
    keyTerms: c.keyTermsField === null ? null : { field: c.keyTermsField },
    needs: `A key for ${host}, on the Mac or as a connection on this device.`,
    sendsTo: `Your recording goes to ${host} to be written out.`,
    price: c.pricePerMinuteUsd === undefined ? { per: "unknown" } : { per: "minute", usd: c.pricePerMinuteUsd },
    removable: true,
  };
}

/** The listener the settings name. */
export function listenerOf(settings: Pick<SpeechSettings, "listener" | "custom">): ListenerSpec {
  if (settings.listener === "custom") {
    if (settings.custom === undefined) throw new Error("a custom listener needs its base and model");
    return customListener(settings.custom);
  }
  const found = LISTENERS.find((l) => l.id === settings.listener);
  if (found === undefined) throw new Error("no such listener");
  return found;
}

/** A chat model's price, as the app's model list gives it. */
export interface TokenPrice {
  readonly inputPerMTokUsd: number;
  readonly outputPerMTokUsd: number;
}

export function fixerOf(id: FixerId, chat?: { readonly model: string; readonly price?: TokenPrice }): FixerSpec {
  switch (id) {
    case "none":
      return { id, name: "No fixing", needs: "Nothing.", sendsTo: "Nothing more is sent.", price: { per: "free" } };
    case "keywords":
      return {
        id,
        name: "The listener's own key terms",
        needs: "A listener that takes key terms, and page context turned on.",
        sendsTo: "The page's terms go with the recording to the same listener; no second call.",
        price: { per: "free" },
      };
    case "harness":
      return {
        id,
        name: "Claude Code on the Mac",
        needs: "The Mac reachable, with Claude Code connected.",
        sendsTo: "The text, and the page's terms if context is on, go to Claude Code on your Mac, which sends them to Anthropic under your subscription.",
        price: { per: "subscription" },
      };
    case "chat": {
      const model = chat?.model ?? "a chat model";
      return {
        id,
        name: `Fix with ${model}`,
        needs: "A chat model through the Mac or this device's connection.",
        sendsTo: `The text, and the page's terms if context is on, go to ${model}.`,
        price: chat?.price === undefined ? { per: "unknown" } : { per: "token", ...chat.price },
      };
    }
  }
}

/** Characters a speaker says in a second, for estimates: about 150 words a minute. */
export const SPOKEN_CHARS_PER_SECOND = 15;
/** The fixer's fixed instructions, in characters, for estimates. */
export const FIX_SYSTEM_CHARS = 1600;

function money(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.000001) return "under $0.000001";
  return "$" + (usd < 0.01 ? String(Number(usd.toPrecision(2))) : usd.toFixed(usd < 1 ? 3 : 2));
}

function about(usd: number): string {
  const m = money(usd);
  return m.startsWith("under") ? m : "about " + m;
}

function span(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} seconds`;
  const m = seconds / 60;
  return Number.isInteger(m) ? `${m} minute${m === 1 ? "" : "s"}` : `${m.toFixed(1)} minutes`;
}

/** What one listener turn of this many seconds costs. contextChars does not change a per-time price. */
export function listenerCost(spec: ListenerSpec, seconds: number): Estimate {
  const p = spec.price;
  switch (p.per) {
    case "free":
      return { usd: 0, kind: "free", words: "free" };
    case "subscription":
      return { usd: 0, kind: "subscription", words: "on your subscription" };
    case "unknown":
      return { usd: null, kind: "unknown", words: "price unknown" };
    case "second":
    case "minute": {
      const usd = p.per === "second" ? p.usd * seconds : (p.usd * seconds) / 60;
      return { usd, kind: "estimate", words: `${about(usd)} for ${span(seconds)}` };
    }
    case "token":
      return { usd: null, kind: "unknown", words: "billed by tokens; price unknown" };
  }
}

/** What fixing the text of this many seconds costs, sending contextChars of page terms with it. */
export function fixerCost(spec: FixerSpec, seconds: number, contextChars: number): Estimate {
  const p = spec.price;
  switch (p.per) {
    case "free":
      return { usd: 0, kind: "free", words: spec.id === "none" ? "nothing" : "no extra call" };
    case "subscription":
      return { usd: 0, kind: "subscription", words: "on your Claude subscription, no charge per call" };
    case "token": {
      const said = seconds * SPOKEN_CHARS_PER_SECOND;
      const inTok = (FIX_SYSTEM_CHARS + contextChars + said) / 4;
      const outTok = (said * 1.3) / 4 + 40;
      const usd = (inTok * p.inputPerMTokUsd + outTok * p.outputPerMTokUsd) / 1_000_000;
      return { usd, kind: "estimate", words: `${about(usd)} a turn` };
    }
    default:
      return { usd: null, kind: "unknown", words: "price unknown" };
  }
}

/** Both parts, as Settings shows beside a choice. */
export function turnCost(listener: ListenerSpec, fixer: FixerSpec, seconds: number, contextChars: number): Estimate {
  const a = listenerCost(listener, seconds);
  const b = fixerCost(fixer, seconds, contextChars);
  if (a.usd === null || b.usd === null) return { usd: null, kind: "unknown", words: `listening: ${a.words}; fixing: ${b.words}` };
  const usd = a.usd + b.usd;
  const kind = a.kind === "estimate" || b.kind === "estimate" ? "estimate" : a.kind === "subscription" || b.kind === "subscription" ? "subscription" : "free";
  return { usd, kind, words: kind === "estimate" ? `${about(usd)} for ${span(seconds)}` : kind === "subscription" ? "no charge per call (subscription)" : "free" };
}

/** What the page knows about where it runs; names and booleans only, never a key. */
export interface SpeechEnv {
  /** The Mac's server answered. */
  readonly macReachable: boolean;
  /** Key names the Mac's server has in its environment ("openrouter", "openai", a custom host). */
  readonly macKeys: readonly string[];
  /** This device's outside connections, from appletHost.connections.list(). */
  readonly deviceConnections: readonly { readonly name: string; readonly host: string }[];
  /** Audio can be recorded here (getUserMedia and MediaRecorder, or a host bridge). */
  readonly audioCapture: boolean;
  /** Claude Code is connected on the Mac. */
  readonly harness: boolean;
  /** Chat models the app's chat client can call now. */
  readonly chatModels: readonly string[];
}

/** Where an audio listener's request goes: the Mac's server with its key, or this device's connection. */
export type Route = { readonly via: "mac" } | { readonly via: "device"; readonly connection: string } | { readonly via: "system" };

export type Availability = { readonly available: true; readonly route: Route } | { readonly available: false; readonly reason: string };

/**
 * Whether a listener works here, and by which route. The Mac is used when it is reachable and has the
 * key; else this device's connection to the same host. The reason says what to do, in plain words.
 */
export function listenerAvailability(spec: ListenerSpec, env: SpeechEnv): Availability {
  if (spec.capture === "system" || spec.endpoint === undefined) return { available: true, route: { via: "system" } };
  if (!env.audioCapture) return { available: false, reason: "Lära cannot record audio here. Use the microphone key on the keyboard (Apple dictation)." };
  const ep = spec.endpoint;
  if (env.macReachable && env.macKeys.includes(ep.keyName)) return { available: true, route: { via: "mac" } };
  const conn = env.deviceConnections.find((c) => c.host === ep.host);
  if (conn !== undefined) return { available: true, route: { via: "device", connection: conn.name } };
  if (env.macReachable) {
    return { available: false, reason: `The Mac has no key for ${ep.host}, and this device has no connection to it. Add the key on the Mac, or a connection to ${ep.host} in Settings › Applets.` };
  }
  return { available: false, reason: `The Mac is not reachable, and this device has no connection to ${ep.host}. Add one in Settings › Applets, or use Apple dictation.` };
}

export function fixerAvailability(spec: FixerSpec, listener: ListenerSpec, env: SpeechEnv, chatModel?: string): { readonly available: true } | { readonly available: false; readonly reason: string } {
  switch (spec.id) {
    case "none":
      return { available: true };
    case "keywords":
      return listener.keyTerms !== null ? { available: true } : { available: false, reason: `${listener.name} does not take key terms.` };
    case "harness":
      if (env.harness && env.macReachable) return { available: true };
      return {
        available: false,
        reason: env.macReachable
          ? "Claude Code is not connected on the Mac. Connect it, or pick a chat model or no fixing."
          : "Claude Code runs on the Mac, and the Mac is not reachable. To fix text from this device, pick a chat model through this device's OpenAI-compatible connection, or no fixing.",
      };
    case "chat":
      if (chatModel === undefined || chatModel === "") return { available: false, reason: "Pick a chat model." };
      return env.chatModels.includes(chatModel) ? { available: true } : { available: false, reason: `${chatModel} cannot be reached from here.` };
  }
}

/** The owner's speech settings. */
export interface SpeechSettings {
  readonly v: 1;
  readonly listener: ListenerId;
  /** Present exactly when listener is "custom". */
  readonly custom?: CustomListener;
  readonly fixer: FixerId;
  /** Present exactly when fixer is "chat". */
  readonly fixerModel?: string;
  /** ISO 639-1 code, such as "sv" or "en"; absent lets the listener detect it. */
  readonly language?: string;
  /** Send the page's terms (names, maths words) with the recording or to the fixer. */
  readonly sendContext: boolean;
  /** A recording stops by itself at this length. */
  readonly maxSeconds: number;
  readonly mode: "push-to-talk" | "tap-to-toggle";
}

/** Only the two choices the brief fixes (Apple dictation, no fixing); the rest is a starting point the owner changes. */
export const DEFAULT_SETTINGS: SpeechSettings = { v: 1, listener: "apple-dictation", fixer: "none", sendContext: false, maxSeconds: 120, mode: "tap-to-toggle" };

/** The longest recording tal allows: the providers' upstream limit is 60 s of work a request (OpenRouter, checked 2026-12-20). */
export const MAX_SECONDS = 600;
export const MIN_SECONDS = 5;

const LISTENER_IDS: readonly string[] = ["apple-dictation", "whisper-large-v3@openrouter", "parakeet@openrouter", "gpt-transcribe@openai", "custom"];
const FIXER_IDS: readonly string[] = ["none", "chat", "harness", "keywords"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const plainLine = (s: unknown, max: number): s is string => typeof s === "string" && s.trim() !== "" && s.length <= max && /^[\x20-\x7e]+$/u.test(s);

function readCustom(raw: unknown, reasons: string[]): CustomListener | undefined {
  if (!isRecord(raw)) {
    reasons.push("A custom listener needs a base and a model.");
    return undefined;
  }
  const before = reasons.length;
  if (typeof raw.base !== "string" || hostOf(raw.base) === null) reasons.push("The custom base must be an https address, such as https://api.example.com/v1.");
  if (!plainLine(raw.model, 200)) reasons.push("The custom model must be one line of at most 200 plain characters.");
  if (raw.shape !== "multipart" && raw.shape !== "json-base64") reasons.push("The custom shape must be multipart or json-base64.");
  if (typeof raw.takesPrompt !== "boolean") reasons.push("Say whether the custom listener takes a prompt.");
  if (raw.keyTermsField !== null && !(typeof raw.keyTermsField === "string" && /^[a-z_]{1,40}(\[\])?$/u.test(raw.keyTermsField))) reasons.push("The key terms field must be a field name such as keyterms[], or none.");
  if (raw.pricePerMinuteUsd !== undefined && !(typeof raw.pricePerMinuteUsd === "number" && Number.isFinite(raw.pricePerMinuteUsd) && raw.pricePerMinuteUsd >= 0 && raw.pricePerMinuteUsd < 10)) {
    reasons.push("The custom price must be dollars a minute, from 0 to 10.");
  }
  if (raw.name !== undefined && !(typeof raw.name === "string" && raw.name.trim() !== "" && raw.name.length <= 80)) reasons.push("The custom name must be 1 to 80 characters.");
  if (reasons.length > before) return undefined;
  return {
    base: (raw.base as string).trim(),
    model: raw.model as string,
    shape: raw.shape as Shape,
    takesPrompt: raw.takesPrompt as boolean,
    keyTermsField: raw.keyTermsField as string | null,
    ...(typeof raw.pricePerMinuteUsd === "number" ? { pricePerMinuteUsd: raw.pricePerMinuteUsd } : {}),
    ...(typeof raw.name === "string" ? { name: raw.name.trim() } : {}),
  };
}

/** Checks stored or sent settings; every reason is a plain sentence. */
export function readSettings(raw: unknown): { readonly ok: true; readonly settings: SpeechSettings } | { readonly ok: false; readonly reasons: readonly string[] } {
  const reasons: string[] = [];
  if (!isRecord(raw)) return { ok: false, reasons: ["The speech settings are not an object."] };
  if (raw.v !== 1) reasons.push("The speech settings are of an unknown version.");
  const listener = raw.listener;
  if (typeof listener !== "string" || !LISTENER_IDS.includes(listener)) reasons.push("Pick a listener from the list.");
  let custom: CustomListener | undefined;
  if (listener === "custom") custom = readCustom(raw.custom, reasons);
  else if (raw.custom !== undefined) reasons.push("Only a custom listener has a base and model.");
  const fixer = raw.fixer;
  if (typeof fixer !== "string" || !FIXER_IDS.includes(fixer)) reasons.push("Pick a way to fix the text, or none.");
  if (fixer === "chat" && !plainLine(raw.fixerModel, 200)) reasons.push("Fixing with a chat model needs the model's id.");
  if (fixer !== "chat" && raw.fixerModel !== undefined) reasons.push("Only chat fixing names a model.");
  if (raw.language !== undefined && !(typeof raw.language === "string" && /^[a-z]{2}$/u.test(raw.language))) reasons.push("The language must be a two-letter code, such as sv or en.");
  if (typeof raw.sendContext !== "boolean") reasons.push("Say whether the page's terms may be sent.");
  if (!(typeof raw.maxSeconds === "number" && Number.isInteger(raw.maxSeconds) && raw.maxSeconds >= MIN_SECONDS && raw.maxSeconds <= MAX_SECONDS)) {
    reasons.push(`The longest recording must be a whole number of seconds from ${MIN_SECONDS} to ${MAX_SECONDS}.`);
  }
  if (raw.mode !== "push-to-talk" && raw.mode !== "tap-to-toggle") reasons.push("The button must be hold to talk or tap to start and stop.");
  if (reasons.length > 0) return { ok: false, reasons };
  const base = { listener: listener as ListenerId, ...(custom !== undefined ? { custom } : {}) };
  const spec = listenerOf(base);
  if (fixer === "keywords") {
    if (spec.keyTerms === null) reasons.push(`${spec.name} does not take key terms; pick another way to fix.`);
    if (raw.sendContext !== true) reasons.push("The listener's key terms come from the page; turn on sending the page's terms.");
  }
  if (spec.capture === "system" && fixer === "keywords") reasons.push("Apple dictation takes no key terms.");
  if (reasons.length > 0) return { ok: false, reasons: [...new Set(reasons)] };
  return {
    ok: true,
    settings: {
      v: 1,
      ...base,
      fixer: fixer as FixerId,
      ...(fixer === "chat" ? { fixerModel: raw.fixerModel as string } : {}),
      ...(typeof raw.language === "string" ? { language: raw.language } : {}),
      sendContext: raw.sendContext as boolean,
      maxSeconds: raw.maxSeconds as number,
      mode: raw.mode as SpeechSettings["mode"],
    },
  };
}
