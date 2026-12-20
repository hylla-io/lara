import { parseArgs } from "node:util";
import { type Ledger, type LedgerEntry, type Model, type Request, withLimits } from "uttag";
import { type LostCall, missingFromLedger } from "./calls.ts";
import { type CostEstimate, formatEstimate, type Prices } from "./cost.ts";
import type { PutDeps } from "./put.ts";
import type { StateStore } from "./state.ts";

/** Which model to make; the key, when one is needed, is read from the environment by name at call time. */
export type ModelSpec =
  | { kind: "claude-code"; model: string; isolation: "safe-mode" | "bare" }
  | { kind: "openai"; model: string; baseUrl: string; keyEnv: string; /** false: the endpoint refuses a temperature, so none is sent. */ sendTemperature?: boolean };

export interface CliDeps {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  print(line: string): void;
  makeModel(spec: ModelSpec): Model;
  store: StateStore;
  /** The JSONL ledger at path, inside the job's state folder. */
  ledger(path: string): Ledger;
  now(): number;
  /** The pause between attempts of a call that could not reach its endpoint; a real timer when absent. */
  sleep?(ms: number): Promise<void>;
  fetch: PutDeps["fetch"];
  /**
   * The course's two models: Savant (the whole book, its key read from the environment at call
   * time) and the stripped Sonnet harness. Absent where no real model may be made.
   */
  makeCourseModels?(o: { sonnet: "sonnet" | "opus" | "haiku"; /** The most one Savant request may take. */ callTimeoutMs: number }): { savant: Model; sonnet: Model };
}

export const OPTIONS = {
  id: { type: "string" }, title: { type: "string" }, author: { type: "string", multiple: true }, licence: { type: "string" },
  redistributable: { type: "boolean" }, state: { type: "string" }, out: { type: "string" }, model: { type: "string" },
  "model-kind": { type: "string" }, isolation: { type: "string" }, "base-url": { type: "string" }, "key-env": { type: "string" },
  "max-chars": { type: "string" }, overlap: { type: "string" }, "max-calls": { type: "string" }, "max-usd": { type: "string" },
  "usd-in": { type: "string" }, "usd-out": { type: "string" }, "retry-lost": { type: "boolean" }, yes: { type: "boolean" },
  graph: { type: "string" }, server: { type: "string" }, chapter: { type: "string" },
  library: { type: "string" }, replace: { type: "boolean" }, "whole-book": { type: "boolean" }, "dry-run": { type: "boolean" },
  "usd-cached-in": { type: "string" }, "prices-note": { type: "string" }, "context-tokens": { type: "string" }, "batch-size": { type: "string" },
  verdict: { type: "string" }, reason: { type: "string" }, by: { type: "string" }, clear: { type: "boolean" },
  "yes-spend-up-to": { type: "string" }, "savant-usd-in": { type: "string" }, "savant-usd-cached-in": { type: "string" },
  "savant-usd-out": { type: "string" }, "sonnet-usd-in": { type: "string" }, "sonnet-usd-out": { type: "string" },
  "sonnet-model": { type: "string" }, "max-rounds": { type: "string" }, "max-chapters": { type: "string" }, "sonnet-notional-cap": { type: "string" }, "max-questions": { type: "string" }, weeks: { type: "string" },
  "concepts-per-chapter": { type: "string" }, "call-timeout-seconds": { type: "string" }, from: { type: "string" },
  "repair-statements": { type: "boolean" },
} as const;

export type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

export class UsageError extends Error {}

/** Each lost call the ledger lacks goes into it at its estimate under the call's own tag, so the caps count it once; each is told. */
export async function recordLost(deps: CliDeps, ledger: Ledger, lost: readonly LostCall[], tag: string): Promise<void> {
  const missing = new Set(missingFromLedger(lost, await ledger.entries()).map((l) => l.id));
  for (const l of lost) {
    if (missing.has(l.id)) {
      await ledger.record({
        at: deps.now(), tag: l.tag ?? tag, model: "(lost)", inputTokens: 0, outputTokens: 0,
        costEstimateUsd: l.estimateUsd, requests: l.requests, outcome: "error",
      });
    }
    const what = l.how === "failed" ? "a call failed after it was sent and was possibly paid" : "a call was possibly paid, result lost";
    const counted = missing.has(l.id) ? `Counted at its estimate, $${l.estimateUsd.toFixed(4)}.` : "Its ledger entry already counts it.";
    deps.print(`Window ${l.window + 1}: ${what}. ${counted}`);
  }
}

/** Requests sent and dollars spent by a ledger's entries: the reported cost, else the estimate. Calls refused by limits are not counted. */
export function spendOf(entries: readonly LedgerEntry[]): { calls: number; usd: number } {
  let calls = 0;
  let usd = 0;
  for (const e of entries) {
    if (e.outcome === "refused-by-limits") continue;
    calls += e.requests ?? 1;
    usd += e.costUsd ?? e.costEstimateUsd ?? 0;
  }
  return { calls, usd };
}

export async function printSpend(deps: CliDeps, label: string, path: string): Promise<void> {
  const s = spendOf(await deps.ledger(path).entries());
  deps.print(`${label}: ${s.calls} call${s.calls === 1 ? "" : "s"}, about $${s.usd.toFixed(4)}.`);
}

export function proceed(deps: CliDeps, estimate: CostEstimate, f: Flags): boolean {
  for (const line of formatEstimate(estimate)) deps.print(line);
  if (f.yes === true) return true;
  deps.print("Nothing was sent. Run again with --yes to proceed.");
  return false;
}

export interface Caps {
  maxCalls: number;
  maxUsd: number;
  prices: Prices;
}

/** The caps of a real run: --max-usd with its prices is required; --max-calls defaults to the worst case of the whole job. */
export function capsOf(f: Flags, worstCaseCalls: number): Caps {
  const maxUsd = amount(need(f["max-usd"], "--max-usd"), "--max-usd");
  const prices = pricesOf(f);
  if (prices === undefined) throw new UsageError("--max-usd needs --usd-in and --usd-out");
  const maxCalls = f["max-calls"] !== undefined ? whole(f["max-calls"], "--max-calls") : worstCaseCalls;
  return { maxCalls, maxUsd, prices };
}

/** The model with uttag limits over the job's ledger, so the caps hold across stops. */
export function limited(deps: CliDeps, f: Flags, ledger: Ledger, caps: Caps): Model {
  return withLimits(deps.makeModel(modelSpec(f)), {
    ledger,
    now: deps.now,
    maxCalls: caps.maxCalls,
    maxCostUsd: caps.maxUsd,
    estimateCostUsd: (r: Request) => requestCost(r, caps.prices),
    onLedgerError: () => deps.print("lara-bok: could not write the ledger"),
  });
}

/** A guess at one request's cost: its text at 4 characters a token, and its output cap or 1500 tokens. */
export function requestCost(r: Request, p: Prices): number {
  const chars = (r.system?.length ?? 0) + r.messages.reduce((n, m) => n + m.parts.reduce((k, x) => k + (x.type === "text" ? x.text.length : 0), 0), 0);
  return (Math.ceil(chars / 4) * p.usdPerMillionInput + (r.maxOutputTokens ?? 1500) * p.usdPerMillionOutput) / 1_000_000;
}

function modelSpec(f: Flags): ModelSpec {
  const model = need(f.model, "--model");
  const kind = f["model-kind"] ?? "claude-code";
  if (kind === "openai") return { kind, model, baseUrl: need(f["base-url"], "--base-url"), keyEnv: f["key-env"] ?? "LARA_BOK_API_KEY" };
  if (kind !== "claude-code") throw new UsageError("--model-kind must be claude-code or openai");
  const isolation = f.isolation ?? "safe-mode";
  if (isolation !== "safe-mode" && isolation !== "bare") throw new UsageError("--isolation must be safe-mode or bare");
  return { kind, model, isolation };
}

export function pricesOf(f: Flags): Prices | undefined {
  if (f["usd-in"] === undefined && f["usd-out"] === undefined) return undefined;
  return { usdPerMillionInput: amount(need(f["usd-in"], "--usd-in"), "--usd-in"), usdPerMillionOutput: amount(need(f["usd-out"], "--usd-out"), "--usd-out") };
}

export function need(value: string | undefined, flag: string): string {
  if (value === undefined || value.trim() === "") throw new UsageError(`${flag} is required`);
  return value;
}

export function whole(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`${flag} must be a whole number`);
  return n;
}

export function amount(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new UsageError(`${flag} must be a number of at least 0`);
  return n;
}

