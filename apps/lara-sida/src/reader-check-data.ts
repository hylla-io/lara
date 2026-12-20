/**
 * The reader's self-check as plain data: the answer of POST /api/models/read-check (or the device's own run) read
 * defensively, and each step as one line a person reads: "1. DeepSeek V4.1 Flash via Wafer · 2.1 s · 221 tokens,
 * 0 thinking · $0.00016 · Answered (thinking off)." Nothing here invents a number.
 */
import { dollars, modelWords } from "./settings-data.ts";

export const API_MODELS_READ_CHECK = "/api/models/read-check";

/** What Test sends, said before it is pressed. */
export const CHECK_SENDS = "Test sends one small built-in picture of 2+2=4 (none of your writing) through the reading models above, as a reading does. It costs about as much as one reading.";
export const CHECK_RUNNING = "Testing with the built-in picture…";

export interface CheckStepView {
  readonly model: string;
  readonly provider: string | null;
  readonly ms: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
  readonly costUsd: number | null;
  readonly words: string;
}

export interface CheckView {
  readonly ok: boolean;
  readonly words: string;
  readonly steps: readonly CheckStepView[];
  readonly costUsd: number | null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const str = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);

/** The check's answer; null when it does not read. */
export function parseCheck(v: unknown): CheckView | null {
  if (!isObj(v) || typeof v.ok !== "boolean" || typeof v.words !== "string" || !Array.isArray(v.steps)) return null;
  const steps = v.steps.filter(isObj).slice(0, 12).map((s) => ({
    model: str(s.model, 200) ?? "",
    provider: str(s.provider, 64),
    ms: num(s.ms),
    outputTokens: num(s.outputTokens),
    reasoningTokens: num(s.reasoningTokens),
    costUsd: num(s.costUsd),
    words: str(s.words, 200) ?? "",
  }));
  return { ok: v.ok, words: v.words.slice(0, 300), steps, costUsd: num(v.costUsd) };
}

const seconds = (ms: number): string => (ms < 1000 ? "under 1 s" : (ms / 1000).toFixed(1) + " s");

/** One step as one line. */
export function stepLine(s: CheckStepView, n: number): string {
  const parts = [n + ". " + (s.model === "" ? "The model" : s.model.includes("/") ? modelWords(s.model) : s.model) + (s.provider !== null && s.provider !== "" ? " via " + s.provider : "")];
  if (s.ms !== null) parts.push(seconds(s.ms));
  if (s.outputTokens !== null) parts.push(s.outputTokens + " tokens" + (s.reasoningTokens !== null ? ", " + s.reasoningTokens + " thinking" : ""));
  parts.push(s.costUsd !== null ? dollars(s.costUsd) : "cost not reported");
  parts.push(s.words);
  return parts.join(" · ");
}

/** The words under Test when it is done: the outcome, and what the whole check cost. */
export function checkWords(c: CheckView): string {
  return c.words + (c.costUsd !== null ? " The test cost " + dollars(c.costUsd) + "." : "");
}
