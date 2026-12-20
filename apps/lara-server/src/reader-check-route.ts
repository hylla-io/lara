/**
 * POST /api/models/read-check: the reader's self-check, pressed in Settings › Models on the reading row. One tiny
 * built-in picture ("2+2=4", drawn in code; no person's data) goes through the configured chain (the first model
 * with its tries, then its fallbacks), and the answer lists each call: model, provider, time, tokens, thinking
 * tokens, cost, and how it ended in plain words (lara-delat reader-check.ts). The calls are real and booked in the
 * reader's ledger like any reading.
 */
import { type CheckCall, type CheckResult, runReaderCheck } from "lara-delat";
import type { CallStep } from "uttag";
import type { Reader } from "./reader.ts";

export const API_MODELS_READ_CHECK = "/api/models/read-check";

export type ReadCheckAnswer = { readonly ready: false; readonly why: string } | ({ readonly ready: true; readonly model: string; readonly think: boolean } & CheckResult);

export interface ReadCheckDeps {
  /** A reader for the current choice whose calls are told to onCall (reader.ts, ReaderSetup.onCall). */
  readonly reader: (onCall: (step: CallStep) => void) => Reader;
  /** Whether reading thinks now (Settings › Models). */
  readonly think: () => boolean;
  /** The longest the whole check may take. */
  readonly timeoutMs: number;
}

/** Runs the check once; never throws. */
export async function readCheck(deps: ReadCheckDeps): Promise<ReadCheckAnswer> {
  const calls: CheckCall[] = [];
  const reader = deps.reader((step) => calls.push(step));
  if (!reader.ready) return { ready: false, why: "The reader is not set up on your Mac: " + reader.why + "." };
  const result = await runReaderCheck({ model: reader.model, calls, signal: AbortSignal.timeout(deps.timeoutMs) });
  return { ready: true, model: reader.modelName, think: deps.think(), ...result };
}
