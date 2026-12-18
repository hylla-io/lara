import { checkGraph, DEFAULT_LIMITS, type Graph, type Limits, type Problem, shortHash, toJson } from "karta";
import type { Model, Request, Response } from "uttag";
import { jsonOf } from "./answer.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "./call-log.ts";
import { jobFiles, type LostCall } from "./calls.ts";
import { EXERCISES_SCHEMA, exercisesMessage, exercisesPrompt, exerciseWindows, readExercises } from "./problems.ts";
import { DEFAULT_MAX_QUOTED_WORDS } from "./quote.ts";
import { DEFAULT_SEEN_GRAMS, SeenGrams } from "./seen.ts";
import type { SplitOptions } from "./split.ts";
import { fileStore, type StateStore } from "./state.ts";
import { DEFAULT_SUMMARY_CHARS } from "./summary.ts";
import type { Book, RefusedWindow } from "./types.ts";

/** The ledger tag of the problems pass's calls; each call adds its id. */
export const EXERCISES_TAG = "lara-bok:exercises";

export interface ProblemsOptions {
  book: Book;
  /** The book's graph, from the read pass: the concepts exercises may name. */
  graph: Graph;
  model: Model;
  /** The job's state folder; this pass keeps problems-state.json and problems-calls.jsonl there. */
  stateDir: string;
  store?: StateStore;
  split?: SplitOptions;
  /** Only the exercise sections of chapters whose heading holds this text. */
  chapter?: string;
  maxQuotedWords?: number;
  summaryChars?: number;
  limits?: Limits;
  maxOutputTokens?: number;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  seenGrams?: number;
  onWindow?: (done: number, total: number) => void;
}

/** What the problems pass has made so far; windowsDone counts exercise windows. */
export interface ProblemsState {
  version: 1;
  pass: "problems";
  key: string;
  windowsDone: number;
  problems: Problem[];
  refused: RefusedWindow[];
  usage: Usage;
}

const OTHER_JOB = "lara-bok: the problems state belongs to another book, graph or settings; give another state folder";

function problemsKey(o: Omit<ProblemsOptions, "model" | "stateDir">): string {
  const settings = {
    split: { maxChars: o.split?.maxChars ?? 6000, overlapChars: o.split?.overlapChars ?? 400 }, chapter: o.chapter ?? null,
    maxQuotedWords: o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS, summaryChars: o.summaryChars ?? DEFAULT_SUMMARY_CHARS, limits: o.limits ?? DEFAULT_LIMITS,
  };
  return `${shortHash(o.book.text)}-${shortHash(JSON.stringify([o.book.source, settings]))}-${shortHash(toJson(o.graph))}`;
}

async function loadProblemsState(store: StateStore, path: string): Promise<ProblemsState | null> {
  const text = await store.read(path);
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error("lara-bok: the problems state file is not JSON");
  }
  const s = v as Partial<ProblemsState> | null;
  if (s === null || typeof s !== "object" || s.version !== 1 || s.pass !== "problems" || typeof s.key !== "string"
    || typeof s.windowsDone !== "number" || !Array.isArray(s.problems) || !Array.isArray(s.refused) || typeof s.usage !== "object")
    throw new Error("lara-bok: the problems state file is not a lara-bok problems state of version 1");
  return s as ProblemsState;
}

/** Exercise windows a saved problems state has done for these inputs; 0 when it has none or is of other inputs. */
export async function problemsProgress(store: StateStore, stateDir: string, o: Omit<ProblemsOptions, "model" | "stateDir">): Promise<number> {
  const saved = await loadProblemsState(store, jobFiles(stateDir, "problems").state);
  return saved !== null && saved.key === problemsKey(o) ? saved.windowsDone : 0;
}

/**
 * Reads the book's exercise sections into problems for its graph: each exercise with its
 * number, the concepts it exercises, a difficulty guess, the book's answer only when it prints
 * one, and the span of its window. Stops, resumes, lost calls and the second ask work as in
 * runBook, in this pass's own files. Resolves the state and the graph with the problems added.
 */
export async function runProblems(o: ProblemsOptions): Promise<{ state: ProblemsState; graph: Graph }> {
  if (!o.graph.sources.some((s) => s.id === o.book.source.id)) throw new Error(`lara-bok: the graph holds no source "${o.book.source.id}"`);
  const store = o.store ?? fileStore;
  const files = jobFiles(o.stateDir, "problems");
  const key = problemsKey(o);
  const maxQuotedWords = o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS;
  const summaryChars = o.summaryChars ?? DEFAULT_SUMMARY_CHARS;
  const windows = exerciseWindows(o.book.text, o.split, o.chapter);
  const saved = await loadProblemsState(store, files.state);
  if (saved && saved.key !== key) throw new Error(OTHER_JOB);
  const log = await CallLog.open({ store, path: files.calls, key, model: o.model, tag: EXERCISES_TAG, otherJob: OTHER_JOB, ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}) });
  const state: ProblemsState = saved ?? { version: 1, pass: "problems", key, windowsDone: 0, problems: [], refused: [], usage: { calls: 0, inputTokens: 0, outputTokens: 0 } };
  const save = (): Promise<void> => store.write(files.state, `${JSON.stringify(state, null, 2)}\n`);
  await settleLost(log, state.usage, o.onLost, save);

  const seen = new SeenGrams(maxQuotedWords, o.seenGrams ?? DEFAULT_SEEN_GRAMS);
  for (const w of windows.slice(0, state.windowsDone)) seen.add(w.text);
  const system = exercisesPrompt(o.book.source, maxQuotedWords);
  for (let i = state.windowsDone; i < windows.length; i++) {
    if (log.blocked.has(i) && o.retryLost !== true) throw new Error(lostMessage(i));
    const window = windows[i]!;
    seen.add(window.text);
    const check = (r: Response): Checked<Problem[]> =>
      readExercises(o.graph, jsonOf(r), state.problems, { source: o.book.source, window, maxQuotedWords, seen, ...(o.limits ? { limits: o.limits } : {}) });
    const done = await askTwice(log, i, {
      system, json: { schema: EXERCISES_SCHEMA, name: "book_exercises" }, temperature: 0,
      ...(o.maxOutputTokens !== undefined ? { maxOutputTokens: o.maxOutputTokens } : {}),
    }, userMessage(exercisesMessage(o.graph, o.book.source, window, summaryChars)), check, (u) => addUsage(state.usage, u));
    if (done.ok) state.problems.push(...done.value);
    else state.refused.push({ window: window.index, faults: done.faults });
    state.windowsDone = i + 1;
    await save();
    o.onWindow?.(i + 1, windows.length);
  }
  const graph: Graph = { ...o.graph, problems: [...o.graph.problems, ...state.problems] };
  const faults = checkGraph(graph, o.limits ? { limits: o.limits } : {});
  if (faults.length > 0) throw new Error(`lara-bok: the graph with the problems is not sound: ${faults[0]!.message}`);
  return { state, graph };
}
