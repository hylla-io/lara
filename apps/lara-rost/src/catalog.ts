/**
 * Every voice the chooser can offer, grouped by where it runs, with its price for one explainer.
 * Prices are from each provider's own pages, read 2026-12-18.
 */
import { OPENAI_KEY_VAR } from "./openai.ts";
import { OPENROUTER_KEY_VAR } from "./openrouter.ts";
import type { MacVoice } from "./say.ts";
import type { AudioFormat } from "./types.ts";

export type ProviderId = "mac" | "openai" | "openrouter";

/** A three-minute explainer is about 2,700 characters at a calm speaking pace. */
export const EXPLAINER_CHARS = 2700;

export interface PaidModel {
  readonly provider: Exclude<ProviderId, "mac">;
  readonly model: string;
  readonly label: string;
  /** Dollars per million characters; when not published per character, a cautious upper guess. */
  readonly usdPerMillionChars: number;
  readonly priceKnown: boolean;
  readonly voices: readonly { readonly name: string; readonly language: string }[];
  readonly note: string;
  /** Ask the provider for word timings; true only where the serving endpoint returns them. */
  readonly wordTimings: boolean;
}

const OPENAI_ALL = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse", "marin", "cedar"];
const OPENAI_TTS1 = ["alloy", "ash", "coral", "echo", "fable", "onyx", "nova", "sage", "shimmer"];
const KOKORO_US = ["af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky", "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam", "am_michael", "am_onyx", "am_puck", "am_santa"];
const KOKORO_GB = ["bf_alice", "bf_emma", "bf_isabella", "bf_lily", "bm_daniel", "bm_fable", "bm_george", "bm_lewis"];
const QWEN = ["vivian", "serena", "uncle_fu", "dylan", "eric", "ryan", "aiden", "ono_anna", "sohee"];

const en = (language: string) => (name: string) => ({ name, language });

export const PAID_MODELS: readonly PaidModel[] = [
  {
    provider: "openai",
    model: "gpt-4o-mini-tts",
    label: "OpenAI gpt-4o-mini-tts",
    // Billed by tokens, and the tokens per minute are not published: $30 per million characters is a cautious guess.
    usdPerMillionChars: 30,
    priceKnown: false,
    voices: OPENAI_ALL.map(en("en")),
    note: "OpenAI recommends marin and cedar. Shuts down 6 January 2027.",
    wordTimings: false,
  },
  {
    provider: "openai",
    model: "tts-1-hd",
    label: "OpenAI tts-1-hd",
    usdPerMillionChars: 30,
    priceKnown: true,
    voices: OPENAI_TTS1.map(en("en")),
    note: "Shuts down 6 January 2027.",
    wordTimings: false,
  },
  {
    provider: "openai",
    model: "tts-1",
    label: "OpenAI tts-1",
    usdPerMillionChars: 15,
    priceKnown: true,
    voices: OPENAI_TTS1.map(en("en")),
    note: "Shuts down 6 January 2027.",
    wordTimings: false,
  },
  {
    provider: "openrouter",
    model: "hexgrad/kokoro-82m",
    label: "Kokoro 82M, served by Together",
    usdPerMillionChars: 4,
    priceKnown: true,
    voices: [...KOKORO_US.map(en("en_US")), ...KOKORO_GB.map(en("en_GB"))],
    note: "Open model (Apache-2.0). af_heart is its best graded voice.",
    // Together's Kokoro endpoint does not return word timings (only DeepInfra's does, and it is never used).
    wordTimings: false,
  },
  {
    provider: "openrouter",
    model: "qwen/qwen3-tts-1.7b",
    label: "Qwen3-TTS, served by Together",
    usdPerMillionChars: 20,
    priceKnown: true,
    voices: QWEN.map(en("mixed")),
    note: "Nine voices, several languages.",
    wordTimings: false,
  },
];

export interface VoiceInfo {
  /** "mac:<name>", "openai:<model>:<voice>" or "openrouter:<model>:<voice>". */
  readonly id: string;
  readonly provider: ProviderId;
  readonly name: string;
  readonly model: string | null;
  readonly modelLabel: string;
  readonly language: string;
  readonly available: boolean;
  /** Dollars for one three-minute explainer; 0 when free. */
  readonly usdPerExplainer: number;
  readonly priceKnown: boolean;
}

export interface VoiceGroup {
  readonly provider: ProviderId;
  readonly title: string;
  /** Where the voice runs and where the text goes, in plain words. */
  readonly where: string;
  readonly available: boolean;
  /** The NAME of the environment variable that would make this group available. */
  readonly missingKey: string | null;
  readonly voices: readonly VoiceInfo[];
}

export const KEY_VARS: Readonly<Record<Exclude<ProviderId, "mac">, string>> = {
  openai: OPENAI_KEY_VAR,
  openrouter: OPENROUTER_KEY_VAR,
};

export const DEFAULT_FORMAT: Readonly<Record<ProviderId, AudioFormat>> = {
  mac: "m4a",
  openai: "mp3",
  openrouter: "mp3",
};

export function usdPerExplainer(usdPerMillionChars: number): number {
  return (EXPLAINER_CHARS * usdPerMillionChars) / 1_000_000;
}

export type ParsedVoiceId =
  | { readonly provider: "mac"; readonly voice: string }
  | { readonly provider: "openai" | "openrouter"; readonly model: string; readonly voice: string };

export function voiceId(provider: ProviderId, voice: string, model?: string): string {
  return model === undefined ? `${provider}:${voice}` : `${provider}:${model}:${voice}`;
}

export function parseVoiceId(id: string): ParsedVoiceId | null {
  const first = id.indexOf(":");
  if (first <= 0) return null;
  const provider = id.slice(0, first);
  const rest = id.slice(first + 1);
  if (provider === "mac") return rest === "" ? null : { provider, voice: rest };
  if (provider !== "openai" && provider !== "openrouter") return null;
  const last = rest.lastIndexOf(":");
  if (last <= 0 || last === rest.length - 1) return null;
  return { provider, model: rest.slice(0, last), voice: rest.slice(last + 1) };
}

/**
 * A voice's name as a person reads it, from its id: Kokoro's ids are <accent><gender>_<name>, so
 * "openrouter:hexgrad/kokoro-82m:af_heart" is "Heart"; other ids are words ("uncle_fu" is "Uncle Fu",
 * "marin" is "Marin"). The Mac's own voices keep the names the Mac gives them. The id itself stays in data and logs.
 */
export function voiceLabel(id: string): string {
  const parsed = parseVoiceId(id);
  if (parsed === null) return id;
  if (parsed.provider === "mac") return parsed.voice;
  const kokoro = /^[a-z][fm]_(.+)$/.exec(parsed.voice);
  const words = (parsed.model.includes("kokoro") && kokoro !== null ? kokoro[1]! : parsed.voice).split("_").filter((w) => w !== "");
  return words.length === 0 ? parsed.voice : words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** English first, then the rest, each by name; the Mac has many voices in other languages. */
function macOrder(a: MacVoice, b: MacVoice): number {
  const ae = a.locale.startsWith("en_") ? 0 : 1;
  const be = b.locale.startsWith("en_") ? 0 : 1;
  return ae - be || a.locale.localeCompare(b.locale) || a.name.localeCompare(b.name);
}

/** hasKey is asked per provider, at call time, by variable name only. */
export function buildCatalog(macVoices: readonly MacVoice[], hasKey: (variable: string) => boolean): VoiceGroup[] {
  const mac: VoiceGroup = {
    provider: "mac",
    title: "On this Mac",
    where: "Free. Made by the Mac's own say program; nothing leaves the Mac.",
    available: macVoices.length > 0,
    missingKey: null,
    voices: [...macVoices].sort(macOrder).map((v) => ({
      id: voiceId("mac", v.name),
      provider: "mac",
      name: v.name,
      model: null,
      modelLabel: "macOS say",
      language: v.locale,
      available: true,
      usdPerExplainer: 0,
      priceKnown: true,
    })),
  };
  const paid = (provider: Exclude<ProviderId, "mac">, title: string, where: string): VoiceGroup => {
    const variable = KEY_VARS[provider];
    const available = hasKey(variable);
    return {
      provider,
      title,
      where,
      available,
      missingKey: available ? null : variable,
      voices: PAID_MODELS.filter((m) => m.provider === provider).flatMap((m) =>
        m.voices.map((v) => ({
          id: voiceId(provider, v.name, m.model),
          provider,
          name: v.name,
          model: m.model,
          modelLabel: m.label,
          language: v.language,
          available,
          usdPerExplainer: usdPerExplainer(m.usdPerMillionChars),
          priceKnown: m.priceKnown,
        })),
      ),
    };
  };
  return [
    mac,
    paid("openai", "OpenAI", "Paid. The text is sent to OpenAI."),
    paid("openrouter", "OpenRouter, served by Together", "Paid. The text is sent to OpenRouter and from there only to Together; no other provider."),
  ];
}

/** A voice the reader ranked first, with what to know before choosing it. */
export interface Recommended {
  readonly voice: VoiceInfo;
  /** Where the text goes, in plain words. */
  readonly leaves: string;
  readonly note: string;
}

export const OPENAI_SHUTDOWN_NOTE = "OpenAI has announced that its speech models, gpt-4o-mini-tts included, shut down on 6 January 2027.";

export const LEAVES: Readonly<Record<ProviderId, string>> = {
  mac: "Nothing leaves the Mac.",
  openai: "The text goes to OpenAI.",
  openrouter: "The text goes to OpenRouter and from there only to Together.",
};

/** The reader's ranking: these come first on the chooser page, in this order. */
const RANKED: readonly { readonly id: string; readonly note: string }[] = [
  { id: "openrouter:hexgrad/kokoro-82m:af_heart", note: "Kokoro's best graded voice; warm US English." },
  { id: "openrouter:hexgrad/kokoro-82m:bm_george", note: "Kokoro, calm British English." },
  { id: "openai:gpt-4o-mini-tts:marin", note: `OpenAI's own pick. ${OPENAI_SHUTDOWN_NOTE}` },
  { id: "openai:gpt-4o-mini-tts:cedar", note: `OpenAI's own pick. ${OPENAI_SHUTDOWN_NOTE}` },
  { id: "openrouter:qwen/qwen3-tts-1.7b:ryan", note: "Qwen3-TTS, English." },
  { id: "openrouter:qwen/qwen3-tts-1.7b:serena", note: "Qwen3-TTS, reads several languages." },
  { id: "mac:Samantha", note: "The Mac's own voice; free." },
];

/** A Mac voice may carry its language in its name, such as "Samantha (English (US))". */
function findRanked(groups: readonly VoiceGroup[], id: string): VoiceInfo | undefined {
  const exact = findVoice(groups, id);
  if (exact !== undefined || !id.startsWith("mac:")) return exact;
  const name = id.slice("mac:".length);
  return groups.find((g) => g.provider === "mac")?.voices.find((v) => v.name.startsWith(name + " (") && !ENHANCED.test(v.name));
}

const ENHANCED = /\((Enhanced|Premium)\)/;

/** The ranked voices this catalog has, then the Mac's enhanced and premium English voices. */
export function recommendedVoices(groups: readonly VoiceGroup[]): Recommended[] {
  const out: Recommended[] = [];
  for (const r of RANKED) {
    const voice = findRanked(groups, r.id);
    if (voice !== undefined) out.push({ voice, leaves: LEAVES[voice.provider], note: r.note });
  }
  const mac = groups.find((g) => g.provider === "mac")?.voices ?? [];
  for (const voice of mac) {
    if (ENHANCED.test(voice.name) && voice.language.startsWith("en_")) {
      out.push({ voice, leaves: LEAVES.mac, note: "An enhanced voice on this Mac; free." });
    }
  }
  return out;
}

/**
 * Display words only (no logic reads them): what a person sees for a model, an accent, a price and a missing key.
 * The ids, slugs and variable names stay in data and logs.
 */
export function modelName(provider: ProviderId, model: string | null): string {
  if (provider === "mac") return "Mac voice";
  if (model === null) return provider === "openai" ? "OpenAI" : "OpenRouter";
  if (model.includes("kokoro")) return "Kokoro";
  if (model.includes("qwen3-tts")) return "Qwen3 TTS";
  if (model === "tts-1-hd") return "OpenAI HD";
  if (model === "tts-1") return "OpenAI basic";
  return "OpenAI";
}

const ACCENTS: Readonly<Record<string, string>> = {
  en: "US English",
  en_us: "US English",
  en_gb: "UK English",
  en_au: "Australian English",
  en_ie: "Irish English",
  en_in: "Indian English",
  en_za: "South African English",
  en_scotland: "Scottish English",
  mixed: "Many languages",
};

/** "en_GB" is "UK English"; another locale is its language in English words ("fr_FR" is "French (France)"). */
export function accentName(language: string): string {
  const key = language.toLowerCase().replace("-", "_");
  const known = ACCENTS[key];
  if (known !== undefined) return known;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(language.replace("_", "-")) ?? language;
  } catch {
    return language;
  }
}

/** A price in plain words: "Free", "under a cent", or "about $0.05". Exact figures live in receipts and logs. */
export function priceWords(usd: number): string {
  if (usd <= 0) return "Free";
  if (usd < 0.01) return "under a cent";
  return "about $" + usd.toFixed(2);
}

/** What a voice needs before it can speak, in words: "Needs an OpenAI key on the Mac". */
export function keyNeed(provider: Exclude<ProviderId, "mac">): string {
  return provider === "openai" ? "Needs an OpenAI key on the Mac" : "Needs an OpenRouter key on the Mac";
}

export function findVoice(groups: readonly VoiceGroup[], id: string): VoiceInfo | undefined {
  for (const g of groups) for (const v of g.voices) if (v.id === id) return v;
  return undefined;
}
