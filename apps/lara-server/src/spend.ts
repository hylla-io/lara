/**
 * What the tutor's model calls cost, read from its ledger (data/ledger-tutor.jsonl) as the calls recorded it: the
 * cost each call reported, never an estimate. One question to the tutor, or one explainer made, is the calls of its
 * route between its start and its end (each route answers one at a time); today's total is every call of the day.
 */
import type { CostKind, CostView } from "lara-delat";
import type { LedgerEntry } from "uttag";

/** The explainer route's ledger tags; every other tag in the tutor's ledger is the tutor's own. */
export const EXPLAINER_TAGS: readonly string[] = ["explainer", "explainer-repair"];
export const isExplainerCall = (e: LedgerEntry): boolean => e.tag !== undefined && EXPLAINER_TAGS.includes(e.tag);

/** The calls as a cost: refused calls never reached a model and are left out. */
export function costOf(entries: readonly LedgerEntry[], kind: CostKind): CostView {
  let usd: number | null = null;
  let calls = 0;
  let unknownCalls = 0;
  for (const e of entries) {
    if (e.outcome === "refused-by-limits" || e.operation === "embed") continue;
    calls += 1;
    if (e.costUsd === undefined || !Number.isFinite(e.costUsd)) unknownCalls += 1;
    else usd = (usd ?? 0) + e.costUsd;
  }
  return { usd, calls, unknownCalls, kind };
}

/** The calls recorded from (inclusive) to (inclusive) that pass keep. */
export function callsBetween(entries: readonly LedgerEntry[], from: number, to: number, keep: (e: LedgerEntry) => boolean): LedgerEntry[] {
  return entries.filter((e) => e.at >= from && e.at <= to && keep(e));
}

/** How a route reads what its calls cost: the kind of number, the day's entries and the clock. */
export interface CostMeter {
  readonly kind: CostKind;
  entries(): Promise<readonly LedgerEntry[]>;
  readonly now: () => number;
}

/**
 * Runs work and gives what its calls cost, as the ledger recorded them between its start and end and passing keep;
 * null when there is no meter or the ledger cannot be read. The work's own result or error is never changed.
 */
export async function metered<T>(meter: CostMeter | undefined, keep: (e: LedgerEntry) => boolean, work: () => Promise<T>): Promise<{ value: T; cost: CostView | null }> {
  const from = meter?.now() ?? 0;
  const value = await work();
  if (meter === undefined) return { value, cost: null };
  try {
    return { value, cost: costOf(callsBetween(await meter.entries(), from, meter.now(), keep), meter.kind) };
  } catch {
    return { value, cost: null };
  }
}

/** Today's calls and their cost, or null when the ledger cannot be read. */
export async function todayCost(meter: CostMeter | undefined): Promise<CostView | null> {
  if (meter === undefined) return null;
  try {
    return costOf(await meter.entries(), meter.kind);
  } catch {
    return null;
  }
}
