/**
 * What each job's model calls really cost, today and this month, read from the ledgers the calls
 * wrote: data/ledger.jsonl (reading), data/ledger-tutor.jsonl (the tutor, and explainers by their
 * tags), data/ledger-embed.jsonl (search by meaning) and data/rost/ledger.jsonl (voices). Only the
 * costs the calls reported are added; a call that reported none is counted apart, never guessed.
 * Calls refused before they ran (by the cap, or for a provider not allowed) cost nothing and are left out.
 */
import type { LedgerEntry } from "uttag";
import { isExplainerCall } from "./spend.ts";
import { DIRECT_PROVIDERS } from "./direct-models.ts";

export interface SpendView {
  /** The sum of reported costs; null when no call reported one. */
  readonly usd: number | null;
  readonly calls: number;
  /** Calls that reported no cost. */
  readonly unknownCalls: number;
  /** Calls made through Claude Code on the subscription: their cost is the list price it reports, not a charge. */
  readonly subscriptionCalls: number;
}

export interface JobSpend {
  readonly today: SpendView;
  readonly month: SpendView;
}

/** The local start of the day and of the month of an instant, in epoch milliseconds. */
export function periodStarts(now: number): { day: number; month: number } {
  const d = new Date(now);
  return { day: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), month: new Date(d.getFullYear(), d.getMonth(), 1).getTime() };
}

const NOT_RUN: ReadonlySet<string> = new Set(["refused-by-limits", "provider-not-allowed"]);

/** One call's place in a sum: its time and reported cost (undefined when it reported none). */
export interface Spent {
  readonly at: number;
  readonly usd: number | undefined;
  /** Made through Claude Code on the subscription. */
  readonly subscription?: boolean;
}

export function sumSince(spent: readonly Spent[], from: number, to: number): SpendView {
  let usd: number | null = null;
  let calls = 0;
  let unknownCalls = 0;
  let subscriptionCalls = 0;
  for (const s of spent) {
    if (s.at < from || s.at > to) continue;
    calls += 1;
    if (s.subscription === true) subscriptionCalls += 1;
    if (s.usd === undefined || !Number.isFinite(s.usd)) unknownCalls += 1;
    else usd = (usd ?? 0) + s.usd;
  }
  return { usd, calls, unknownCalls, subscriptionCalls };
}

export function jobSpend(spent: readonly Spent[], now: number): JobSpend {
  const p = periodStarts(now);
  return { today: sumSince(spent, p.day, now), month: sumSince(spent, p.month, now) };
}

/** uttag ledger lines as calls that ran, kept by keep. */
export function ledgerSpent(entries: readonly LedgerEntry[], keep: (e: LedgerEntry) => boolean = () => true): Spent[] {
  return entries.filter((e) => !NOT_RUN.has(e.outcome) && keep(e)).map((e) => ({ at: e.at, usd: e.costUsd, ...(isClaudeCodeModel(e.model) && !isDirectCall(e) ? { subscription: true } : {}) }));
}

/** Claude Code names its models without a maker ("opus", "claude-haiku-…"); OpenRouter's ids are "vendor/name". */
export const isClaudeCodeModel = (model: string): boolean => !model.includes("/");

/**
 * A call straight to Anthropic's or OpenAI's API (direct-models.ts books it under its own provider): its ids have no
 * maker either ("claude-opus-5-5", "gpt-6-luna"), but it is paid per call at the list price, not on a subscription.
 * Known gap: a failed call is booked with no provider, and Claude Code may name the same ids, so a failed direct call
 * is counted with the subscription's calls.
 */
const DIRECT_BOOKED: readonly string[] = Object.values(DIRECT_PROVIDERS);
export const isDirectCall = (e: Pick<LedgerEntry, "provider">): boolean => e.provider !== undefined && DIRECT_BOOKED.includes(e.provider);

/** lara-rost's voice ledger lines ({ at: ISO time, usd }) as calls; a line whose time does not read is left out. */
export function voiceSpent(entries: readonly { readonly at: string; readonly usd: number }[]): Spent[] {
  return entries.map((e) => ({ at: Date.parse(e.at), usd: e.usd })).filter((s) => Number.isFinite(s.at));
}

/** The tutor's own calls and the explainers', split by tag (spend.ts). */
export const tutorCalls = (e: LedgerEntry): boolean => !isExplainerCall(e);
export const explainerCalls = isExplainerCall;
