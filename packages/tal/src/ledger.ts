/**
 * One speech turn, as a ledger keeps it: seconds, the choices, each cost part and the outcome. Never
 * the audio or the text. listenCallEntry gives the listener's call in the shape of uttag's
 * LedgerEntry, so the server's cost views (apps/lara-server/src/spend.ts) can count it; the fixer's
 * chat call is recorded by the chat client's own ledger.
 */
import type { CaptureErrorKind } from "./capture.ts";
import type { FixerId, ListenerId } from "./catalog.ts";
import type { CostPart, SpeechErrorKind } from "./request.ts";

export type SpeechOutcome = "ok" | "cancelled" | SpeechErrorKind | CaptureErrorKind;

export interface SpeechLedgerEntry {
  /** Milliseconds since the epoch, from the caller's clock. */
  readonly at: number;
  readonly tag: "speech";
  readonly listener: ListenerId;
  /** The listener's model, for an audio listener. */
  readonly model?: string;
  readonly route: "mac" | "device" | "system";
  readonly fixer: FixerId;
  readonly fixerModel?: string;
  readonly language?: string;
  readonly sentContext: boolean;
  /** How many page terms were sent. */
  readonly terms: number;
  readonly seconds: number;
  readonly listen: CostPart;
  readonly fix?: CostPart;
  /** What the fixing step did. */
  readonly fixResult?: "fixed" | "kept" | "failed";
  /** The sum, when every part is known. */
  readonly costUsd?: number;
  readonly outcome: SpeechOutcome;
}

export function speechEntry(e: Omit<SpeechLedgerEntry, "tag" | "costUsd">): SpeechLedgerEntry {
  const parts = e.fix === undefined ? [e.listen] : [e.listen, e.fix];
  const known = parts.every((p) => p.usd !== null);
  return { ...e, tag: "speech", ...(known ? { costUsd: parts.reduce((n, p) => n + (p.usd ?? 0), 0) } : {}) };
}

/** The listener's call in the shape of uttag's LedgerEntry (structurally; uttag is not imported). */
export interface CallEntry {
  readonly at: number;
  readonly tag?: string;
  readonly model: string;
  readonly provider?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd?: number;
  readonly costEstimateUsd?: number;
  readonly requests?: number;
  readonly outcome: "ok" | "refused-by-limits" | "unreachable" | "bad-response" | "aborted" | "provider-error" | "error";
}

const CALL_OUTCOME: Readonly<Record<string, CallEntry["outcome"]>> = {
  ok: "ok",
  aborted: "aborted",
  cancelled: "aborted",
  unreachable: "unreachable",
  "bad-response": "bad-response",
  "no-key": "error",
  "key-refused": "provider-error",
  "no-credit": "provider-error",
  busy: "provider-error",
  "too-long": "provider-error",
  "unsupported-format": "provider-error",
  "unsupported-option": "provider-error",
  "provider-down": "provider-error",
  refused: "provider-error",
};

/** The listener's call for a call ledger, or null when nothing was sent (Apple dictation, a capture failure). */
export function listenCallEntry(e: SpeechLedgerEntry, provider?: string): CallEntry | null {
  if (e.route === "system" || e.model === undefined) return null;
  const outcome = CALL_OUTCOME[e.outcome];
  if (outcome === undefined) return null;
  return {
    at: e.at,
    tag: "speech-listen",
    model: e.model,
    ...(provider !== undefined ? { provider } : {}),
    inputTokens: e.listen.inputTokens ?? 0,
    outputTokens: e.listen.outputTokens ?? 0,
    ...(e.listen.kind === "reported" && e.listen.usd !== null ? { costUsd: e.listen.usd } : {}),
    ...(e.listen.kind === "estimated" && e.listen.usd !== null ? { costEstimateUsd: e.listen.usd } : {}),
    outcome,
  };
}

export interface SpeechTotals {
  readonly turns: number;
  readonly seconds: number;
  /** Known dollars, reported and estimated. */
  readonly usd: number;
  readonly unknownCostTurns: number;
}

/** The turns recorded from (inclusive) to (exclusive). */
export function speechTotals(entries: readonly SpeechLedgerEntry[], from: number, to: number): SpeechTotals {
  let turns = 0;
  let seconds = 0;
  let usd = 0;
  let unknown = 0;
  for (const e of entries) {
    if (e.at < from || e.at >= to || e.route === "system") continue;
    turns += 1;
    seconds += e.seconds;
    if (e.costUsd === undefined) unknown += 1;
    else usd += e.costUsd;
  }
  return { turns, seconds, usd, unknownCostTurns: unknown };
}

export interface DailyCap {
  /** Seconds of audio a day sent to listeners; absent: no cap. */
  readonly seconds?: number;
  /** Dollars a day; absent: no cap. A turn of unknown cost counts its estimate when given. */
  readonly usd?: number;
}

/** Whether another turn of this many seconds fits today's cap. The day's bounds come from the caller's clock. */
export function withinCap(today: SpeechTotals, cap: DailyCap, nextSeconds: number, nextUsd: number | null): { readonly ok: true } | { readonly ok: false; readonly words: string } {
  if (cap.seconds !== undefined && today.seconds + nextSeconds > cap.seconds) {
    return { ok: false, words: "Today's speech limit of " + Math.round(cap.seconds / 60) + " minutes is used up. It resets at midnight." };
  }
  if (cap.usd !== undefined && today.usd + (nextUsd ?? 0) > cap.usd) {
    return { ok: false, words: "Today's speech spending limit of $" + cap.usd.toFixed(2) + " is reached. It resets at midnight." };
  }
  return { ok: true };
}
