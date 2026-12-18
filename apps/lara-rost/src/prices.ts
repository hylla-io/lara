/**
 * What each paid voice costs, as data: dollars per million characters, where the figure came from, the day it was
 * reported, and whether it is unverified (not read from the provider's own price list by this code). Nothing is
 * fetched at build time or at start. refreshOpenRouterPrices reads OpenRouter's public model list, and only when a
 * person asks for it.
 */
import { PAID_MODELS, type ProviderId } from "./catalog.ts";
import type { Clock } from "./edges.ts";

export interface PriceBasis {
  /** Dollars per million characters sent. */
  readonly usdPerMillionChars: number;
  /** Where the figure came from, in plain words. */
  readonly source: string;
  /** The day the figure was reported, such as "2026-12-18". */
  readonly reported: string;
  /** True when this code did not read the figure from the provider's own price list. */
  readonly unverified: boolean;
  readonly note: string;
}

/** Keyed by "<provider>:<model>", such as "openrouter:hexgrad/kokoro-82m". */
export type PriceTable = Readonly<Record<string, PriceBasis>>;

export const priceKey = (provider: Exclude<ProviderId, "mac">, model: string): string => `${provider}:${model}`;

export const PRICES_REPORTED = "2026-12-18";
const UNVERIFIED = `reported ${PRICES_REPORTED}, unverified by this code`;

/** The figures an earlier reader reported, each marked unverified: this code has not read them from the provider. */
export const DEFAULT_PRICES: PriceTable = {
  "openrouter:hexgrad/kokoro-82m": {
    usdPerMillionChars: 4,
    source: "OpenRouter's page for Kokoro 82M, served by Together (as reported by a reader)",
    reported: PRICES_REPORTED,
    unverified: true,
    note: `About $4 per million characters; ${UNVERIFIED}.`,
  },
  "openrouter:qwen/qwen3-tts-1.7b": {
    usdPerMillionChars: 20,
    source: "OpenRouter's page for Qwen3-TTS, served by Together (as reported by a reader)",
    reported: PRICES_REPORTED,
    unverified: true,
    note: `About $20 per million characters; ${UNVERIFIED}.`,
  },
  "openai:tts-1": {
    usdPerMillionChars: 15,
    source: "OpenAI's pricing page (as reported by a reader)",
    reported: PRICES_REPORTED,
    unverified: true,
    note: `$15 per million characters; ${UNVERIFIED}.`,
  },
  "openai:tts-1-hd": {
    usdPerMillionChars: 30,
    source: "OpenAI's pricing page (as reported by a reader)",
    reported: PRICES_REPORTED,
    unverified: true,
    note: `$30 per million characters; ${UNVERIFIED}.`,
  },
  "openai:gpt-4o-mini-tts": {
    usdPerMillionChars: 30,
    source: "OpenAI's pricing page (as reported by a reader); billed per token, not per character",
    reported: PRICES_REPORTED,
    unverified: true,
    note: `Billed per token, and the tokens per character are not published: $30 per million characters is a cautious guess; ${UNVERIFIED}.`,
  },
};

export function priceFor(table: PriceTable, provider: ProviderId, model: string | null): PriceBasis | null {
  if (provider === "mac" || model === null) return null;
  return table[priceKey(provider, model)] ?? null;
}

/** A cautious estimate, rounded up to a hundredth of a cent, so the shown figure is never below the real estimate. */
export function estimateUsd(characters: number, usdPerMillionChars: number): number {
  const tenThousandths = (characters * usdPerMillionChars) / 100;
  if (!(tenThousandths > 0)) return 0;
  return Math.ceil(tenThousandths - 1e-9) / 10_000;
}

export const usdText = (usd: number): string => `$${usd.toFixed(4)}`;

/** OpenRouter's public list of models; it needs no key. */
export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

/** A plain GET, injected so tests pass a fake and nothing reaches the network by accident. */
export type GetFn = (url: string) => Promise<Response>;

export interface PriceRefresh {
  readonly prices: PriceTable;
  /** Models whose price was read from the list. */
  readonly updated: readonly string[];
  /** Models left as they were, each with why. */
  readonly unchanged: readonly { readonly model: string; readonly reason: string }[];
}

/**
 * Reads OpenRouter's public model list and takes, for each OpenRouter speech model in the table, a price the list
 * gives per character. A model the list does not hold, or prices by another unit, keeps its old figure and is named
 * in unchanged. Only on a person's request: never at start, never in a test with a real fetch.
 */
export async function refreshOpenRouterPrices(get: GetFn, table: PriceTable, clock: Clock): Promise<PriceRefresh> {
  const response = await get(OPENROUTER_MODELS_URL);
  if (!response.ok) throw new Error(`lara-rost: OpenRouter's model list answered ${response.status}`);
  const body = (await response.json()) as { data?: unknown };
  const list = Array.isArray(body.data) ? (body.data as unknown[]) : [];
  const day = clock().toISOString().slice(0, 10);
  const next: Record<string, PriceBasis> = { ...table };
  const updated: string[] = [];
  const unchanged: { model: string; reason: string }[] = [];
  for (const m of PAID_MODELS.filter((p) => p.provider === "openrouter")) {
    const key = priceKey("openrouter", m.model);
    const entry = list.find((e) => typeof e === "object" && e !== null && (e as { id?: unknown }).id === m.model) as
      | { pricing?: Record<string, unknown> }
      | undefined;
    if (entry === undefined) {
      unchanged.push({ model: m.model, reason: "not in OpenRouter's list" });
      continue;
    }
    const perChar = Object.entries(entry.pricing ?? {}).find(([name, value]) => /char/i.test(name) && Number.isFinite(Number(value)) && Number(value) >= 0);
    if (perChar === undefined) {
      unchanged.push({ model: m.model, reason: "the list gives no price per character" });
      continue;
    }
    next[key] = {
      usdPerMillionChars: Number(perChar[1]) * 1_000_000,
      source: `OpenRouter's model list (${OPENROUTER_MODELS_URL}), field pricing.${perChar[0]}`,
      reported: day,
      unverified: false,
      note: `Read from OpenRouter's own list on ${day}.`,
    };
    updated.push(m.model);
  }
  return { prices: next, updated, unchanged };
}
