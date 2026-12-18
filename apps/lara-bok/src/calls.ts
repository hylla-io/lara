/**
 * The call log of a job: an intent line written and synced before each paid call, and a
 * result line after it. A stop between the two leaves an intent with no result: a call that
 * may have been paid whose answer is lost. A call that failed after it was sent (a client
 * timeout, say) may have been paid too. Pure functions over the lines; call-log.ts does the I/O.
 */
import { join } from "node:path";

/** A job's passes; each keeps its own state, call log and ledger, so the caps of one never count another. */
export type Pass = "book" | "problems" | "join" | "library-join" | "whole";

/** The files of one pass of a job, all inside its state folder. The book pass keeps the plain names. */
export function jobFiles(stateDir: string, pass: Pass = "book"): { state: string; calls: string; ledger: string } {
  const p = pass === "book" ? "" : `${pass}-`;
  return { state: join(stateDir, `${p}state.json`), calls: join(stateDir, `${p}calls.jsonl`), ledger: join(stateDir, `${p}ledger.jsonl`) };
}

/** The ledger tag of one call: the pass's tag and the call's id, so a ledger entry names its intent. */
export function callTag(tag: string, id: string): string {
  return `${tag}#${id}`;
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
  /** The tag the call carries into the ledger (callTag). Absent in logs written before tags held the id. */
  tag?: string;
}

export interface CallUsage {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AnsweredLine {
  v: 1;
  type: "result";
  id: string;
  outcome: "ok";
  /** The accepted answer, kept so a window stopped before its state was saved is not paid for again. */
  text: string;
  json: unknown;
  usage: CallUsage;
  /** Items the check left out of this accepted answer; absent when none. */
  itemsAtFault?: number;
}

/** An answer the checks refused: only its hash and faults, so text copied from the book is not kept. */
export interface RefusedLine {
  v: 1;
  type: "result";
  id: string;
  outcome: "refused";
  hash: string;
  faults: string[];
  usage: CallUsage;
}

export interface ClosedLine {
  v: 1;
  type: "result";
  id: string;
  /** error: the call failed, maybe after it was paid; not-sent: limits refused it before sending; lost: told and counted on a resume. */
  outcome: "error" | "not-sent" | "lost";
}

export type CallLine = IntentLine | AnsweredLine | RefusedLine | ClosedLine;

/** A call that may have been paid and whose answer never came back to the job. */
export interface LostCall {
  id: string;
  window: number;
  attempt: number;
  requests: number;
  estimateUsd: number;
  /** stopped: no result line; failed: the call threw after it was sent. */
  how: "stopped" | "failed";
  tag?: string;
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
      && typeof o.requests === "number" && typeof o.estimateUsd === "number" && (o.tag === undefined || typeof o.tag === "string");
  if (o.type !== "result") return false;
  if (o.outcome === "ok") return typeof o.text === "string" && isUsage(o.usage);
  if (o.outcome === "refused") return typeof o.hash === "string" && Array.isArray(o.faults) && o.faults.every((f) => typeof f === "string") && isUsage(o.usage);
  return ["error", "not-sent", "lost"].includes(o.outcome as string);
}

function isUsage(u: unknown): u is CallUsage {
  if (u === null || typeof u !== "object") return false;
  const o = u as Record<string, unknown>;
  return typeof o.requests === "number" && typeof o.inputTokens === "number" && typeof o.outputTokens === "number";
}

/** The newest result outcome of each call id. */
function outcomes(lines: readonly CallLine[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of lines) if (l.type === "result") out.set(l.id, l.outcome);
  return out;
}

/** Calls possibly paid whose answer never came: intents with no result, or whose result is an error. A call closed as lost is told already. */
export function lostCalls(lines: readonly CallLine[]): LostCall[] {
  const outcome = outcomes(lines);
  return lines.flatMap((l) => {
    if (l.type !== "intent") return [];
    const o = outcome.get(l.id);
    if (o !== undefined && o !== "error") return [];
    return [{
      id: l.id, window: l.window, attempt: l.attempt, requests: l.requests, estimateUsd: l.estimateUsd,
      how: o === "error" ? ("failed" as const) : ("stopped" as const), ...(l.tag !== undefined ? { tag: l.tag } : {}),
    }];
  });
}

/**
 * The lost calls the ledger lacks, matched by the tag each call wrote into both. An entry refused
 * by limits does not count: the call was never sent. A call from an old log with no tag cannot be
 * matched and is taken as missing, so it may count twice but never not at all.
 */
export function missingFromLedger(lost: readonly LostCall[], entries: readonly { tag?: string; outcome: string }[]): LostCall[] {
  const tags = new Set(entries.flatMap((e) => (e.outcome !== "refused-by-limits" && e.tag !== undefined ? [e.tag] : [])));
  return lost.filter((l) => l.tag === undefined || !tags.has(l.tag));
}

/** Windows whose newest call is open, failed or lost: they are not sent again unless asked. */
export function blockedWindows(lines: readonly CallLine[]): Set<number> {
  const outcome = outcomes(lines);
  const newest = new Map<number, string>();
  for (const l of lines) if (l.type === "intent") newest.set(l.window, l.id);
  const out = new Set<number>();
  for (const [w, id] of newest) {
    const o = outcome.get(id);
    if (o === undefined || o === "error" || o === "lost") out.add(w);
  }
  return out;
}

/** The newest answer, accepted or refused, of each window and attempt, keyed "window:attempt". */
export function recordedAnswers(lines: readonly CallLine[]): Map<string, AnsweredLine | RefusedLine> {
  const where = new Map<string, string>();
  for (const l of lines) if (l.type === "intent") where.set(l.id, `${l.window}:${l.attempt}`);
  const out = new Map<string, AnsweredLine | RefusedLine>();
  for (const l of lines) {
    if (l.type !== "result" || (l.outcome !== "ok" && l.outcome !== "refused")) continue;
    const at = where.get(l.id);
    if (at !== undefined) out.set(at, l);
  }
  return out;
}
