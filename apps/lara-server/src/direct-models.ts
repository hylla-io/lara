/**
 * The two direct chat routes: Anthropic's own API and OpenAI's own API, each reached from the Mac with its key
 * (ANTHROPIC_API_KEY, OPENAI_API_KEY) read from the server's environment at the moment of each call: never stored,
 * never logged, never sent to the page. Only the models listed here are offered or taken on these routes, so each
 * has a list price and a known "Let it think" switch. Lära's fixed list of providers (uttag allowed-providers.ts)
 * names Anthropic and OpenAI as the direct companies it may send to; nothing else is reached from here.
 *
 * Facts, each read from the provider's own pages on 2026-12-20:
 * - Anthropic ids, prices and thinking: https://platform.claude.com/docs/en/about-claude/models/overview,
 *   https://platform.claude.com/docs/en/about-claude/pricing,
 *   https://platform.claude.com/docs/en/build-with-claude/thinking, and the 5.6 pages
 *   https://platform.claude.com/docs/en/models/opus-5-6/overview and .../models/sonnet-5-6/overview with their migration
 *   guides (.../models/opus-5-6/migration-guide, .../models/sonnet-5-6/migration-guide): Opus 5.6 and Sonnet 5.6 accept
 *   only adaptive thinking, always on ("disabled" and "between_tools" return a 400; depth is set by effort, and
 *   temperature, top_p and top_k are refused), so neither has a switch. Haiku 5.5 turns thinking off with "disabled",
 *   at effort high or below, its default being medium. claude-opus-5-5 and claude-sonnet-5-5 are still served
 *   (https://platform.claude.com/docs/en/about-claude/model-deprecations: Active), but the owner's rule is the latest
 *   of each kind, so a saved or started old id is read as its successor (DIRECT_SUCCESSORS).
 * - OpenAI ids, prices and reasoning: https://developers.openai.com/api/docs/models,
 *   https://developers.openai.com/api/docs/pricing, https://developers.openai.com/api/docs/guides/reasoning and each
 *   model's page (gpt-6.1-terra and gpt-6-luna list reasoning effort "none"; gpt-6.3-astra and gpt-6.2-sol do not).
 *
 * Neither API reports a cost in its reply, so a call's cost is its tokens at the list price here (withListPrice):
 * the daily caps then count each call at that, never at nothing.
 */
import { anthropicApi, isModelError, type Model, ModelError, openAiCompatible, withUsage } from "uttag";
import { whoWords } from "lara-delat";

export type DirectRoute = "anthropic" | "openai";
export const DIRECT_ROUTES: readonly DirectRoute[] = ["anthropic", "openai"];
export const isDirectRoute = (v: unknown): v is DirectRoute => v === "anthropic" || v === "openai";

/**
 * The provider a direct call's reply is booked under in the ledger: neither API names one, and Claude Code's own
 * replies name theirs ("firstParty"), so a ledger line tells a direct call from a Claude Code one (model-spend.ts).
 */
export const DIRECT_PROVIDERS: Readonly<Record<DirectRoute, string>> = { anthropic: "anthropic-api", openai: "openai-api" };

/** The key each route reads, by name; its value is read only at a call. */
export const DIRECT_KEYS: Readonly<Record<DirectRoute, string>> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
/** Each API's base; a test reaches a fake one through the server's fetch, as OpenRouter's is. */
export const DIRECT_BASE_URLS: Readonly<Record<DirectRoute, string>> = { anthropic: "https://api.anthropic.com/v1", openai: "https://api.openai.com/v1" };

/** A list price per million tokens; over is the price of a request whose input is above upToInputTokens. */
export interface TokenPrice {
  readonly inputPerMTokUsd: number;
  readonly outputPerMTokUsd: number;
  readonly upToInputTokens?: number;
  readonly over?: { readonly inputPerMTokUsd: number; readonly outputPerMTokUsd: number };
}

export interface DirectModel {
  readonly route: DirectRoute;
  readonly id: string;
  readonly name: string;
  /** "switch": "Let it think" can turn thinking off and on; "always": the model always thinks, so there is no switch. */
  readonly think: "switch" | "always";
  /** Anthropic only: what thinking off and on send (the thinking field). */
  readonly thinking?: { readonly off: Readonly<Record<string, unknown>>; readonly on: Readonly<Record<string, unknown>> };
  readonly price: TokenPrice;
}

/** The day the prices and switches above were read from the providers' pages. */
export const DIRECT_CHECKED = "2026-12-21";

const ADAPTIVE = { type: "adaptive" } as const;
export const DIRECT_MODELS: readonly DirectModel[] = [
  { route: "anthropic", id: "claude-opus-5-6", name: "Claude Opus 5.6", think: "always", price: { inputPerMTokUsd: 4, outputPerMTokUsd: 20 } },
  { route: "anthropic", id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", think: "always", price: { inputPerMTokUsd: 2, outputPerMTokUsd: 10 } },
  {
    route: "anthropic", id: "claude-haiku-5-5", name: "Claude Haiku 5.5", think: "switch", thinking: { off: { type: "disabled" }, on: ADAPTIVE },
    price: { inputPerMTokUsd: 0.1, outputPerMTokUsd: 0.5, upToInputTokens: 100_000, over: { inputPerMTokUsd: 0.5, outputPerMTokUsd: 2.5 } },
  },
  { route: "openai", id: "gpt-6.3-astra", name: "GPT-6.3 Astra", think: "always", price: { inputPerMTokUsd: 8, outputPerMTokUsd: 40, upToInputTokens: 272_000, over: { inputPerMTokUsd: 16, outputPerMTokUsd: 60 } } },
  { route: "openai", id: "gpt-6.2-sol", name: "GPT-6.2 Sol", think: "always", price: { inputPerMTokUsd: 2, outputPerMTokUsd: 10, upToInputTokens: 272_000, over: { inputPerMTokUsd: 4, outputPerMTokUsd: 15 } } },
  { route: "openai", id: "gpt-6.1-terra", name: "GPT-6.1 Terra", think: "switch", price: { inputPerMTokUsd: 1, outputPerMTokUsd: 5, upToInputTokens: 272_000, over: { inputPerMTokUsd: 2, outputPerMTokUsd: 7.5 } } },
  { route: "openai", id: "gpt-6-luna", name: "GPT-6 Luna", think: "switch", price: { inputPerMTokUsd: 0.1, outputPerMTokUsd: 0.5, upToInputTokens: 272_000, over: { inputPerMTokUsd: 0.2, outputPerMTokUsd: 0.75 } } },
];

/** An older id still served, by route and id, and the listed model that replaces it ("always the latest of each kind"). */
export const DIRECT_SUCCESSORS: Readonly<Record<string, string>> = {
  "anthropic:claude-opus-5-5": "claude-opus-5-6",
  "anthropic:claude-sonnet-5-5": "claude-sonnet-5-6",
};
/** The id a saved or started choice means now: an old id's successor, any other id as it is. */
export const currentDirectId = (route: string, id: string): string => DIRECT_SUCCESSORS[route + ":" + id] ?? id;

/** The listed model on a route, or undefined. */
export const directModelOf = (route: string, id: string): DirectModel | undefined => DIRECT_MODELS.find((m) => m.route === route && m.id === id);
/** The ids offered on a route, in order. */
export const directIds = (route: DirectRoute): string[] => DIRECT_MODELS.filter((m) => m.route === route).map((m) => m.id);

/** A call's cost at the list price: its tokens, at the higher rate when the input passed the tier. Undefined with no price. */
export function listCost(price: TokenPrice | undefined, usage: { readonly inputTokens: number; readonly outputTokens: number }): number | undefined {
  if (price === undefined) return undefined;
  const p = price.upToInputTokens !== undefined && price.over !== undefined && usage.inputTokens > price.upToInputTokens ? price.over : price;
  return (usage.inputTokens * p.inputPerMTokUsd + usage.outputTokens * p.outputPerMTokUsd) / 1_000_000;
}

/**
 * A model whose answers carry a cost at the list price when the reply reported none, and whose billed failures do too,
 * so a ledger and a cap count it. With no price (undefined) it is the model unchanged: a cap then counts the call at
 * its estimate (uttag's withLimits), never at nothing.
 */
export function withListPrice(model: Model, price: TokenPrice | undefined): Model {
  if (price === undefined) return model;
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(model.maxRequests !== undefined ? { maxRequests: (r) => model.maxRequests!(r) } : {}),
    async complete(request) {
      try {
        const r = await model.complete(request);
        return r.usage.costUsd !== undefined ? r : { ...r, usage: { ...r.usage, costUsd: listCost(price, r.usage)! } };
      } catch (error) {
        if (!isModelError(error) || error.usage === undefined || error.usage.costUsd !== undefined) throw error;
        throw withUsage(error, { ...error.usage, costUsd: listCost(price, error.usage)! });
      }
    },
  };
}

export interface DirectDeps {
  /** Reads an environment variable at the moment it is called. */
  readonly env: (name: string) => string | undefined;
  readonly fetch?: typeof fetch;
}

/** The key, read now; an unset key fails the call before anything is sent, naming the variable only. */
function keyReader(route: DirectRoute, env: DirectDeps["env"]): () => string {
  const name = DIRECT_KEYS[route];
  return () => {
    const key = env(name) ?? "";
    if (key.trim() === "") throw new ModelError({ kind: "unreachable", message: name + " is not set in the server's environment", requests: 0 });
    return key;
  };
}

/**
 * The client for a listed model on a direct route, priced at its list price. Throws for a model not listed here: a
 * direct route takes no other, so a price and a thinking switch are always known.
 */
export function directModel(route: DirectRoute, id: string, deps: DirectDeps): Model {
  const m = directModelOf(route, id);
  if (m === undefined) throw new Error(id + " is not one of the models offered straight to " + (route === "anthropic" ? "Anthropic" : "OpenAI"));
  const apiKey = keyReader(route, deps.env);
  const fetchOpt = deps.fetch !== undefined ? { fetch: deps.fetch } : {};
  const client =
    route === "anthropic"
      ? anthropicApi({ baseUrl: DIRECT_BASE_URLS.anthropic, model: id, apiKey, ...fetchOpt, ...(m.think === "switch" && m.thinking !== undefined ? { thinking: m.thinking } : {}) })
      : openAiCompatible({
          baseUrl: DIRECT_BASE_URLS.openai,
          model: id,
          apiKey,
          ...fetchOpt,
          // Reasoning models: the token cap goes in max_completion_tokens and no temperature is sent.
          maxTokensField: "max_completion_tokens",
          sendTemperature: false,
          reasoningControl: m.think === "switch" ? "openai-effort" : "none",
        });
  const priced = withListPrice(client, m.price);
  return {
    ...(priced.id !== undefined ? { id: priced.id } : {}),
    ...(priced.maxRequests !== undefined ? { maxRequests: (r) => priced.maxRequests!(r) } : {}),
    complete: async (request) => {
      let r;
      try {
        r = await priced.complete(request);
      } catch (error) {
        // A direct API bills only what it reports: a failure that reported nothing used nothing, and is booked at $0.
        if (isModelError(error) && error.usage === undefined) throw withUsage(error, { inputTokens: 0, outputTokens: 0, costUsd: 0 });
        throw error;
      }
      return r.provider !== undefined ? r : { ...r, provider: DIRECT_PROVIDERS[route] };
    },
  };
}

/** Whether "Let it think" applies to a chat choice: every OpenRouter model is told; a direct model only when it has a switch. */
export function thinkable(route: string, model: string | null): boolean {
  if (route === "openrouter") return true;
  if (!isDirectRoute(route) || model === null) return false;
  return directModelOf(route, model)?.think === "switch";
}

/** Where a direct model runs, in words: "Claude Opus 5.6, straight to Anthropic". */
export function directWho(route: DirectRoute, id: string): string {
  return whoWords(route, directModelOf(route, id)?.name ?? id);
}
