/**
 * The list price beside each model choice, from the price tables already in this repository and no
 * other: the speech catalog's listener prices (packages/tal, catalog.ts, "read from the providers'
 * pages on 2026-12-20") and the voices' prices (lara-rost, prices.ts, reported 2026-12-18 and
 * marked unverified). A model on Claude Code runs on the person's subscription. Every other model's
 * price is not known here, and is said so: a price is never made up.
 */
import { type FixerId, fixerOf, LISTENERS, type PriceModel } from "tal";
import { DEFAULT_PRICES, parseVoiceId, PRICES_REPORTED, priceFor } from "lara-rost";
import { DIRECT_CHECKED, directModelOf, isDirectRoute, listCost } from "./direct-models.ts";

/** The day packages/tal's catalog says its listener prices were read from the providers' pages. */
export const LISTEN_PRICES_CHECKED = "2026-12-20";

/** A price as Settings shows it beside a choice. */
export interface PriceView {
  /** "list": a figure from a table; "subscription": no charge per call; "free"; "unknown": not known. */
  readonly kind: "list" | "subscription" | "free" | "unknown";
  /** One short phrase: "$0.0045 a minute", "On your Claude subscription", "Free", "Price not known". */
  readonly words: string;
  /** The day the figure was read, for a list price. */
  readonly checked?: string;
  /** True when the figure was reported by a reader and not read from the provider by this code. */
  readonly unverified?: boolean;
}

export const PRICE_NOT_KNOWN: PriceView = { kind: "unknown", words: "Price not known" };
export const SUBSCRIPTION: PriceView = { kind: "subscription", words: "On your Claude subscription" };
const FREE: PriceView = { kind: "free", words: "Free" };

/** Dollars with as many places as the figure needs, never rounded to zero: $0.0045, $0.00045, $4. */
export function priceDollars(usd: number): string {
  if (usd === 0) return "$0";
  if (usd >= 1) return "$" + (Number.isInteger(usd) ? String(usd) : usd.toFixed(2));
  return "$" + String(Number(usd.toPrecision(2)));
}

function fromTal(p: PriceModel, checked: string): PriceView {
  switch (p.per) {
    case "free":
      return FREE;
    case "subscription":
      return SUBSCRIPTION;
    case "second":
      return { kind: "list", words: priceDollars(p.usd * 60) + " a minute", checked };
    case "minute":
      return { kind: "list", words: priceDollars(p.usd) + " a minute", checked };
    case "token":
      return { kind: "list", words: priceDollars(p.inputPerMTokUsd) + " in, " + priceDollars(p.outputPerMTokUsd) + " out per million tokens", checked };
    default:
      return PRICE_NOT_KNOWN;
  }
}

/**
 * A chat or embedding model's price by where it runs: Claude Code is the subscription; a model straight to Anthropic
 * or OpenAI has its list price from direct-models.ts (read from the providers' pages on DIRECT_CHECKED); nothing
 * else has a figure in this repository, and is "Price not known".
 */
export function chatPrice(route: string, model: string): PriceView {
  if (route === "claude-code") return SUBSCRIPTION;
  const direct = isDirectRoute(route) ? directModelOf(route, model) : undefined;
  if (direct === undefined) return PRICE_NOT_KNOWN;
  const p = direct.price;
  return { kind: "list", words: priceDollars(p.inputPerMTokUsd) + " in, " + priceDollars(p.outputPerMTokUsd) + " out per million tokens", checked: DIRECT_CHECKED };
}

/**
 * An embedding model's price: the owner's figure from the Mac's start (--embed-usd-per-million), for the model it
 * was given for only; else not known here, and the line says where it is listed. No table in this repository has one.
 */
export function embedPrice(route: string, model: string, start: { readonly route: string; readonly model: string; readonly usdPerMillionTokens?: number | null } | null): PriceView {
  const given = start !== null && start.route === route && start.model === model ? (start.usdPerMillionTokens ?? null) : null;
  if (given !== null) return { kind: "list", words: priceDollars(given) + " per million tokens, as set on your Mac" };
  return { kind: "unknown", words: "Price not known here: " + (route === "openai" ? "OpenAI's" : "OpenRouter's") + " page for the model lists it" };
}

/**
 * A chat model's price to fix what was heard, from lara-delat's FIXER_MODELS: its own figure when it has one, else not
 * known. A fixer runs through OpenRouter, so chatPrice never has a figure for it.
 */
export function fixerChatPrice(m: { readonly price?: { readonly inputPerMTokUsd: number; readonly outputPerMTokUsd: number } } | undefined): PriceView {
  const p = m?.price;
  if (p === undefined) return PRICE_NOT_KNOWN;
  return { kind: "list", words: priceDollars(p.inputPerMTokUsd) + " in, " + priceDollars(p.outputPerMTokUsd) + " out per million tokens" };
}

/** A listener's price from packages/tal's catalog. */
export function listenPrice(id: string): PriceView {
  const l = LISTENERS.find((x) => x.id === id);
  return l === undefined ? PRICE_NOT_KNOWN : fromTal(l.price, LISTEN_PRICES_CHECKED);
}

/** The fixers a person can choose here: each needs nothing more than is set up on the Mac. */
export const FIXERS: readonly FixerId[] = ["none", "keywords", "harness"];

export function fixPrice(id: string): PriceView {
  return (FIXERS as readonly string[]).includes(id) ? fromTal(fixerOf(id as FixerId).price, LISTEN_PRICES_CHECKED) : PRICE_NOT_KNOWN;
}

/** A voice's price from lara-rost's table ("openrouter:hexgrad/kokoro-82m:af_heart"); the Mac's own voices are free. */
export function voicePrice(voice: string): PriceView {
  const v = parseVoiceId(voice);
  if (v === null) return PRICE_NOT_KNOWN;
  if (v.provider === "mac") return FREE;
  const p = priceFor(DEFAULT_PRICES, v.provider, v.model);
  if (p === null) return PRICE_NOT_KNOWN;
  return { kind: "list", words: priceDollars(p.usdPerMillionChars) + " per million characters", checked: p.reported, ...(p.unverified ? { unverified: true } : {}) };
}

export { PRICES_REPORTED as VOICE_PRICES_REPORTED };

/**
 * The size of a typical read of a section, for the price said before converting (the convert sheet): a picture of a
 * section of about a third of a screen (about 1,500 tokens), the reading rules (about 500), and a reply of a few lines
 * (about 400). An estimate, said as "about"; each read's real cost shows on its card after.
 */
export const TYPICAL_READ = { inputTokens: 2000, outputTokens: 400 } as const;

/** What one read costs: a list price at the typical size, the subscription, or not known. */
export type PerRead = { readonly kind: "list"; readonly usd: number } | { readonly kind: "subscription" } | { readonly kind: "unknown" };

/** One typical read on this route and model, from the price table here only: Claude Code is the subscription; nothing else is known. */
export function perRead(route: string, model: string): PerRead {
  if (route === "claude-code") return { kind: "subscription" };
  const direct = isDirectRoute(route) ? directModelOf(route, model) : undefined;
  if (direct === undefined) return { kind: "unknown" };
  return { kind: "list", usd: listCost(direct.price, TYPICAL_READ)! };
}
