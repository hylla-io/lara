import { assertGraph, DEFAULT_LIMITS, emptyGraph, type Limits, shortHash } from "karta";
import type { Message, Model, Response } from "uttag";
import { jsonOf, readWindowAnswer, WINDOW_SCHEMA } from "./answer.ts";
import { assemble } from "./assemble.ts";
import { retryMessage, systemPrompt, windowMessage } from "./prompt.ts";
import { DEFAULT_MAX_QUOTED_WORDS } from "./quote.ts";
import { type SplitOptions, splitBook } from "./split.ts";
import { fileStore, loadState, saveState, type StateStore } from "./state.ts";
import { DEFAULT_SUMMARY_CHARS, runningSummary } from "./summary.ts";
import type { Book, JobState } from "./types.ts";

export interface RunOptions {
  book: Book;
  model: Model;
  /** Where the job state is kept; a run with a state there goes on from it. */
  statePath: string;
  store?: StateStore;
  split?: SplitOptions;
  /** For a source that may not be shared: the longest run of words copied from the book. Default 8. */
  maxQuotedWords?: number;
  summaryChars?: number;
  limits?: Limits;
  maxOutputTokens?: number;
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

/**
 * Reads the book window by window into a checked karta graph. Each answer is checked; a
 * refused answer is asked again once with the faults, and a second refusal skips the window
 * and records it. The state is saved after every window, so after a stop (a model error, a
 * limit, a crash) the same call goes on from the first window not done.
 */
export async function runBook(o: RunOptions): Promise<JobState> {
  const store = o.store ?? fileStore;
  const settings = runSettings(o);
  const key = jobKey(o.book, settings);
  const windows = splitBook(o.book.text, settings.split);
  const saved = await loadState(store, o.statePath);
  if (saved && saved.key !== key) throw new Error("lara-bok: the job state belongs to another book or other settings; give another state path");
  const state: JobState = saved ?? {
    version: 1, key, windowsDone: 0, graph: { ...emptyGraph(), sources: [o.book.source] }, justifications: [], refused: [],
    usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
  };
  assertGraph(state.graph, { limits: settings.limits });
  const system = systemPrompt(o.book.source, settings.maxQuotedWords, settings.limits);

  for (let i = state.windowsDone; i < windows.length; i++) {
    const window = windows[i]!;
    const messages: Message[] = [user(windowMessage(o.book.source, window, runningSummary(state.graph, settings.summaryChars)))];
    let faults: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await o.model.complete({
        system, messages, json: { schema: WINDOW_SCHEMA, name: "book_window" }, temperature: 0, tag: "lara-bok:window",
        ...(o.maxOutputTokens !== undefined ? { maxOutputTokens: o.maxOutputTokens } : {}),
      });
      count(state, response);
      const read = readWindowAnswer(jsonOf(response));
      const done = read.ok
        ? assemble(state.graph, read.value, { source: o.book.source, window, maxQuotedWords: settings.maxQuotedWords, limits: settings.limits })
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
    await saveState(store, o.statePath, state);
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
