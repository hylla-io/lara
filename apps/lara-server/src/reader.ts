/**
 * The reader: which model reads handwriting, set up once at start from the environment and the
 * flags. Two kinds:
 *
 * - "openrouter" (the default): with OPENROUTER_API_KEY set and a --read-model given, uttag's
 *   OpenAI-compatible client for OpenRouter, the key read by a function at each call (never
 *   stored). Otherwise the reader is not ready and says why. No model is chosen for the person.
 * - "claude-code" (--reader claude-code): uttag's claudeCode, which runs the Claude Code program
 *   headless in safe-mode isolation with no tools, MCP servers or slash commands, on the
 *   program's own login, so no key is read here. --read-model names the model, "haiku" by default.
 *
 * - "anthropic" or "openai": one of the models listed in direct-models.ts, straight to that company's own API with
 *   its key (ANTHROPIC_API_KEY, OPENAI_API_KEY) read at each call, the picture in that API's documented shape. Its
 *   cost is its tokens at the list price, since neither reply names one; "Let it think" only where the model has a switch.
 *
 * Each is wrapped in uttag's limits with a JSON-lines ledger and a daily spending cap, which
 * counts each call at the cost the provider or program reports, else at the estimate; a call the
 * provider turned away with an error status before it ran (a 429, say) costs 0. Around the limits,
 * a call that failed for a passing reason (busy, down, not reached) is sent again, honouring the
 * provider's Retry-After: at most 4 tries within about 12 seconds (uttag's withRetries), each try
 * checked against the cap. When the provider finally refuses the model, the same request goes to
 * each fallback model in turn (--read-fallback-model, none by default), with the same providers;
 * the reply names the model that read it.
 *
 * The cap is per day: the ledger the limits see holds only today's calls.
 */
import type { Model as BlickaModel } from "blicka";
import { type CallStep, claudeCode, type Ledger, type LedgerEntry, type Model, observed, openAiCompatible, type Spawn, timerSleep, withFallbacks, withLimits, withRetries, withRoom } from "uttag";
import { DIRECT_KEYS, DIRECT_PROVIDERS, directModel, directModelOf, isDirectRoute, thinkable } from "./direct-models.ts";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const KEY_VARIABLE = "OPENROUTER_API_KEY";

export const READER_KINDS = ["openrouter", "claude-code", "anthropic", "openai"] as const;
export type ReaderKind = (typeof READER_KINDS)[number];
export const isReaderKind = (v: string): v is ReaderKind => (READER_KINDS as readonly string[]).includes(v);
/** The model claude-code reads with when --read-model is not given. */
export const DEFAULT_CLAUDE_CODE_MODEL = "haiku";

export type Reader =
  | { readonly ready: true; readonly kind?: ReaderKind; readonly model: BlickaModel; readonly modelName: string; readonly providers: readonly string[]; readonly fallbackModels?: readonly string[] }
  | { readonly ready: false; readonly kind?: ReaderKind; readonly why: string };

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
    // The same file, the same reservations: the key is passed on (see uttag's Ledger.key).
    ...(options.ledger.key !== undefined ? { key: options.ledger.key } : {}),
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
  /** Which reader; "openrouter" when absent. */
  readonly kind?: ReaderKind;
  /** Runs the claude program for "claude-code"; uttag's real spawn when absent. */
  readonly spawn?: Spawn;
  /** Reads an environment variable at the moment it is called. */
  readonly env: (name: string) => string | undefined;
  readonly readModel: string | null;
  /** Tried in order when the provider finally refuses readModel; none when absent. */
  readonly fallbackModels?: readonly string[];
  readonly providers: readonly string[];
  readonly maxUsdPerDay: number;
  readonly estimateUsdPerCall: number;
  /** Today's ledger (see todayLedger). */
  readonly ledger: Ledger;
  readonly now: () => number;
  readonly onLedgerError: (error: unknown) => void;
  /** The network edge; defaults to the global fetch. */
  readonly fetch?: typeof fetch;
  /** The wait between tries; the global timers when absent. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** "Let it think" for reading (Settings › Models); off when absent. An answer out of room is asked again (uttag's withRoom). */
  readonly think?: boolean;
  /** Told about each call sent to the provider, numbers only: the reader's self-check (reader-check-route.ts) shows them. */
  readonly onCall?: (step: CallStep) => void;
}

/** The model wrapped in the daily cap and the ledger, and around them the retries of a busy service. */
function limited(client: Model, setup: ReaderSetup, provider?: string): Model {
  const capped = withLimits(client, {
    ...(provider !== undefined ? { provider } : {}),
    ledger: setup.ledger,
    now: setup.now,
    maxCostUsd: setup.maxUsdPerDay,
    estimateCostUsd: () => setup.estimateUsdPerCall,
    onLedgerError: setup.onLedgerError,
  });
  return withRetries(capped, { sleep: setup.sleep ?? timerSleep, now: setup.now });
}

export function makeReader(setup: ReaderSetup): Reader {
  if (setup.kind === "claude-code") {
    const model = setup.readModel ?? DEFAULT_CLAUDE_CODE_MODEL;
    // safe-mode keeps the person's own setup out (CLAUDE.md, skills, plugins, hooks, MCP) and
    // works with the program's login; claudeCode passes no tools in either mode.
    const client = claudeCode({ model, systemPrompt: "", isolation: "safe-mode", ...(setup.spawn ? { spawn: setup.spawn } : {}) });
    const watchedClient = setup.onCall !== undefined ? observed(client, setup.onCall, setup.now) : client;
    return { ready: true, kind: "claude-code", model: limited(watchedClient, setup) as BlickaModel, modelName: model, providers: [] };
  }
  if (isDirectRoute(setup.kind)) {
    const kind = setup.kind;
    if ((setup.env(DIRECT_KEYS[kind]) ?? "").trim() === "") return { ready: false, kind, why: DIRECT_KEYS[kind] + " is not set in the server's environment" };
    if (setup.readModel === null || directModelOf(kind, setup.readModel) === undefined) return { ready: false, kind, why: "no listed model is named for " + kind };
    const client = directModel(kind, setup.readModel, { env: setup.env, ...(setup.fetch ? { fetch: setup.fetch } : {}) });
    const watched = setup.onCall !== undefined ? observed(client, setup.onCall, setup.now) : client;
    const capped = limited(watched, setup, DIRECT_PROVIDERS[kind]);
    // A model with a thinking switch is told it (off unless chosen); one that always thinks is not, and withRoom only adds room.
    const model = thinkable(kind, setup.readModel) ? withRoom(capped, { reasoning: setup.think === true ? "on" : "off" }) : withRoom(capped);
    return { ready: true, kind, model: model as BlickaModel, modelName: setup.readModel, providers: [] };
  }
  if ((setup.env(KEY_VARIABLE) ?? "") === "") return { ready: false, kind: "openrouter", why: KEY_VARIABLE + " is not set in the server's environment" };
  if (setup.readModel === null) return { ready: false, kind: "openrouter", why: "no model is named: start the server with --read-model <OpenRouter model id>" };
  const client = (model: string): Model =>
    openAiCompatible({
      baseUrl: OPENROUTER_BASE_URL,
      model,
      apiKey: () => {
        const key = setup.env(KEY_VARIABLE) ?? "";
        if (key === "") throw new Error(KEY_VARIABLE + " is no longer set");
        return key;
      },
      ...(setup.providers.length > 0 ? { allowedProviders: setup.providers } : {}),
      ...(setup.fetch ? { fetch: setup.fetch } : {}),
    });
  const fallbacks = (setup.fallbackModels ?? []).filter((m) => m !== setup.readModel);
  // Each model: its calls watched (for the self-check), capped and booked, tried again when busy, and asked again
  // when its answer ran out of room (thinking off, then more room); then the next model.
  const watched = (m: Model): Model => (setup.onCall !== undefined ? observed(m, setup.onCall, setup.now) : m);
  const models = [setup.readModel, ...fallbacks].map((m) => withRoom(limited(watched(client(m)), setup), { reasoning: setup.think === true ? "on" : "off" }));
  // OpenRouter names the provider in a reply by display name, not by the routing slug, so the
  // providers are kept by routing (provider.only, no fallbacks) and not checked after the reply.
  return {
    ready: true, kind: "openrouter", model: withFallbacks(models) as BlickaModel, modelName: setup.readModel, providers: [...setup.providers],
    ...(fallbacks.length > 0 ? { fallbackModels: fallbacks } : {}),
  };
}
