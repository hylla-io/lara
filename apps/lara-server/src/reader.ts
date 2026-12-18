/**
 * The reader: which model reads handwriting, set up once at start from the environment and the
 * flags. With OPENROUTER_API_KEY set and a --read-model given, it is uttag's OpenAI-compatible
 * client for OpenRouter, the key read by a function at each call (never stored), wrapped in
 * uttag's limits with a JSON-lines ledger and a daily spending cap. Otherwise the reader is not
 * ready and says why. No model is chosen for the person.
 *
 * The cap is per day: the ledger the limits see holds only today's calls.
 */
import type { Model as BlickaModel } from "blicka";
import { type Ledger, type LedgerEntry, openAiCompatible, withLimits } from "uttag";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const KEY_VARIABLE = "OPENROUTER_API_KEY";

export type Reader =
  | { readonly ready: true; readonly model: BlickaModel; readonly modelName: string; readonly providers: readonly string[] }
  | { readonly ready: false; readonly why: string };

/** The local day of an instant, as a key: two instants on the same day give the same key. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

/** A ledger whose entries are only those of the current day; writes go to the inner ledger. */
export function todayLedger(options: { ledger: Ledger; now: () => number; dayOf?: (ms: number) => string }): Ledger {
  const dayOf = options.dayOf ?? localDay;
  return {
    ...(options.ledger.kind !== undefined ? { kind: options.ledger.kind } : {}),
    record: (entry) => options.ledger.record(entry),
    async entries() {
      const today = dayOf(options.now());
      return (await options.ledger.entries()).filter((e) => dayOf(e.at) === today);
    },
  };
}

/** What the calls in the ledger cost: reported costs, else the estimate made before the call. */
export function spent(entries: readonly LedgerEntry[]): number {
  let total = 0;
  for (const e of entries) {
    if (e.outcome === "refused-by-limits") continue;
    total += e.costUsd ?? e.costEstimateUsd ?? 0;
  }
  return total;
}

export interface ReaderSetup {
  /** Reads an environment variable at the moment it is called. */
  readonly env: (name: string) => string | undefined;
  readonly readModel: string | null;
  readonly providers: readonly string[];
  readonly maxUsdPerDay: number;
  readonly estimateUsdPerCall: number;
  /** Today's ledger (see todayLedger). */
  readonly ledger: Ledger;
  readonly now: () => number;
  readonly onLedgerError: (error: unknown) => void;
  /** The network edge; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
}

export function makeReader(setup: ReaderSetup): Reader {
  if ((setup.env(KEY_VARIABLE) ?? "") === "") return { ready: false, why: KEY_VARIABLE + " is not set in the server's environment" };
  if (setup.readModel === null) return { ready: false, why: "no model is named: start the server with --read-model <OpenRouter model id>" };
  const client = openAiCompatible({
    baseUrl: OPENROUTER_BASE_URL,
    model: setup.readModel,
    apiKey: () => {
      const key = setup.env(KEY_VARIABLE) ?? "";
      if (key === "") throw new Error(KEY_VARIABLE + " is no longer set");
      return key;
    },
    ...(setup.providers.length > 0 ? { allowedProviders: setup.providers } : {}),
    ...(setup.fetch ? { fetch: setup.fetch } : {}),
  });
  // OpenRouter names the provider in a reply by display name, not by the routing slug, so the
  // providers are kept by routing (provider.only, no fallbacks) and not checked after the reply.
  const limited = withLimits(client, {
    ledger: setup.ledger,
    now: setup.now,
    maxCostUsd: setup.maxUsdPerDay,
    estimateCostUsd: () => setup.estimateUsdPerCall,
    onLedgerError: setup.onLedgerError,
  });
  return { ready: true, model: limited as BlickaModel, modelName: setup.readModel, providers: [...setup.providers] };
}
