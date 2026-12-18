import { JOIN_SYSTEM } from "../library-join.ts";
import { DEFAULT_TAG_BATCH } from "./problem-sets.ts";
import { DEFAULT_MAX_QUESTIONS, DEFAULT_MAX_ROUNDS } from "./pieces.ts";
import { GRAPH_BUILDER_SYSTEM, SAVANT_SYSTEM, chapterQuestion, outlineQuestion } from "./prompts.ts";
import type { LoadedCourse } from "./course.ts";
import { estimateChapters } from "../split.ts";
import { DEFAULT_MAX_CHAPTERS } from "./outline.ts";
import { savantPlan } from "./savant.ts";

export type CourseStage = "A" | "B" | "C" | "sets" | "D" | "E";
export type CourseModel = "savant" | "sonnet";

/** One kind of call the run would make: how many, and the tokens of each. Tokens are guesses at 4 characters a token. */
export interface PlannedCall {
  stage: CourseStage;
  model: CourseModel;
  what: string;
  /** Calls if every answer is accepted first time and no question is asked. */
  calls: number;
  /** Calls with every retry and every question round. */
  worstCalls: number;
  /** Fresh input tokens of one call. */
  inputTokens: number;
  /** Input tokens of one call that a provider may read from its cache (the book, after the book's first call). */
  cachedInputTokens: number;
  outputTokens: number;
  /** Fresh input tokens of one call in the worst case, when more than inputTokens (stage B with every follow-up answer). */
  worstInputTokens?: number;
  /** What the count rests on, when it is a guess. */
  guess?: string;
}

/** Prices in US dollars per million tokens, given by the person as flags. None is a fact of this code. */
export interface CoursePrices {
  savant?: { input: number; cachedInput: number; output: number };
  sonnet?: { input: number; output: number };
}

export interface CoursePlanOptions {
  maxRounds?: number;
  maxQuestions?: number;
  /** A guess at concepts per chapter, for the join, the tags and the curriculum before the books are read. Default 8. */
  conceptsPerChapter?: number;
  weeks?: number;
  charsPerToken?: number;
  /** Count every book as having at least this many chapters: the run's call caps use the chapter bound. */
  atLeastChapters?: number;
}

/** A chapter label of a typical length, for the token guess of a chapter question. */
const TYPICAL_CHAPTER = "Chapter 10. A chapter title of typical length";

/** The notional dollars Sonnet may run up by default: it runs on a Claude Code subscription, so the figure is not billed. */
export const DEFAULT_SONNET_NOTIONAL_CAP = 50;

/** Output tokens guessed per answer; stated in the plan, not facts. */
export const OUTPUT_GUESS = { outline: 1500, chapter: 4000, followUp: 800, pieces: 3000, joinPair: 150, tag: 40, curriculum: 6000, wrongStep: 1500, hints: 400 } as const;

/** Every call the course run would make, stage by stage. Pure: no call is made. */
export function coursePlan(course: LoadedCourse, o: CoursePlanOptions = {}): PlannedCall[] {
  const cpt = o.charsPerToken ?? 4;
  const tok = (chars: number): number => Math.ceil(chars / cpt);
  const rounds = o.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const qs = o.maxQuestions ?? DEFAULT_MAX_QUESTIONS;
  const perChapter = o.conceptsPerChapter ?? 8;
  const out: PlannedCall[] = [];
  const sonnetSystem = tok(GRAPH_BUILDER_SYSTEM.length);
  let concepts = 0;
  const bookConcepts: number[] = [];
  for (const book of course.books) {
    const plan = savantPlan(book);
    const prefix = tok(SAVANT_SYSTEM.length + plan.prefix.length);
    const estimate = estimateChapters(book.text);
    const n = Math.max(1, estimate.count, o.atLeastChapters ?? 0);
    const id = book.source.id;
    out.push({ stage: "A", model: "savant", what: id + ": the outline", calls: 1, worstCalls: 2, inputTokens: tok(outlineQuestion().length), cachedInputTokens: prefix, outputTokens: OUTPUT_GUESS.outline });
    out.push({
      stage: "A", model: "savant", what: id + ": each chapter of the book's own outline (about " + n + " chapter" + (n === 1 ? "" : "s") + ", guessed from headings; the run uses the book's own outline)",
      calls: n, worstCalls: 2 * n, inputTokens: tok(chapterQuestion(TYPICAL_CHAPTER, []).length) + 200, cachedInputTokens: prefix, outputTokens: OUTPUT_GUESS.chapter,
      guess: "chapters counted from " + estimate.rule + (o.atLeastChapters !== undefined && o.atLeastChapters > estimate.count ? ", raised to " + o.atLeastChapters : "") + "; each question about 200 tokens of section names",
    });
    if (rounds > 0)
      out.push({
        stage: "A", model: "savant", what: id + ": questions from stage B, up to " + qs + " a round, " + rounds + " rounds a chapter", calls: 0,
        worstCalls: n * rounds * qs * 2, inputTokens: 100, cachedInputTokens: prefix, outputTokens: OUTPUT_GUESS.followUp, guess: "none if stage B asks nothing",
      });
    const bIn = sonnetSystem + 400 + OUTPUT_GUESS.outline + OUTPUT_GUESS.chapter;
    out.push({
      stage: "B", model: "sonnet", what: id + ": pieces of " + n + " chapter" + (n === 1 ? "" : "s"), calls: n, worstCalls: n * (rounds + 1) * 2,
      inputTokens: bIn, worstInputTokens: bIn + rounds * qs * OUTPUT_GUESS.followUp + OUTPUT_GUESS.pieces, cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.pieces,
      guess: "the worst case adds every follow-up answer, and a repair's first answer",
    });
    bookConcepts.push(n * perChapter);
    concepts += n * perChapter;
  }
  let pairs = 0;
  for (let i = 0; i < bookConcepts.length; i++) for (let j = i + 1; j < bookConcepts.length; j++) pairs += Math.min(bookConcepts[i]!, bookConcepts[j]!);
  const batches = Math.ceil(pairs / 6);
  if (batches > 0)
    out.push({
      stage: "C", model: "sonnet", what: "the library join, " + batches + " batches of up to 6 pairs", calls: batches, worstCalls: 2 * batches,
      inputTokens: tok(JOIN_SYSTEM.length) + 6 * OUTPUT_GUESS.joinPair, cachedInputTokens: 0, outputTokens: 6 * OUTPUT_GUESS.joinPair,
      guess: "pairs guessed as the smaller book's concepts for each pair of books, at " + perChapter + " concepts a chapter",
    });
  const menu = concepts * 25;
  for (const set of course.sets) {
    const n = Math.ceil(set.items.length / DEFAULT_TAG_BATCH);
    if (n === 0) continue;
    const chars = set.items.reduce((k, it) => k + it.statement.length, 0);
    out.push({
      stage: "sets", model: "sonnet", what: set.collection + ": tags of " + set.items.length + " problems", calls: n, worstCalls: 2 * n,
      inputTokens: sonnetSystem + menu + Math.ceil(tok(chars) / n), cachedInputTokens: 0, outputTokens: DEFAULT_TAG_BATCH * OUTPUT_GUESS.tag,
    });
  }
  const problems = course.sets.reduce((k, s) => k + s.items.length, 0) + concepts;
  out.push({
    stage: "D", model: "sonnet", what: "the curriculum", calls: 1, worstCalls: 2, inputTokens: sonnetSystem + 800 + concepts * 40 + problems * 30, cachedInputTokens: 0,
    outputTokens: OUTPUT_GUESS.curriculum,
  });
  out.push({ stage: "E", model: "sonnet", what: "spot-the-wrong-step games", calls: 1, worstCalls: 2, inputTokens: sonnetSystem + 600, cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.wrongStep });
  const olympiad = course.sets.filter((s) => s.kind === "olympiad").reduce((k, s) => k + s.items.length, 0);
  const weeks = Math.min(o.weeks ?? 4, olympiad);
  if (weeks > 0)
    out.push({
      stage: "E", model: "sonnet", what: "hints for " + weeks + " olympiad problems of the week", calls: weeks, worstCalls: 2 * weeks, inputTokens: sonnetSystem + 600,
      cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.hints, guess: "only problems the tags fit into the graph are used",
    });
  return out;
}

export interface PlanCost {
  /** Dollars if each book's prefix is cached after its first Savant call; undefined without that model's prices. */
  usd?: number;
  /** Dollars with every retry and question, and no cache. */
  worstUsd?: number;
}

/** The cost of one planned line: the expected calls read the cached part at the cached price after the first of the book. */
export function lineCost(c: PlannedCall, prices: CoursePrices): PlanCost {
  const m = 1_000_000;
  if (c.model === "savant") {
    const p = prices.savant;
    if (p === undefined) return {};
    const expected = c.calls * (c.inputTokens * p.input + c.cachedInputTokens * p.cachedInput + c.outputTokens * p.output) / m;
    const worst = c.worstCalls * ((c.inputTokens + c.cachedInputTokens + c.outputTokens) * p.input + c.outputTokens * p.output) / m;
    return { usd: expected, worstUsd: worst };
  }
  const p = prices.sonnet;
  if (p === undefined) return {};
  return {
    usd: c.calls * (c.inputTokens * p.input + c.outputTokens * p.output) / m,
    worstUsd: c.worstCalls * (((c.worstInputTokens ?? c.inputTokens) + 200) * p.input + c.outputTokens * p.output) / m,
  };
}

export interface ModelTotals {
  calls: number;
  worstCalls: number;
  /** Undefined without this model's prices. Sonnet's dollars are notional: it runs on a Claude Code subscription. */
  usd?: number;
  worstUsd?: number;
}

export interface PlanTotals {
  calls: number;
  worstCalls: number;
  usd?: number;
  worstUsd?: number;
  savant: ModelTotals;
  sonnet: ModelTotals;
  /** The first call of each book reads its prefix fresh; lineCost counts it as cached, so this adds the difference. */
  prefixFreshUsd?: number;
}

/** Totals of the plan; dollars only when every model in the plan has prices. */
export function planTotals(plan: readonly PlannedCall[], prices: CoursePrices, course: LoadedCourse): PlanTotals {
  const calls = plan.reduce((n, c) => n + c.calls, 0);
  const worstCalls = plan.reduce((n, c) => n + c.worstCalls, 0);
  const s = prices.savant;
  const fresh = s === undefined ? 0 : course.books.reduce((n, b) => {
    const prefix = plan.find((c) => c.stage === "A" && c.what.startsWith(b.source.id + ":"))?.cachedInputTokens ?? 0;
    return n + prefix * (s.input - s.cachedInput) / 1_000_000;
  }, 0);
  const of = (model: "savant" | "sonnet"): ModelTotals => {
    const mine = plan.filter((c) => c.model === model);
    const t: ModelTotals = { calls: mine.reduce((n, c) => n + c.calls, 0), worstCalls: mine.reduce((n, c) => n + c.worstCalls, 0) };
    if (prices[model] === undefined) return t;
    return {
      ...t, usd: mine.reduce((n, c) => n + (lineCost(c, prices).usd ?? 0), 0) + (model === "savant" ? fresh : 0),
      worstUsd: mine.reduce((n, c) => n + (lineCost(c, prices).worstUsd ?? 0), 0),
    };
  };
  const savant = of("savant");
  const sonnet = of("sonnet");
  const priced = plan.every((c) => (c.model === "savant" ? prices.savant : prices.sonnet) !== undefined);
  if (!priced) return { calls, worstCalls, savant, sonnet };
  const usd = (savant.usd ?? 0) + (sonnet.usd ?? 0);
  const worstUsd = (savant.worstUsd ?? 0) + (sonnet.worstUsd ?? 0);
  return { calls, worstCalls, usd, worstUsd, prefixFreshUsd: fresh, savant, sonnet };
}

/** The plan in lines a person reads before saying yes. */
export function formatCoursePlan(
  plan: readonly PlannedCall[], prices: CoursePrices, course: LoadedCourse, caps?: { maxUsd?: number; sonnetNotionalUsd?: number; maxChapters?: number; savantCalls?: number; sonnetCalls?: number },
): string[] {
  const money = (x: number | undefined): string => (x === undefined ? "unknown (no prices given)" : "$" + x.toFixed(4));
  const n = (x: number): string => x.toLocaleString("en-US");
  const lines = ["Every call the course run would make (tokens at 4 characters a token; outputs guessed: " + Object.entries(OUTPUT_GUESS).map(([k, v]) => k + " " + v).join(", ") + "):"];
  for (const c of plan) {
    const cost = lineCost(c, prices);
    lines.push(
      "  " + c.stage.padEnd(4) + " " + c.model.padEnd(6) + " " + c.what + ": " + c.calls + " call" + (c.calls === 1 ? "" : "s") + " (at most " + c.worstCalls + "), each about "
        + n(c.inputTokens) + " tokens in" + (c.worstInputTokens !== undefined ? " (up to " + n(c.worstInputTokens) + ")" : "") + (c.cachedInputTokens > 0 ? " + " + n(c.cachedInputTokens) + " of book (cached after the book's first call)" : "")
        + " and " + n(c.outputTokens) + " out; " + money(cost.usd) + " (at most " + money(cost.worstUsd) + ")" + (c.guess !== undefined ? ". Guess: " + c.guess : ""),
    );
  }
  const t = planTotals(plan, prices, course);
  const notional = caps?.sonnetNotionalUsd ?? DEFAULT_SONNET_NOTIONAL_CAP;
  lines.push("  savant: " + t.savant.calls + " calls, at most " + t.savant.worstCalls + "; about " + money(t.savant.usd) + ", at most " + money(t.savant.worstUsd) + " in real dollars, capped by --yes-spend-up-to");
  lines.push("  sonnet: " + t.sonnet.calls + " calls, at most " + t.sonnet.worstCalls + "; about " + money(t.sonnet.usd) + ", at most " + money(t.sonnet.worstUsd)
    + " notional (a Claude Code subscription), capped by --sonnet-notional-cap (default $" + DEFAULT_SONNET_NOTIONAL_CAP + ")");
  lines.push("Total: " + t.calls + " calls (at most " + t.worstCalls + "). Savant's dollars are about " + money(t.savant.usd) + " if the cache holds, at most " + money(t.savant.worstUsd) + " with no cache, every retry and every question; Sonnet's are notional.");
  lines.push("Prices: as given by the flags; this code states none as fact.");
  lines.push("Chapters: the plan only guesses them from headings; the run asks Savant for the book's outline and asks about each of its chapters. An outline of more than "
    + (caps?.maxChapters ?? DEFAULT_MAX_CHAPTERS) + " chapters (--max-chapters) stops the run.");
  lines.push("Caps of a run: --yes-spend-up-to caps Savant's real dollars (ledger course-ledger.jsonl); --sonnet-notional-cap caps Sonnet's notional dollars (ledger course-sonnet-ledger.jsonl). "
    + "A run whose worst case above is over either cap sends nothing.");
  if (caps?.maxUsd !== undefined)
    lines.push("This run's caps: Savant $" + caps.maxUsd.toFixed(2) + " real, Sonnet $" + notional.toFixed(2) + " notional"
      + (caps.savantCalls !== undefined && caps.sonnetCalls !== undefined ? "; at most " + caps.savantCalls + " Savant and " + caps.sonnetCalls + " Sonnet calls, the worst case with " + (caps.maxChapters ?? DEFAULT_MAX_CHAPTERS) + " chapters a book" : "") + ".");
  return lines;
}
