/**
 * The call log of a job: an intent line written and synced before each paid call, and a
 * result line after it. A stop between the two leaves an intent with no result: a call that
 * may have been paid whose answer is lost. Pure functions over the lines; the job does the I/O.
 */
import { join } from "node:path";

/** The files of a job, all inside its state folder. */
export function jobFiles(stateDir: string): { state: string; calls: string; ledger: string } {
  return { state: join(stateDir, "state.json"), calls: join(stateDir, "calls.jsonl"), ledger: join(stateDir, "ledger.jsonl") };
}

export interface IntentLine {
  v: 1;
  type: "intent";
  id: string;
  /** The job key: lines of another job are refused. */
  key: string;
  window: number;
  attempt: number;
  /** The most requests the call may send. */
  requests: number;
  /** The cost guess made before sending; a lost call counts at it. */
  estimateUsd: number;
}

export interface AnsweredLine {
  v: 1;
  type: "result";
  id: string;
  outcome: "ok";
  /** The answer, kept so a window stopped before its state was saved is not paid for again. */
  text: string;
  json: unknown;
  usage: { requests: number; inputTokens: number; outputTokens: number };
}

export interface ClosedLine {
  v: 1;
  type: "result";
  id: string;
  /** error: the call failed; not-sent: limits refused it before sending; lost: counted at its estimate on a resume. */
  outcome: "error" | "not-sent" | "lost";
}

export type CallLine = IntentLine | AnsweredLine | ClosedLine;

/** A call that may have been paid and whose answer never came back to the job. */
export interface LostCall {
  id: string;
  window: number;
  attempt: number;
  requests: number;
  estimateUsd: number;
}

/** The lines of the log. A line cut by a stop mid-write is left out: sending waits for the intent's sync. */
export function readCalls(text: string | null): CallLine[] {
  if (text === null) return [];
  const out: CallLine[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (isCallLine(v)) out.push(v);
  }
  return out;
}

function isCallLine(v: unknown): v is CallLine {
  if (v === null || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (o.v !== 1 || typeof o.id !== "string") return false;
  if (o.type === "intent")
    return typeof o.key === "string" && typeof o.window === "number" && typeof o.attempt === "number"
      && typeof o.requests === "number" && typeof o.estimateUsd === "number";
  return o.type === "result" && (o.outcome === "ok" ? typeof o.text === "string" && typeof o.usage === "object" : ["error", "not-sent", "lost"].includes(o.outcome as string));
}

/** Intents that no result line closes. */
export function lostCalls(lines: readonly CallLine[]): LostCall[] {
  const closed = new Set(lines.flatMap((l) => (l.type === "result" ? [l.id] : [])));
  return lines.flatMap((l) =>
    l.type === "intent" && !closed.has(l.id)
      ? [{ id: l.id, window: l.window, attempt: l.attempt, requests: l.requests, estimateUsd: l.estimateUsd }]
      : [],
  );
}

/** Intents not closed as not-sent: calls that reached, or may have reached, the model. */
export function sentCalls(lines: readonly CallLine[]): number {
  const notSent = new Set(lines.flatMap((l) => (l.type === "result" && l.outcome === "not-sent" ? [l.id] : [])));
  return lines.filter((l) => l.type === "intent" && !notSent.has(l.id)).length;
}

/**
 * The lost calls the ledger lacks. Each sent call has one ledger entry of the tag once settled;
 * a call can be recorded and then lose its result line, so only the newest lost calls beyond
 * the entries are missing. Pure.
 */
export function missingFromLedger(lost: readonly LostCall[], sent: number, entriesOfTag: number): LostCall[] {
  const missing = Math.min(lost.length, Math.max(0, sent - entriesOfTag));
  return lost.slice(lost.length - missing);
}

/** Windows whose newest call is lost or open: they are not sent again unless asked. */
export function blockedWindows(lines: readonly CallLine[]): Set<number> {
  const outcome = new Map<string, string>();
  for (const l of lines) if (l.type === "result") outcome.set(l.id, l.outcome);
  const newest = new Map<number, string>();
  for (const l of lines) if (l.type === "intent") newest.set(l.window, l.id);
  const out = new Set<number>();
  for (const [w, id] of newest) {
    const o = outcome.get(id);
    if (o === undefined || o === "lost") out.add(w);
  }
  return out;
}

/** The newest answer of each window and attempt, keyed "window:attempt". */
export function recordedAnswers(lines: readonly CallLine[]): Map<string, AnsweredLine> {
  const where = new Map<string, string>();
  for (const l of lines) if (l.type === "intent") where.set(l.id, `${l.window}:${l.attempt}`);
  const out = new Map<string, AnsweredLine>();
  for (const l of lines) {
    if (l.type !== "result" || l.outcome !== "ok") continue;
    const at = where.get(l.id);
    if (at !== undefined) out.set(at, l);
  }
  return out;
}
