import { shortHash } from "karta";
import { isModelError, type Message, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "./answer.ts";
import {
  type AnsweredLine, blockedWindows, type CallLine, type CallUsage, callTag, type LostCall, lostCalls, readCalls, recordedAnswers,
  type RefusedLine,
} from "./calls.ts";
import { retryMessage } from "./prompt.ts";
import type { StateStore } from "./state.ts";

/**
 * A check's verdict. An accepted answer may still carry items the check left out
 * (itemsAtFault): the call log keeps the count, so a plan can tell a repair is still owed.
 */
export type Checked<T> = { ok: true; value: T; itemsAtFault?: number } | { ok: false; faults: string[] };

export interface Asked<T> {
  checked: Checked<T>;
  /** The answer as text, for the retry; null for a refused answer replayed from the log, whose text is not kept. */
  text: string | null;
  usage: CallUsage;
}

export interface CallLogOptions {
  store: StateStore;
  path: string;
  key: string;
  model: Model;
  /** The pass's ledger tag; each call carries it with its own id. */
  tag: string;
  estimateUsd?: (request: Request) => number;
  /** The error when the log belongs to another job. */
  otherJob: string;
  /** Older spellings of this job's key, written by an earlier version: their lines are this job's too. */
  olderKeys?: readonly string[];
}

/** Stands in for a refused answer whose text the log does not keep. */
export const WITHHELD = "(The earlier answer is not kept. Its faults follow.)";

/**
 * One pass's call log: an intent line synced before each call, then the accepted answer, or
 * only the hash and faults of a refused one. Answers in the log are replayed, not paid again.
 */
export class CallLog {
  /** Calls of an earlier run possibly paid whose answer never came: stopped, or failed after sending. */
  readonly lost: readonly LostCall[];
  /** Windows not sent again unless asked, as their newest call is open, failed or lost. */
  readonly blocked: ReadonlySet<number>;
  private readonly replay: Map<string, AnsweredLine | RefusedLine>;
  private pendingNewline: boolean;

  private constructor(private readonly o: CallLogOptions, private readonly lines: CallLine[], text: string | null) {
    this.lost = lostCalls(lines);
    this.blocked = blockedWindows(lines);
    this.replay = recordedAnswers(lines);
    // A line cut mid-write must not join the next line.
    this.pendingNewline = text !== null && text !== "" && !text.endsWith("\n");
  }

  static async open(o: CallLogOptions): Promise<CallLog> {
    const text = await o.store.read(o.path);
    const lines = readCalls(text);
    if (lines.some((l) => l.type === "intent" && l.key !== o.key && !(o.olderKeys ?? []).includes(l.key))) throw new Error(o.otherJob);
    return new CallLog(o, lines, text);
  }

  /** Closes the lost calls once they are told and counted, so a later start does not tell them again. */
  async closeLost(): Promise<void> {
    for (const l of this.lost) await this.append({ v: 1, type: "result", id: l.id, outcome: "lost" });
  }

  /** Asks once, or replays the logged answer of this window and attempt. check decides what is kept. */
  async ask<T>(window: number, attempt: number, request: Request, check: (r: Response) => Checked<T>): Promise<Asked<T>> {
    const at = `${window}:${attempt}`;
    const kept = this.replay.get(at);
    if (kept !== undefined) {
      this.replay.delete(at);
      if (kept.outcome === "refused") return { checked: { ok: false, faults: kept.faults }, text: null, usage: kept.usage };
      return { checked: check({ text: kept.text, json: kept.json, model: "replayed", usage: kept.usage }), text: kept.text, usage: kept.usage };
    }
    const id = `w${window}-a${attempt}-${this.lines.length}`;
    const tag = callTag(this.o.tag, id);
    const sent: Request = { ...request, tag };
    const estimateUsd = this.o.estimateUsd?.(sent) ?? 0;
    const requests = Math.max(1, this.o.model.maxRequests?.(sent) ?? 1);
    await this.append({ v: 1, type: "intent", id, key: this.o.key, window, attempt, requests, estimateUsd, tag });
    let response: Response;
    try {
      response = await this.o.model.complete(sent);
    } catch (e) {
      const notSent = isModelError(e) && e.kind === "refused-by-limits";
      await this.append({ v: 1, type: "result", id, outcome: notSent ? "not-sent" : "error" });
      throw e;
    }
    const usage = { requests: response.usage.requests ?? 1, inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens };
    const json = jsonOf(response);
    const text = response.text !== "" ? response.text : JSON.stringify(response.json ?? null);
    const checked = check(response);
    await this.append(
      checked.ok
        ? { v: 1, type: "result", id, outcome: "ok", text: response.text, json: json ?? null, usage, ...(checked.itemsAtFault !== undefined && checked.itemsAtFault > 0 ? { itemsAtFault: checked.itemsAtFault } : {}) }
        : { v: 1, type: "result", id, outcome: "refused", hash: shortHash(text), faults: checked.faults, usage },
    );
    return { checked, text, usage };
  }

  /** What the log holds for a window and attempt, without replaying it: "ok", "refused", or undefined when nothing. */
  recorded(window: number, attempt: number): "ok" | "refused" | undefined {
    return this.replay.get(`${window}:${attempt}`)?.outcome;
  }

  private async append(line: CallLine): Promise<void> {
    await this.o.store.appendSynced(this.o.path, `${this.pendingNewline ? "\n" : ""}${JSON.stringify(line)}\n`);
    this.pendingNewline = false;
    this.lines.push(line);
  }
}

/**
 * Asks about one window, and once more with the faults when the answer is refused. Resolves the
 * accepted value, or the faults of the second refusal.
 */
export async function askTwice<T>(
  log: CallLog, window: number, request: Omit<Request, "messages" | "tag">, first: Message, check: (r: Response) => Checked<T>,
  onUsage: (u: CallUsage) => void,
): Promise<Checked<T>> {
  return (await askTwiceAt(log, window, 0, request, first, check, onUsage)).checked;
}

/**
 * askTwice at attempts firstAttempt and firstAttempt + 1 of the window, resolving the accepted
 * answer's text too (null when refused), so a caller can go on with the conversation.
 */
export async function askTwiceAt<T>(
  log: CallLog, window: number, firstAttempt: number, request: Omit<Request, "messages" | "tag">, first: Message, check: (r: Response) => Checked<T>,
  onUsage: (u: CallUsage) => void,
): Promise<{ checked: Checked<T>; text: string | null }> {
  const messages: Message[] = [first];
  let faults: string[] = [];
  for (let attempt = firstAttempt; attempt < firstAttempt + 2; attempt++) {
    const asked = await log.ask(window, attempt, { ...request, messages: [...messages] }, check);
    onUsage(asked.usage);
    if (asked.checked.ok) return { checked: asked.checked, text: asked.text };
    faults = asked.checked.faults;
    messages.push({ role: "assistant", parts: [{ type: "text", text: asked.text ?? WITHHELD }] });
    messages.push(userMessage(retryMessage(faults)));
  }
  return { checked: { ok: false, faults }, text: null };
}

export function userMessage(text: string): Message {
  return { role: "user", parts: [{ type: "text", text }] };
}

/** What a run keeps of the calls it made, and of those possibly paid but lost. */
export interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  lostCalls?: number;
  lostEstimateUsd?: number;
}

export function addUsage(usage: Usage, u: CallUsage): void {
  usage.calls += u.requests;
  usage.inputTokens += u.inputTokens;
  usage.outputTokens += u.outputTokens;
}

/**
 * Tells the lost calls, counts them in the usage at their estimate, saves, then closes them:
 * a stop between counts them twice, never not at all.
 */
export async function settleLost(log: CallLog, usage: Usage, onLost: ((lost: readonly LostCall[]) => Promise<void>) | undefined, save: () => Promise<void>): Promise<void> {
  if (log.lost.length === 0) return;
  await onLost?.(log.lost);
  usage.lostCalls = (usage.lostCalls ?? 0) + log.lost.reduce((n, l) => n + l.requests, 0);
  usage.lostEstimateUsd = (usage.lostEstimateUsd ?? 0) + log.lost.reduce((n, l) => n + l.estimateUsd, 0);
  await save();
  await log.closeLost();
}

export function lostMessage(window: number): string {
  return `lara-bok: window ${window + 1}: a call was possibly paid and its result lost; it is not sent again unless you ask with --retry-lost`;
}
