import type { Graph, ProposeOptions } from "karta";
import { proposeSameAs } from "karta";
import { type RunOptions, runSettings } from "./job.ts";
import { systemPrompt } from "./prompt.ts";
import { exercisesPrompt, exerciseWindows } from "./problems.ts";
import { DEFAULT_MAX_QUOTED_WORDS } from "./quote.ts";
import { type SplitOptions, splitBook } from "./split.ts";
import { DEFAULT_SUMMARY_CHARS } from "./summary.ts";
import type { Book, Window } from "./types.ts";

export interface Prices {
  /** US dollars per million input tokens. */
  usdPerMillionInput: number;
  usdPerMillionOutput: number;
}

export interface CostOptions {
  /** A rough rule for text to tokens. Default 4 characters a token. */
  charsPerToken?: number;
  /** Default 1500. */
  outputTokensPerWindow?: number;
  prices?: Prices;
  /** Windows already done by a saved state; they cost nothing. */
  fromWindow?: number;
}

export interface CostEstimate {
  windows: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
  /** Every window asked twice, the second time with the first answer in the conversation. */
  worstCaseCalls: number;
  worstCaseInputTokens: number;
  worstCaseOutputTokens: number;
  worstCaseCostUsd?: number;
}

/** A guess before a run: windows to go times the estimated tokens of each, and the worst case with every retry. */
export function estimateBookCost(book: Book, run: Pick<RunOptions, "split" | "maxQuotedWords" | "summaryChars" | "limits">, o: CostOptions = {}): CostEstimate {
  const settings = runSettings(run);
  const fixed = systemPrompt(book.source, settings.maxQuotedWords, settings.limits).length + settings.summaryChars + 300;
  return windowsCost(splitBook(book.text, settings.split).slice(o.fromWindow ?? 0), fixed, o);
}

/** The same guess for the problems pass over the book's exercise windows. */
export function estimateProblemsCost(
  book: Book, run: { split?: SplitOptions; chapter?: string; maxQuotedWords?: number; summaryChars?: number }, o: CostOptions = {},
): CostEstimate {
  const fixed = exercisesPrompt(book.source, run.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS).length + (run.summaryChars ?? DEFAULT_SUMMARY_CHARS) + 300;
  return windowsCost(exerciseWindows(book.text, run.split, run.chapter).slice(o.fromWindow ?? 0), fixed, o);
}

function windowsCost(windows: readonly Window[], fixed: number, o: CostOptions): CostEstimate {
  const cpt = o.charsPerToken ?? 4;
  const out = o.outputTokensPerWindow ?? 1500;
  const inputTokens = windows.reduce((n, w) => n + Math.ceil((fixed + w.text.length) / cpt), 0);
  const outputTokens = windows.length * out;
  const worstIn = 2 * inputTokens + outputTokens;
  const worstOut = 2 * outputTokens;
  return {
    windows: windows.length,
    calls: windows.length,
    inputTokens,
    outputTokens,
    worstCaseCalls: 2 * windows.length,
    worstCaseInputTokens: worstIn,
    worstCaseOutputTokens: worstOut,
    ...(o.prices ? { costUsd: usd(o.prices, inputTokens, outputTokens), worstCaseCostUsd: usd(o.prices, worstIn, worstOut) } : {}),
  };
}

/** One call per proposed same-as pair, each about 400 tokens in and 20 out. */
export function estimateJoinCost(graph: Graph, propose: ProposeOptions = {}, prices?: Prices): CostEstimate {
  const n = proposeSameAs(graph, propose).length;
  const inputTokens = n * 400;
  const outputTokens = n * 20;
  const cost = prices ? usd(prices, inputTokens, outputTokens) : undefined;
  return {
    windows: 0, calls: n, inputTokens, outputTokens, worstCaseCalls: n, worstCaseInputTokens: inputTokens, worstCaseOutputTokens: outputTokens,
    ...(cost !== undefined ? { costUsd: cost, worstCaseCostUsd: cost } : {}),
  };
}

function usd(p: Prices, input: number, output: number): number {
  return (input * p.usdPerMillionInput + output * p.usdPerMillionOutput) / 1_000_000;
}

/** The estimate in plain lines, for a person to read before saying yes. */
export function formatEstimate(e: CostEstimate): string[] {
  const money = (x: number | undefined): string => (x === undefined ? "unknown (no prices given)" : `$${x.toFixed(2)}`);
  return [
    ...(e.windows > 0 ? [`Windows to read: ${e.windows}`] : []),
    `Model calls: ${e.calls} (at most ${e.worstCaseCalls} with every retry)`,
    `Tokens: about ${e.inputTokens} in and ${e.outputTokens} out (at most ${e.worstCaseInputTokens} in and ${e.worstCaseOutputTokens} out)`,
    `Cost: about ${money(e.costUsd)} (at most ${money(e.worstCaseCostUsd)})`,
  ];
}
