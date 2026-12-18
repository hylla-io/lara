import { assertGraph, DEFAULT_LIMITS, emptyGraph, type Limits, shortHash } from "karta";
import type { Model, Request, Response } from "uttag";
import { jsonOf, readWindowAnswer, WINDOW_SCHEMA } from "./answer.ts";
import { type Assembled, assemble } from "./assemble.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, userMessage } from "./call-log.ts";
import { jobFiles, type LostCall } from "./calls.ts";
import { systemPrompt, windowMessage } from "./prompt.ts";
import { DEFAULT_MAX_QUOTED_WORDS } from "./quote.ts";
import { DEFAULT_SEEN_GRAMS, SeenGrams } from "./seen.ts";
import { type SplitOptions, splitBook } from "./split.ts";
import { fileStore, loadState, saveState, type StateStore } from "./state.ts";
import { DEFAULT_SUMMARY_CHARS, runningSummary } from "./summary.ts";
import type { Book, JobState } from "./types.ts";

/** The ledger tag of the book pass's calls; each call adds its id (callTag). */
export const WINDOW_TAG = "lara-bok:window";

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
  /** Send again a window whose last call was lost or failed. Off by default: that call may have been paid. */
  retryLost?: boolean;
  /**
   * Told of calls of an earlier run possibly paid whose answer never came (stopped, or failed
   * after sending), before they are closed; the caller counts them against its cap.
   */
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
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
 * Every call writes a synced intent line before it is sent and a result line after (see
 * CallLog). On a resume an answer of a window not yet saved is used again, not paid for again;
 * a call possibly paid whose answer never came (stopped, or failed after sending) is told to
 * onLost, counted in the usage at its estimate, and its window is not sent again unless
 * retryLost is set.
 */
export async function runBook(o: RunOptions): Promise<JobState> {
  const store = o.store ?? fileStore;
  const files = jobFiles(o.stateDir);
  const settings = runSettings(o);
  const key = jobKey(o.book, settings);
  const windows = splitBook(o.book.text, settings.split);
  const saved = await loadState(store, files.state);
  if (saved && saved.key !== key) throw new Error(OTHER_JOB);
  const log = await CallLog.open({ store, path: files.calls, key, model: o.model, tag: WINDOW_TAG, otherJob: OTHER_JOB, ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}) });
  const state: JobState = saved ?? {
    version: 1, key, windowsDone: 0, graph: { ...emptyGraph(), sources: [o.book.source] }, justifications: [], refused: [],
    usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
  };
  assertGraph(state.graph, { limits: settings.limits });
  await settleLost(log, state.usage, o.onLost, () => saveState(store, files.state, state));

  const seen = new SeenGrams(settings.maxQuotedWords, o.seenGrams ?? DEFAULT_SEEN_GRAMS);
  for (const w of windows.slice(0, state.windowsDone)) seen.add(w.text);
  const system = systemPrompt(o.book.source, settings.maxQuotedWords, settings.limits);

  for (let i = state.windowsDone; i < windows.length; i++) {
    if (log.blocked.has(i) && o.retryLost !== true) throw new Error(lostMessage(i));
    const window = windows[i]!;
    seen.add(window.text);
    const first = userMessage(windowMessage(o.book.source, window, runningSummary(state.graph, settings.summaryChars)));
    const check = (r: Response): Checked<Assembled & { ok: true }> => {
      const read = readWindowAnswer(jsonOf(r));
      if (!read.ok) return read;
      const a = assemble(state.graph, read.value, { source: o.book.source, window, maxQuotedWords: settings.maxQuotedWords, limits: settings.limits, seen });
      return a.ok ? { ok: true, value: a } : a;
    };
    const done = await askTwice(log, i, {
      system, json: { schema: WINDOW_SCHEMA, name: "book_window" }, temperature: 0,
      ...(o.maxOutputTokens !== undefined ? { maxOutputTokens: o.maxOutputTokens } : {}),
    }, first, check, (u) => addUsage(state.usage, u));
    if (done.ok) {
      state.graph = done.value.graph;
      state.justifications.push(...done.value.justifications);
    } else state.refused.push({ window: i, faults: done.faults });
    state.windowsDone = i + 1;
    await saveState(store, files.state, state);
    o.onWindow?.(i + 1, windows.length);
  }
  return state;
}
