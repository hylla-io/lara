import { ModelError } from "./errors.ts";
import { type Embedder, openAiEmbedder, type OpenAiEmbedderOptions } from "./embed.ts";
import { openAiCompatible, type OpenAiCompatibleOptions } from "./openai.ts";
import type { Model } from "./types.ts";

/** The variables fromEnv looks for, in this order. */
export const ENV_KEYS = ["OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"] as const;
export type EnvKey = (typeof ENV_KEYS)[number];

/** Extra settings for one model; the model name is always the caller's. */
export type EnvModelOptions = Pick<OpenAiCompatibleOptions, "allowedProviders" | "headers" | "structuredOutput" | "sendTemperature">;

/** Extra settings for one embedder; the model name is always the caller's. */
export type EnvEmbedderOptions = Pick<OpenAiEmbedderOptions, "allowedProviders" | "headers" | "maxBatchItems" | "maxBatchChars">;

export interface FromEnv {
  /** The names of the key variables that are set and not empty. Never their values. */
  readonly found: readonly EnvKey[];
  /** Present only when OPENROUTER_API_KEY is set. */
  readonly openRouter?: (model: string, options?: EnvModelOptions) => Model;
  /** Present only when OPENAI_API_KEY is set. */
  readonly openAi?: (model: string, options?: EnvModelOptions) => Model;
  /**
   * Present only when ANTHROPIC_API_KEY is set. Uses Anthropic's OpenAI-compatible
   * endpoint, which Anthropic describes as for testing and comparison. Its replies name
   * no provider and no cost.
   */
  readonly anthropic?: (model: string, options?: EnvModelOptions) => Model;
  /** Present only when OPENROUTER_API_KEY is set: OpenRouter's /embeddings endpoint. */
  readonly openRouterEmbedder?: (model: string, options?: EnvEmbedderOptions) => Embedder;
  /** Present only when OPENAI_API_KEY is set: OpenAI's /embeddings endpoint. Anthropic has no embeddings endpoint. */
  readonly openAiEmbedder?: (model: string, options?: EnvEmbedderOptions) => Embedder;
}

const BASE_URLS: Readonly<Record<EnvKey, string>> = {
  OPENROUTER_API_KEY: "https://openrouter.ai/api/v1",
  OPENAI_API_KEY: "https://api.openai.com/v1",
  ANTHROPIC_API_KEY: "https://api.anthropic.com/v1",
};

/**
 * Builds model connections from the keys present in env. The key is read from env at
 * each call, so it is never copied into a model, a log or an error.
 */
export function fromEnv(input: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
}): FromEnv {
  const { env } = input;
  const found = ENV_KEYS.filter((name) => isSet(env[name]));
  const maker = (name: EnvKey) =>
    found.includes(name)
      ? (model: string, options: EnvModelOptions = {}): Model => {
          if (model.trim() === "") throw new Error(`fromEnv: a model name is required for ${name}`);
          return openAiCompatible({
            ...options,
            baseUrl: BASE_URLS[name],
            model,
            apiKey: () => readKey(env, name),
            ...(input.fetch !== undefined ? { fetch: input.fetch } : {}),
          });
        }
      : undefined;
  const embedderMaker = (name: EnvKey) =>
    found.includes(name)
      ? (model: string, options: EnvEmbedderOptions = {}): Embedder => {
          if (model.trim() === "") throw new Error(`fromEnv: a model name is required for ${name}`);
          return openAiEmbedder({
            ...options,
            baseUrl: BASE_URLS[name],
            model,
            apiKey: () => readKey(env, name),
            ...(input.fetch !== undefined ? { fetch: input.fetch } : {}),
          });
        }
      : undefined;
  const openRouterEmbedder = embedderMaker("OPENROUTER_API_KEY");
  const openAiEmbedderMade = embedderMaker("OPENAI_API_KEY");
  const openRouter = maker("OPENROUTER_API_KEY");
  const openAi = maker("OPENAI_API_KEY");
  const anthropic = maker("ANTHROPIC_API_KEY");
  return {
    found,
    ...(openRouter !== undefined ? { openRouter } : {}),
    ...(openAi !== undefined ? { openAi } : {}),
    ...(anthropic !== undefined ? { anthropic } : {}),
    ...(openRouterEmbedder !== undefined ? { openRouterEmbedder } : {}),
    ...(openAiEmbedderMade !== undefined ? { openAiEmbedder: openAiEmbedderMade } : {}),
  };
}

function isSet(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

function readKey(env: Readonly<Record<string, string | undefined>>, name: EnvKey): string {
  const value = env[name];
  if (!isSet(value)) throw new ModelError({ kind: "unreachable", message: `${name} is no longer set` });
  return value;
}
