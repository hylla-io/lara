import { DEFAULT_LIMITS, type Limits } from "karta";
import { DEFAULT_MAX_QUOTED_WORDS } from "./quote.ts";
import type { Book } from "./types.ts";
import { passQuestion, wholeBookPlan } from "./whole-book.ts";

/**
 * Prices for a provider that caches a repeated prefix, in US dollars per million tokens. They
 * are data the caller passes in, never facts of this code; note says where they come from.
 */
export interface CachedPrices {
  usdPerMillionInput: number;
  /** Input read from the provider's cache: the book in every call after the first. */
  usdPerMillionCachedInput: number;
  usdPerMillionOutput: number;
  /** Where the prices come from, shown with every estimate; for example "as the reader reported, unverified". */
  note: string;
}

export interface WholeBookEstimateOptions {
  prices?: CachedPrices;
  /** Default 4 characters a token. */
  charsPerToken?: number;
  /** Default 4000. */
  outputTokensPerPass?: number;
  /** Tokens the dependencies and problems questions add for the list of concept titles. Default 30 a chapter times 10. */
  titleListTokens?: number;
  /** The model's context, in tokens; a book that does not fit is refused. */
  contextTokens?: number;
  maxQuotedWords?: number;
  limits?: Limits;
}

export interface WholeBookEstimate {
  passes: number;
  /** The book and the fixed instructions: the cached prefix. */
  prefixTokens: number;
  /** Every call's question, the part that is not cached. */
  questionTokens: number;
  outputTokens: number;
  /** The largest single call: prefix, question and output. */
  largestCallTokens: number;
  contextTokens?: number;
  fits: boolean;
  /** The first call reads the prefix fresh; every later call reads it from the cache. */
  costUsd?: number;
  /** Every pass asked twice and the cache never hit. */
  worstCaseCalls: number;
  worstCaseCostUsd?: number;
  pricesNote?: string;
}

/** A guess before the whole-book route: the book once fresh and then cached, each question fresh, and the worst case with no cache and every retry. Pure. */
export function estimateWholeBook(book: Book, o: WholeBookEstimateOptions = {}): WholeBookEstimate {
  const cpt = o.charsPerToken ?? 4;
  const out = o.outputTokensPerPass ?? 4000;
  const plan = wholeBookPlan(book, { maxQuotedWords: o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS, limits: o.limits ?? DEFAULT_LIMITS });
  const chapters = plan.passes.filter((p) => p.kind === "concepts").length;
  const titleList = o.titleListTokens ?? chapters * 30 * 10;
  const prefixTokens = Math.ceil((plan.system.length + plan.prefix.length) / cpt);
  const questions = plan.passes.map((p) => Math.ceil(passQuestion(plan, p, []).length / cpt) + (p.kind === "concepts" ? 0 : titleList));
  const questionTokens = questions.reduce((n, q) => n + q, 0);
  const n = plan.passes.length;
  const outputTokens = n * out;
  const largestCallTokens = prefixTokens + Math.max(...questions) + 2 * out;
  const fits = o.contextTokens === undefined || largestCallTokens <= o.contextTokens;
  const base: WholeBookEstimate = {
    passes: n, prefixTokens, questionTokens, outputTokens, largestCallTokens, fits, worstCaseCalls: 2 * n,
    ...(o.contextTokens !== undefined ? { contextTokens: o.contextTokens } : {}),
  };
  const p = o.prices;
  if (p === undefined) return base;
  const m = 1_000_000;
  const cost = (prefixTokens * p.usdPerMillionInput + (n - 1) * prefixTokens * p.usdPerMillionCachedInput + questionTokens * p.usdPerMillionInput + outputTokens * p.usdPerMillionOutput) / m;
  // A retry sends the prefix, the question, the first answer and the faults again.
  const worstIn = 2 * n * prefixTokens + 2 * questionTokens + outputTokens + n * 200;
  const worst = (worstIn * p.usdPerMillionInput + 2 * outputTokens * p.usdPerMillionOutput) / m;
  return { ...base, costUsd: cost, worstCaseCostUsd: worst, pricesNote: p.note };
}

/** Why the route may not start: the book does not fit, or the worst case passes the cap. Null when it may. Checked before any call. */
export function wholeBookRefusal(e: WholeBookEstimate, maxUsd: number): string | null {
  if (!e.fits) return `the book does not fit: the largest call is about ${e.largestCallTokens} tokens and the context is ${e.contextTokens}`;
  if (e.worstCaseCostUsd === undefined) return "no prices were given, so the cost cannot be checked against the cap";
  if (e.worstCaseCostUsd > maxUsd) return `the worst case, $${e.worstCaseCostUsd.toFixed(2)}, is over the cap of $${maxUsd.toFixed(2)}`;
  return null;
}

/** The estimate in plain lines, for a person to read before saying yes. */
export function formatWholeBookEstimate(e: WholeBookEstimate): string[] {
  const money = (x: number | undefined): string => (x === undefined ? "unknown (no prices given)" : `$${x.toFixed(4)}`);
  return [
    `Passes: ${e.passes} (at most ${e.worstCaseCalls} calls with every retry)`,
    `The book as a cached prefix: about ${e.prefixTokens} tokens, sent with every pass`,
    `Questions: about ${e.questionTokens} tokens in all; answers: about ${e.outputTokens} tokens`,
    `Largest call: about ${e.largestCallTokens} tokens${e.contextTokens !== undefined ? ` of a context of ${e.contextTokens}${e.fits ? "" : ": it does not fit"}` : ""}`,
    `Cost: about ${money(e.costUsd)} if the cache holds (at most ${money(e.worstCaseCostUsd)} with no cache and every retry)`,
    ...(e.pricesNote !== undefined ? [`Prices: ${e.pricesNote}`] : []),
  ];
}
