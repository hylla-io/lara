/**
 * Speech to text: the rule of where Lära may send a voice or its text, and the owner's chat models for fixing a
 * transcript. The page and the server both keep this rule, so a call to any other provider is refused by Lära itself,
 * on the Mac and on a device with the Mac off. Plain data and pure functions; no address of any provider is here (the
 * applet bundle carries none), only host names and OpenRouter's routing names.
 *
 * Allowed: OpenRouter, routed only to its providers wafer, sail-research and together (and google-vertex and
 * google-ai-studio, which only embed); OpenAI directly when a key is set; and Anthropic through Claude Code on the Mac.
 * All are US or European companies.
 */

/**
 * OpenRouter's routing names Lära allows at all (embeddings use the Google two; speech never does). uttag's
 * allowed-providers.ts is the one list; lara-delat does not depend on uttag, so this copy is held equal to it by
 * lara-sida's provider-lists.test.ts.
 */
export const ALLOWED_OPENROUTER_PROVIDERS: readonly string[] = ["wafer", "sail-research", "together", "google-vertex", "google-ai-studio"];
/** The providers a speech fixer's chat model may run on, in this order and no other. */
export const SPEECH_CHAT_PROVIDERS: readonly string[] = ["wafer", "sail-research", "together"];
/**
 * The providers a listener on OpenRouter may run on: Together only (the owner's choice for Whisper and Parakeet). The
 * chat order (wafer, sail-research, together) would apply where those serve the model, but this repository records
 * only Together serving Whisper large v3 and Parakeet TDT (packages/tal catalog.ts and README); Wafer and Sail Research
 * are not recorded as serving either, and that is unverified.
 */
export const SPEECH_LISTEN_PROVIDERS: readonly string[] = ["together"];
/** Hosts a listener or a fixer may be sent to directly. */
export const SPEECH_HOSTS: readonly string[] = ["openrouter.ai", "api.openai.com"];

/** A chat model the owner can pick to fix a transcript, with where it runs and, when known, its price. */
export interface FixerModel {
  readonly id: string;
  readonly name: string;
  /** OpenRouter's routing names, tried in this order and no other. */
  readonly providers: readonly string[];
  /** Dollars per million tokens; absent when not known (the cost after each turn is then the one OpenRouter reports). */
  readonly price?: { readonly inputPerMTokUsd: number; readonly outputPerMTokUsd: number };
}

/** The owner's chosen fixer first: DeepSeek V4.1 Flash on wafer, then sail-research, then together. */
export const FIXER_MODELS: readonly FixerModel[] = [
  { id: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", providers: SPEECH_CHAT_PROVIDERS },
  { id: "qwen/qwen3.8-27b", name: "Qwen 3.8 27B", providers: SPEECH_CHAT_PROVIDERS },
];

export const fixerModel = (id: string | undefined): FixerModel | undefined => FIXER_MODELS.find((m) => m.id === id);

/** The owner's choice (Whisper large v3 on Together through OpenRouter, fixed by DeepSeek V4.1 Flash), in tal's settings shape. */
export const OWNER_SPEECH_DEFAULT = {
  v: 1,
  listener: "whisper-large-v3@openrouter",
  fixer: "chat",
  fixerModel: "deepseek/deepseek-v4.1-flash",
  sendContext: true,
  maxSeconds: 120,
  mode: "tap-to-toggle",
} as const;

/** The refusal when a call would go elsewhere: one plain sentence. */
export const NOT_ALLOWED_WORDS = "Lära sends speech only to OpenRouter (on Together, Wafer or Sail Research), to OpenAI, or to Claude Code on your Mac.";

/** Null when a listener on this host may be used; else why not. A listener on OpenRouter must send the JSON shape, so its routing can be fixed. */
export function listenerRefusal(endpoint: { readonly host: string; readonly shape: string } | undefined): string | null {
  if (endpoint === undefined) return null;
  if (!SPEECH_HOSTS.includes(endpoint.host)) return NOT_ALLOWED_WORDS;
  if (endpoint.host === "openrouter.ai" && endpoint.shape !== "json-base64") return "A listener on OpenRouter must use the JSON shape, so Lära can keep it on Together.";
  return null;
}

/** Null when a fixer's chat model may be used; else why not. Only the models listed here, on their listed providers. */
export function fixerRefusal(model: string | undefined): string | null {
  const m = fixerModel(model);
  if (m === undefined) return "Pick a chat model from the list. " + NOT_ALLOWED_WORDS;
  return m.providers.every((p) => SPEECH_CHAT_PROVIDERS.includes(p)) ? null : NOT_ALLOWED_WORDS;
}

/**
 * A transcription request's JSON body for OpenRouter with its routing fixed: only these providers, no fallbacks.
 * Any routing the body had is replaced. Throws when the body is not a JSON object.
 */
export function routedBody(body: string, providers: readonly string[]): string {
  const value: unknown = JSON.parse(body);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("the request body is not a JSON object");
  if (providers.length === 0 || providers.some((p) => !ALLOWED_OPENROUTER_PROVIDERS.includes(p))) throw new Error(NOT_ALLOWED_WORDS);
  return JSON.stringify({ ...(value as Record<string, unknown>), provider: { only: [...providers], allow_fallbacks: false } });
}

/** The key's name in the Mac's environment for a listener's key name ("openrouter", "openai"); null for any other. */
export function keyVariable(keyName: string): string | null {
  return keyName === "openrouter" ? "OPENROUTER_API_KEY" : keyName === "openai" ? "OPENAI_API_KEY" : null;
}
