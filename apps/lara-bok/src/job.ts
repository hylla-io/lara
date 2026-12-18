import { assertGraph, DEFAULT_LIMITS, emptyGraph, type Limits, shortHash } from "karta";
import { isModelError, type Message, type Model, type Request, type Response } from "uttag";
import { jsonOf, readWindowAnswer, WINDOW_SCHEMA } from "./answer.ts";
import { assemble } from "./assemble.ts";
import { blockedWindows, type CallLine, jobFiles, type LostCall, lostCalls, readCalls, recordedAnswers, sentCalls } from "./calls.ts";
import { retryMessage, systemPrompt, windowMessage } from "./prompt.ts";
import { DEFAULT_MAX_QUOTED_WORDS } from "./quote.ts";
import { DEFAULT_SEEN_GRAMS, SeenGrams } from "./seen.ts";
import { type SplitOptions, splitBook } from "./split.ts";
import { fileStore, loadState, saveState, type StateStore } from "./state.ts";
import { DEFAULT_SUMMARY_CHARS, runningSummary } from "./summary.ts";
import type { Book, JobState } from "./types.ts";

export interface RunOptions {
  book: Book;
  model: Model;
  /** The job's state folder: state.json, calls.jsonl and the ledger. A run with a state there goes on from it. */
  stateDir: string;
  store?: StateStore;
  split?: SplitOptions;
  /** For a source that may not be shared: the longest run of words copied from the book. Default 8. */
  maxQuotedWords?: number;
  summaryChars?: number;
  limits?: Limits;
  maxOutputTokens?: number;
  /** A call's cost guess before sending, written in its intent line. Default 0. */
  estimateUsd?: (request: Request) => number;
  /** Send again a window whose last call was lost in a stop. Off by default: that call may have been paid. */
  retryLost?: boolean;
  /**
   * Told of calls lost in an earlier stop, before they are marked lost; the caller counts them
   * against its cap. sent: every call of the log that was sent or may have been, lost ones too.
   */
  onLost?: (lost: readonly LostCall[], sent: number) => Promise<void>;
  /** The bound of the store of text shown so far. Default DEFAULT_SEEN_GRAMS. */
  seenGrams?: number;
  /** Told after each window is saved. */
  onWindow?: (done: number, total: number) => void;
}

/** The settings of a run, which a saved state must share to be used. */
export function runSettings(o: Pick<RunOptions, "split" | "maxQuotedWords" | "summaryChars" | "limits">): { split: SplitOptions; maxQuotedWords: number; summaryChars: number; limits: Limits } {
  return {
    split: { maxChars: o.split?.maxChars ?? 6000, overlapChars: o.split?.overlapChars ?? 400 },
    maxQuotedWords: o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS,
    summaryChars: o.summaryChars ?? DEFAULT_SUMMARY_CHARS,
    limits: o.limits ?? DEFAULT_LIMITS,
  };
}

/** Ties a state to its book, source and settings. */
export function jobKey(book: Book, settings: ReturnType<typeof runSettings>): string {
  return `${shortHash(book.text)}-${shortHash(JSON.stringify([book.source, settings]))}`;
}

const OTHER_JOB = "lara-bok: the job state belongs to another book or other settings; give another state folder";

/**
 * Reads the book window by window into a checked karta graph. Each answer is checked; a
 * refused answer is asked again once with the faults, and a second refusal skips the window
 * and records it. The state is saved after every window, so after a stop (a model error, a
 * limit, a crash) the same call goes on from the first window not done.
 *
 * Every call writes a synced intent line before it is sent and a result line, with the answer,
 * after. On a resume an answer of a window not yet saved is used again, not paid for again; an
 * intent with no result is told to onLost, counted in the usage at its estimate, and its window
 * is not sent again unless retryLost is set.
 */
export async function runBook(o: RunOptions): Promise<JobState> {
  const store = o.store ?? fileStore;
  const files = jobFiles(o.stateDir);
  const settings = runSettings(o);
  const key = jobKey(o.book, settings);
  const windows = splitBook(o.book.text, settings.split);
  const saved = await loadState(store, files.state);
  if (saved && saved.key !== key) throw new Error(OTHER_JOB);
  const logText = await store.read(files.calls);
  const calls: CallLine[] = readCalls(logText);
  if (calls.some((l) => l.type === "intent" && l.key !== key)) throw new Error(OTHER_JOB);
  const state: JobState = saved ?? {
    version: 1, key, windowsDone: 0, graph: { ...emptyGraph(), sources: [o.book.source] }, justifications: [], refused: [],
    usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
  };
  assertGraph(state.graph, { limits: settings.limits });

  // A line cut mid-write must not join the next line.
  let pendingNewline = logText !== null && logText !== "" && !logText.endsWith("\n");
  const log = async (line: CallLine): Promise<void> => {
    await store.appendSynced(files.calls, `${pendingNewline ? "\n" : ""}${JSON.stringify(line)}\n`);
    pendingNewline = false;
    calls.push(line);
  };

  const lost = lostCalls(calls);
  if (lost.length > 0) {
    await o.onLost?.(lost, sentCalls(calls));
    state.usage.lostCalls = (state.usage.lostCalls ?? 0) + lost.reduce((n, l) => n + l.requests, 0);
    state.usage.lostEstimateUsd = (state.usage.lostEstimateUsd ?? 0) + lost.reduce((n, l) => n + l.estimateUsd, 0);
    // Saved before the lines that close them: a stop between counts them twice, never not at all.
    await saveState(store, files.state, state);
    for (const l of lost) await log({ v: 1, type: "result", id: l.id, outcome: "lost" });
  }
  const blocked = blockedWindows(calls);
  const replay = recordedAnswers(calls);

  const seen = new SeenGrams(settings.maxQuotedWords, o.seenGrams ?? DEFAULT_SEEN_GRAMS);
  for (const w of windows.slice(0, state.windowsDone)) seen.add(w.text);
  const system = systemPrompt(o.book.source, settings.maxQuotedWords, settings.limits);

  const ask = async (window: number, attempt: number, request: Request): Promise<Response> => {
    const kept = replay.get(`${window}:${attempt}`);
    if (kept !== undefined) {
      replay.delete(`${window}:${attempt}`);
      return { text: kept.text, json: kept.json, model: "replayed", usage: kept.usage };
    }
    const id = `w${window}-a${attempt}-${calls.length}`;
    const estimateUsd = o.estimateUsd?.(request) ?? 0;
    const requests = Math.max(1, o.model.maxRequests?.(request) ?? 1);
    await log({ v: 1, type: "intent", id, key, window, attempt, requests, estimateUsd });
    let response: Response;
    try {
      response = await o.model.complete(request);
    } catch (e) {
      const notSent = isModelError(e) && e.kind === "refused-by-limits";
      await log({ v: 1, type: "result", id, outcome: notSent ? "not-sent" : "error" });
      throw e;
    }
    const json = jsonOf(response);
    await log({
      v: 1, type: "result", id, outcome: "ok", text: response.text, json: json ?? null,
      usage: { requests: response.usage.requests ?? 1, inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens },
    });
    return response;
  };

  for (let i = state.windowsDone; i < windows.length; i++) {
    if (blocked.has(i) && o.retryLost !== true)
      throw new Error(`lara-bok: window ${i + 1}: a call was possibly paid and its result lost in a stop; it is not sent again unless you ask with --retry-lost`);
    const window = windows[i]!;
    seen.add(window.text);
    const messages: Message[] = [user(windowMessage(o.book.source, window, runningSummary(state.graph, settings.summaryChars)))];
    let faults: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await ask(i, attempt, {
        system, messages, json: { schema: WINDOW_SCHEMA, name: "book_window" }, temperature: 0, tag: "lara-bok:window",
        ...(o.maxOutputTokens !== undefined ? { maxOutputTokens: o.maxOutputTokens } : {}),
      });
      count(state, response);
      const read = readWindowAnswer(jsonOf(response));
      const done = read.ok
        ? assemble(state.graph, read.value, { source: o.book.source, window, maxQuotedWords: settings.maxQuotedWords, limits: settings.limits, seen })
        : read;
      if (done.ok) {
        state.graph = done.graph;
        state.justifications.push(...done.justifications);
        faults = [];
        break;
      }
      faults = done.faults;
      messages.push({ role: "assistant", parts: [{ type: "text", text: response.text || JSON.stringify(response.json ?? null) }] });
      messages.push(user(retryMessage(faults)));
    }
    if (faults.length > 0) state.refused.push({ window: i, faults });
    state.windowsDone = i + 1;
    await saveState(store, files.state, state);
    o.onWindow?.(i + 1, windows.length);
  }
  return state;
}

function user(text: string): Message {
  return { role: "user", parts: [{ type: "text", text }] };
}

function count(state: JobState, response: Response): void {
  state.usage.calls += response.usage.requests ?? 1;
  state.usage.inputTokens += response.usage.inputTokens;
  state.usage.outputTokens += response.usage.outputTokens;
}
