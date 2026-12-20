import { JOIN_SYSTEM } from "../library-join.ts";
import { DEFAULT_TAG_BATCH, MAX_STATEMENT_CHARS, TAGS_SCHEMA } from "./problem-sets.ts";
import { BATCH_FOUND, BROAD_CONCEPTS, MAX_CANDIDATE_CHARS } from "./shortlist.ts";
import { DEFAULT_MAX_QUESTIONS, DEFAULT_MAX_ROUNDS, MAX_REPAIRS } from "./pieces.ts";
import { GRAPH_BUILDER_SYSTEM, SAVANT_SYSTEM, chapterQuestion, outlineQuestion } from "./prompts.ts";
import type { LoadedCourse } from "./course.ts";
import { estimateChapters } from "../split.ts";
import { DEFAULT_MAX_CHAPTERS } from "./outline.ts";
import { savantPlan } from "./savant.ts";
import { DEFAULT_PART_CONCEPTS } from "./curriculum.ts";
import type { BookProgress, Left } from "./progress.ts";
import type { DryRun, DryStage } from "./dry-run.ts";
import { DEFAULT_RETAG_BATCH, RETAG_FOUND } from "./retag.ts";
import { TOPICS } from "./topics.ts";
import { DEFAULT_STATEMENT_BATCH, STATEMENT_NOTES_GUESS, STATEMENT_REWRITE_GUESS, STATEMENTS_SCHEMA, type StatementsOwed } from "./statements.ts";
import { SECTION_BATCH } from "./statements-sections.ts";

/** A2 and B2: the statement repair's Savant question and Sonnet rewrite (course run --repair-statements). */
export type CourseStage = "A" | "B" | "A2" | "B2" | "C" | "sets" | "retag" | "D" | "E";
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
  /** A finished book: its call logs answer every call of stages A and B, so it asks nothing. */
  done?: boolean;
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
  /** Count every book as having at least this many chapters: the run's call caps use the chapter bound. A book whose outline is in its call log keeps its own count. */
  atLeastChapters?: number;
  /** What each book's call logs already hold (courseProgress); without it every call is counted. */
  progress?: ReadonlyMap<string, BookProgress>;
  /** Stage C counted from the library itself (joinCount); without it the join is guessed from chapters. */
  join?: JoinCount;
  /** Stage D counted from the graph itself (stageDCount); without it the curriculum is guessed. */
  stageD?: StageDCount;
  /** The sets stage counted from the graph itself (setsCount); without it each set is bounded by rule. */
  sets?: SetsCount;
  /** "D": stages A to C are skipped, the library as the last run left it (course run --from D). */
  from?: "D";
  /**
   * The calls of stages C to E counted by a dry run of the run itself over its call logs
   * (dryRunCourse): when given, it replaces every estimate of those stages. Made only when no
   * book has a call of stages A and B left, so the library is the one the run will join.
   */
  dryRun?: DryRun;
  /**
   * A book still has calls of stage B (a chapter worked again, or asked in parts): its new
   * concepts change the join, and so every stage after it may ask again in full. The worst case
   * then counts every window of the sets, the second pass, the curriculum and the games.
   */
  upstreamChanges?: boolean;
  /**
   * The statement repair of each book (course run --repair-statements): what its logs do not
   * answer, from the dry run when it ran (exact), else guessed from the book graphs. Without it
   * the repair asks nothing and has no line.
   */
  statements?: { owed: StatementsOwed[]; exact: boolean };
}

/** The sets stage's calls from the graph: per set, the batches of tagLayout and the input tokens of each. */
export interface SetsCount {
  sets: {
    collection: string;
    problems: number;
    /** Problems nothing scores for: not asked, untagged. */
    unscored: number;
    batches: number;
    answered: number;
    /** Input tokens of each batch still to ask, and of every batch. */
    left: number[];
    all: number[];
  }[];
  concepts: number;
  /** Where the graph was read from, in words. */
  from: string;
}

/**
 * The most input tokens one tagging call can take, by construction: the system and the schema,
 * the instructions, BATCH_FOUND found concepts and the broad ones at MAX_CANDIDATE_CHARS each,
 * and a full batch of statements cut at MAX_STATEMENT_CHARS with their names.
 */
export function tagCallBound(systemChars: number, batch = DEFAULT_TAG_BATCH): number {
  const candidates = (BATCH_FOUND + BROAD_CONCEPTS.length) * (MAX_CANDIDATE_CHARS + 1);
  const problems = batch * (MAX_STATEMENT_CHARS + 160);
  return Math.ceil((systemChars + JSON.stringify(TAGS_SCHEMA).length + 400 + candidates + problems) / 4);
}

/** Stage C's calls from the library: the batches of pairs not yet judged. */
export interface JoinCount {
  /** Batches still to ask. */
  batches: number;
  /** Fresh input tokens of one batch, on average. */
  inputTokens: number;
  /** True only for a count that is the run's own; joinCount always estimates. */
  exact: boolean;
  /** What the count rests on, in words. */
  basis: string;
}

/** Stage D's calls from the graph: one per part of a track (curriculumLayout), those whose answer the call log holds left out. */
export interface StageDCount {
  parts: number;
  answered: number;
  /** Input and output tokens of each part still to ask. */
  left: { track: string; part: number; parts: number; concepts: number; inputTokens: number; outputTokens: number }[];
  concepts: number;
  tracks: number;
  held: number;
  /** Where the graph was read from, in words. */
  from: string;
}

/** A chapter label of a typical length, for the token guess of a chapter question. */
const TYPICAL_CHAPTER = "Chapter 10. A chapter title of typical length";

/** The notional dollars Sonnet may run up by default: it runs on a Claude Code subscription, so the figure is not billed. */
export const DEFAULT_SONNET_NOTIONAL_CAP = 50;

/** Output tokens guessed per answer; stated in the plan, not facts. */
export const OUTPUT_GUESS = { outline: 1500, chapter: 4000, followUp: 800, pieces: 3000, joinPair: 150, tag: 40, wrongStep: 1500, hints: 400 } as const;

/**
 * Join candidates per concept of the smaller book, for each pair of books. From the real run of
 * seven books (December 2026): 15,366 concept pairs judged over 9,456 concepts of the smaller book
 * summed over the 21 pairs of books, so about 1.6. The plan of before took 1 and guessed 224
 * batches where the run asked 2,564.
 */
export const CANDIDATES_PER_SMALLER_CONCEPT = 1.6;

/** Output tokens guessed for one part of n concepts: the numbers, and a title for every eight or so. */
export function partOutputGuess(n: number): number {
  return 30 + Math.ceil(n * 3.5);
}

/**
 * One stage's line from the dry run: its calls are the windows the run would ask, its worst the
 * requests the stand-ins saw, or every window of the stage twice when the join may change them all.
 */
function dryLine(dry: DryRun, stage: CourseStage, what: string, outputTokens: number, all?: number): PlannedCall {
  const s: DryStage | undefined = dry.stages.find((x) => x.stage === stage);
  const calls = s?.calls ?? 0;
  const mean = calls === 0 ? 0 : Math.ceil(s!.inputTokens.reduce((k, x) => k + x, 0) / calls);
  const most = s === undefined ? 0 : Math.max(0, ...s.inputTokens);
  const worst = Math.max(s?.worstCalls ?? 0, all !== undefined ? 2 * all : 0);
  return {
    stage, model: s?.model ?? "sonnet",
    what: what + "; counted by a dry run of the run over its call logs: " + calls + " window" + (calls === 1 ? "" : "s") + " not answered in them"
      + (all !== undefined ? "; answers asked before it may change all " + all + " windows of this stage, so the worst case asks each" : ""),
    calls, worstCalls: worst, inputTokens: mean, worstInputTokens: most + outputTokens + 300, cachedInputTokens: 0, outputTokens,
  };
}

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
  for (const book of o.from === "D" ? [] : course.books) {
    const id = book.source.id;
    const done = o.progress?.get(id);
    if (done?.done === true) {
      out.push({ stage: "A", model: "savant", what: id + ": done, no calls", calls: 0, worstCalls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, done: true });
      bookConcepts.push((done.chapters ?? 0) * perChapter);
      concepts += (done.chapters ?? 0) * perChapter;
      continue;
    }
    const plan = savantPlan(book);
    const prefix = tok(SAVANT_SYSTEM.length + plan.prefix.length);
    const estimate = estimateChapters(book.text);
    // Savant's own outline, once in the call log, gives the chapters exactly.
    const known = done?.chapters;
    const n = known ?? Math.max(1, estimate.count, o.atLeastChapters ?? 0);
    const fresh: Record<"outline" | "chapterNotes" | "followUps" | "pieces", Left> = {
      outline: { calls: 1, worst: 2 }, chapterNotes: { calls: n, worst: 2 * n }, followUps: { calls: 0, worst: n * rounds * qs * 2 }, pieces: { calls: n, worst: n * ((rounds + 1) * 2 + MAX_REPAIRS) },
    };
    const left = done !== undefined && known !== undefined ? done : done !== undefined ? { ...fresh, outline: done.outline } : fresh;
    const asked = known !== undefined ? " (the outline in the call log lists " + n + " chapter" + (n === 1 ? "" : "s") + "; only calls not yet answered are counted)" : "";
    if (left.outline.worst > 0)
      out.push({ stage: "A", model: "savant", what: id + ": the outline", calls: left.outline.calls, worstCalls: left.outline.worst, inputTokens: tok(outlineQuestion().length), cachedInputTokens: prefix, outputTokens: OUTPUT_GUESS.outline });
    if (left.chapterNotes.worst > 0)
      out.push({
        stage: "A", model: "savant",
        what: id + (known !== undefined ? ": each chapter of the book's own outline" + asked : ": each chapter of the book's own outline (about " + n + " chapter" + (n === 1 ? "" : "s") + ", guessed from headings; the run uses the book's own outline)"),
        calls: left.chapterNotes.calls, worstCalls: left.chapterNotes.worst, inputTokens: tok(chapterQuestion(TYPICAL_CHAPTER, []).length) + 200, cachedInputTokens: prefix, outputTokens: OUTPUT_GUESS.chapter,
        ...(known !== undefined ? {} : {
          guess: "chapters counted from " + estimate.rule + (o.atLeastChapters !== undefined && o.atLeastChapters > estimate.count ? ", raised to " + o.atLeastChapters : "") + "; each question about 200 tokens of section names",
        }),
      });
    if (rounds > 0 && left.followUps.worst > 0)
      out.push({
        stage: "A", model: "savant", what: id + ": questions from stage B, up to " + qs + " a round, " + rounds + " rounds a chapter" + asked, calls: left.followUps.calls,
        worstCalls: left.followUps.worst, inputTokens: 100, cachedInputTokens: prefix, outputTokens: OUTPUT_GUESS.followUp, guess: "none if stage B asks nothing",
      });
    const bIn = sonnetSystem + 400 + OUTPUT_GUESS.outline + OUTPUT_GUESS.chapter;
    if (left.pieces.worst > 0)
      out.push({
        stage: "B", model: "sonnet", what: id + ": pieces of " + n + " chapter" + (n === 1 ? "" : "s") + asked, calls: left.pieces.calls, worstCalls: left.pieces.worst,
        inputTokens: bIn, worstInputTokens: bIn + rounds * qs * OUTPUT_GUESS.followUp + OUTPUT_GUESS.pieces, cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.pieces,
        guess: "the worst case adds every follow-up answer, a retry of each reply and " + MAX_REPAIRS + " repairs of single pieces a chapter",
      });
    const rework = done?.rework;
    if (rework !== undefined && rework.left.worst > 0) {
      const k = rework.chapters.length;
      out.push({
        stage: "B", model: "sonnet",
        what: id + ": " + k + " held chapter" + (k === 1 ? "" : "s") + " worked again under the item rule (" + rework.chapters.join("; ") + "); no Savant call, their notes are in the call log",
        calls: rework.left.calls, worstCalls: rework.left.worst, inputTokens: bIn, cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.pieces,
        guess: "each chapter asked once more with no question to the book; the worst case adds a retry and " + MAX_REPAIRS + " repairs of single pieces a chapter",
      });
    }
    const split = done?.split;
    if (split !== undefined && split.left.worst > 0) {
      const k = split.chapters.length;
      out.push({
        stage: "B", model: "sonnet",
        what: id + ": " + k + " chapter" + (k === 1 ? "" : "s") + " refused whole, asked again in parts of a few sections (" + split.chapters.join("; ") + "); no Savant call, their notes are in the call log",
        calls: split.left.calls, worstCalls: split.left.worst, inputTokens: bIn, cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.pieces,
        guess: "one call a part; the worst case adds a retry and " + MAX_REPAIRS + " repairs of single pieces a part",
      });
    }
    bookConcepts.push(n * perChapter);
    concepts += n * perChapter;
  }
  for (const s of o.statements?.owed ?? []) {
    const book = course.books.find((b) => b.source.id === s.book);
    if (book === undefined) continue;
    const prefix = tok(SAVANT_SYSTEM.length + savantPlan(book).prefix.length);
    const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : Math.ceil(xs.reduce((k, x) => k + x, 0) / xs.length));
    const how = o.statements!.exact ? "counted from the repair's call logs by a dry run of the run" : "guessed from the book graph on disk (books/" + s.book + ".json), as though nothing were answered; exact once stages A and B are done";
    out.push({
      stage: "A2", model: "savant",
      what: s.book + ": the statement repair, one question a chapter for the whole statements of its problems that only name their exercise (" + s.problems + " problems in " + s.chapters + " chapter" + (s.chapters === 1 ? "" : "s") + "); " + how,
      calls: s.savant.calls, worstCalls: s.savant.worst, inputTokens: mean(s.savantQuestionTokens), cachedInputTokens: s.savant.worst > 0 ? prefix : 0,
      outputTokens: mean(s.savantNumbers) * STATEMENT_NOTES_GUESS,
    });
    const fixed = sonnetSystem + tok(1000 + JSON.stringify(STATEMENTS_SCHEMA).length);
    out.push({
      stage: "B2", model: "sonnet", what: s.book + ": the statement rewrites, one call a batch of up to " + DEFAULT_STATEMENT_BATCH + " problems of a chapter, from its new notes; " + how,
      calls: s.sonnet.calls, worstCalls: s.sonnet.worst, inputTokens: fixed + mean(s.sonnetBatchTokens), worstInputTokens: fixed + Math.max(0, ...s.sonnetBatchTokens) + DEFAULT_STATEMENT_BATCH * STATEMENT_REWRITE_GUESS + 300,
      cachedInputTokens: 0, outputTokens: DEFAULT_STATEMENT_BATCH * STATEMENT_REWRITE_GUESS,
      guess: "the new notes are guessed at " + STATEMENT_NOTES_GUESS + " tokens an exercise of the chapter, and each statement out at " + STATEMENT_REWRITE_GUESS,
    });
    const by = s.bySection;
    if (by !== undefined && by.groups > 0) {
      const what = s.book + ": the statement repair's second pass, by section, of the problems the first pass left thin (" + by.problems + " problems in " + by.groups + " group"
        + (by.groups === 1 ? "" : "s") + " of up to " + SECTION_BATCH + "; " + by.skipped + " not asked, as the first notes say the book's text lacks their mathematics); counted from its call logs";
      out.push({
        stage: "A2", model: "savant", what: what + ": one Savant question a group",
        calls: by.savant.calls, worstCalls: by.savant.worst, inputTokens: mean(by.savantQuestionTokens), cachedInputTokens: by.savant.worst > 0 ? prefix : 0,
        outputTokens: mean(by.savantNumbers) * STATEMENT_NOTES_GUESS,
      });
      out.push({
        stage: "B2", model: "sonnet", what: what + ": one Sonnet rewrite a group, from its new notes",
        calls: by.sonnet.calls, worstCalls: by.sonnet.worst, inputTokens: fixed + mean(by.sonnetBatchTokens), worstInputTokens: fixed + Math.max(0, ...by.sonnetBatchTokens) + SECTION_BATCH * STATEMENT_REWRITE_GUESS + 300,
        cachedInputTokens: 0, outputTokens: SECTION_BATCH * STATEMENT_REWRITE_GUESS,
        guess: "the new notes are guessed at " + STATEMENT_NOTES_GUESS + " tokens an item of the group, and each statement out at " + STATEMENT_REWRITE_GUESS,
      });
    }
  }
  const dry = o.dryRun;
  if (o.from === "D") {
    out.push({ stage: "C", model: "sonnet", what: "stages A to C skipped (--from D): the library as the last run left it, merged again by rule", calls: 0, worstCalls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 });
  } else if (dry !== undefined) {
    out.push(dryLine(dry, "C", "the library join: batches of up to 6 pairs not yet judged, found by the run's own candidate search", 6 * OUTPUT_GUESS.joinPair));
  } else if (o.join !== undefined) {
    const j = o.join;
    out.push({
        stage: "C", model: "sonnet", what: "the library join, about " + j.batches + " batches of up to 6 pairs (" + j.basis + ")", calls: j.batches, worstCalls: 2 * j.batches,
        inputTokens: j.inputTokens, cachedInputTokens: 0, outputTokens: 6 * OUTPUT_GUESS.joinPair, ...(j.exact ? {} : { guess: "from real concept counts, not a candidate search; the run asks the pairs it finds" }),
      });
  } else {
    let pairs = 0;
    for (let i = 0; i < bookConcepts.length; i++) for (let j = i + 1; j < bookConcepts.length; j++) pairs += CANDIDATES_PER_SMALLER_CONCEPT * Math.min(bookConcepts[i]!, bookConcepts[j]!);
    const batches = Math.ceil(pairs / 6);
    if (batches > 0)
      out.push({
        stage: "C", model: "sonnet", what: "the library join, about " + batches + " batches of up to 6 pairs (a guess: no book is in the library yet)", calls: batches, worstCalls: 2 * batches,
        inputTokens: tok(JOIN_SYSTEM.length) + 6 * 120, cachedInputTokens: 0, outputTokens: 6 * OUTPUT_GUESS.joinPair,
        guess: "pairs guessed as " + CANDIDATES_PER_SMALLER_CONCEPT + " times the smaller book's concepts for each pair of books, at " + perChapter + " concepts a chapter",
      });
  }
  const bound = tagCallBound(GRAPH_BUILDER_SYSTEM.length);
  if (dry !== undefined) {
    const n = course.sets.reduce((k, s) => k + s.items.length, 0);
    const b = dry.downstreamBound;
    if (course.sets.length > 0) {
      out.push(dryLine(dry, "sets", "tags of the " + n.toLocaleString("en-US") + " problems of " + course.sets.length + " sets, first pass, batches of up to " + DEFAULT_TAG_BATCH, DEFAULT_TAG_BATCH * OUTPUT_GUESS.tag, b?.sets));
      out.push(dryLine(dry, "retag", "second pass: the problems the first left untied, batches of up to " + DEFAULT_RETAG_BATCH + " with the " + TOPICS.length + " topics and up to " + RETAG_FOUND + " concepts of the books", DEFAULT_RETAG_BATCH * OUTPUT_GUESS.tag, b?.retag));
    }
    out.push(dryLine(dry, "D", "the curriculum: one call a part of a track (at most " + DEFAULT_PART_CONCEPTS + " concepts)", partOutputGuess(DEFAULT_PART_CONCEPTS), b?.D));
    out.push(dryLine(dry, "E", "games: spot the wrong step and the hints of the olympiad problems of the week", OUTPUT_GUESS.wrongStep, b?.E));
    return out;
  }
  const again = (n: number): number => (o.upstreamChanges === true ? Math.max(n, 0) : 0);
  for (const [i, set] of course.sets.entries()) {
    const counted = o.sets?.sets[i];
    if (counted !== undefined && counted.collection === set.collection && counted.problems === set.items.length) {
      const n = counted.left.length;
      const mean = n === 0 ? 0 : Math.ceil(counted.left.reduce((k, x) => k + x, 0) / n);
      const most = counted.all.reduce((k, x) => Math.max(k, x), 0);
      out.push({
        stage: "sets", model: "sonnet",
        what: set.collection + ": tags of " + set.items.length + " problems, " + counted.batches + " batch" + (counted.batches === 1 ? "" : "es") + " of up to " + DEFAULT_TAG_BATCH
          + ", each with its own shortlist of at most " + (BATCH_FOUND + BROAD_CONCEPTS.length) + " of the " + o.sets!.concepts.toLocaleString("en-US") + " concepts, counted from " + o.sets!.from
          + (counted.unscored > 0 ? "; " + counted.unscored + " problem" + (counted.unscored === 1 ? " shares" : "s share") + " no telling word with any concept and " + (counted.unscored === 1 ? "is" : "are") + " listed untagged, not asked" : "")
          + (counted.answered > 0 ? "; " + counted.answered + " answered in the call log" : "") + (counted.all.length > 0 ? "; the largest call about " + most.toLocaleString("en-US") + " tokens in" : ""),
        calls: n, worstCalls: 2 * Math.max(n, again(counted.batches)), inputTokens: mean, worstInputTokens: (n === 0 && o.upstreamChanges !== true ? 0 : Math.max(0, ...counted.all)) + DEFAULT_TAG_BATCH * OUTPUT_GUESS.tag + 300,
        cachedInputTokens: 0, outputTokens: DEFAULT_TAG_BATCH * OUTPUT_GUESS.tag,
      });
      continue;
    }
    const n = Math.ceil(set.items.length / DEFAULT_TAG_BATCH);
    if (n === 0) continue;
    const chars = set.items.reduce((k, it) => k + Math.min(MAX_STATEMENT_CHARS, it.statement.length) + 60, 0);
    const typical = sonnetSystem + tok(400 + (BATCH_FOUND + BROAD_CONCEPTS.length) * 90) + Math.ceil(tok(chars) / n);
    out.push({
      stage: "sets", model: "sonnet", what: set.collection + ": tags of " + set.items.length + " problems, at most " + n + " batches of up to " + DEFAULT_TAG_BATCH + ", each with its own shortlist", calls: n, worstCalls: 2 * n,
      inputTokens: Math.min(typical, bound), worstInputTokens: bound + DEFAULT_TAG_BATCH * OUTPUT_GUESS.tag + 300, cachedInputTokens: 0, outputTokens: DEFAULT_TAG_BATCH * OUTPUT_GUESS.tag,
      guess: "the shortlists are made from the joined graph (merged.json); until it holds every book, each call is counted at a typical shortlist line of 90 characters and bounded by rule at "
        + bound.toLocaleString("en-US") + " tokens; problems that match no concept are not asked",
    });
  }
  if (course.sets.length > 0) {
    // Without a dry run the second pass is bounded by rule: every problem of every set in batches.
    const most = course.sets.reduce((k, s) => k + Math.ceil(s.items.length / DEFAULT_RETAG_BATCH), 0);
    const each = sonnetSystem + tok(600 + (TOPICS.length + RETAG_FOUND) * (MAX_CANDIDATE_CHARS * 0.7) + DEFAULT_RETAG_BATCH * Math.min(MAX_STATEMENT_CHARS, 500));
    out.push({
      stage: "retag", model: "sonnet", what: "second pass: the problems the first leaves untied, at most " + most + " batches of up to " + DEFAULT_RETAG_BATCH + " with the topics", calls: most, worstCalls: 2 * most,
      inputTokens: each, worstInputTokens: each + DEFAULT_RETAG_BATCH * OUTPUT_GUESS.tag + 300, cachedInputTokens: 0, outputTokens: DEFAULT_RETAG_BATCH * OUTPUT_GUESS.tag,
      guess: "until no book has a call of stages A and B left, the plan cannot replay the first pass, so every problem is counted as untied and none as answered in the call log",
    });
  }
  if (o.stageD !== undefined) {
    const d = o.stageD;
    const n = d.left.length;
    const avg = (f: (x: StageDCount["left"][number]) => number): number => (n === 0 ? 0 : Math.ceil(d.left.reduce((k, x) => k + f(x), 0) / n));
    const most = d.left.reduce((k, x) => Math.max(k, x.inputTokens), 0);
    out.push({
      stage: "D", model: "sonnet",
      what: "the curriculum: " + n + " of " + d.parts + " parts left, one call a part of a track (at most " + DEFAULT_PART_CONCEPTS + " concepts), counted from " + d.from + ": "
        + d.concepts + " concepts in " + d.tracks + " tracks" + (d.held > 0 ? ", " + d.held + " held by rule" : "") + (d.answered > 0 ? "; " + d.answered + " answered in the call log" : "")
        + (n > 0 ? "; the largest part about " + most.toLocaleString("en-US") + " tokens in" : ""),
      calls: n, worstCalls: 2 * Math.max(n, again(d.parts)), inputTokens: avg((x) => x.inputTokens), worstInputTokens: avg((x) => x.inputTokens + x.outputTokens) + 300, cachedInputTokens: 0, outputTokens: avg((x) => x.outputTokens),
    });
  } else {
    const parts = Math.max(1, Math.ceil(concepts / (DEFAULT_PART_CONCEPTS * 0.8)));
    const each = Math.min(concepts, DEFAULT_PART_CONCEPTS);
    out.push({
      stage: "D", model: "sonnet", what: "the curriculum: about " + parts + " parts, one call a part of a track", calls: parts, worstCalls: 2 * parts,
      inputTokens: sonnetSystem + 300 + each * 14, worstInputTokens: sonnetSystem + 600 + each * 14 + partOutputGuess(each), cachedInputTokens: 0, outputTokens: partOutputGuess(each),
      guess: "a guess of " + concepts + " concepts at " + perChapter + " a chapter; once the books are joined (merged.json) the plan counts the parts from the graph itself",
    });
  }
  out.push({ stage: "E", model: "sonnet", what: "spot-the-wrong-step games", calls: 1, worstCalls: 2, inputTokens: sonnetSystem + 600, cachedInputTokens: 0, outputTokens: OUTPUT_GUESS.wrongStep,
    guess: "counted as new: until no book has a call of stages A and B left, the plan does not replay the games' call log" });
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
    // The book's first call that reads it: stage A's, else the statement repair's (the cache of an earlier run is long gone).
    const prefix = plan.find((c) => (c.stage === "A" || c.stage === "A2") && c.worstCalls > 0 && c.what.startsWith(b.source.id + ":"))?.cachedInputTokens ?? 0;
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

/** What the course's two ledgers already hold: calls and dollars (reported, else estimated). */
export interface SpentSoFar {
  savant: { calls: number; usd: number };
  sonnet: { calls: number; usd: number };
}

/** The plan in lines a person reads before saying yes. */
export function formatCoursePlan(
  plan: readonly PlannedCall[], prices: CoursePrices, course: LoadedCourse,
  caps?: { maxUsd?: number; sonnetNotionalUsd?: number; maxChapters?: number; savantCalls?: number; sonnetCalls?: number; soFar?: SpentSoFar },
): string[] {
  const money = (x: number | undefined): string => (x === undefined ? "unknown (no prices given)" : "$" + x.toFixed(4));
  const n = (x: number): string => x.toLocaleString("en-US");
  const lines = ["Every call the course run would make (tokens at 4 characters a token; outputs guessed: " + Object.entries(OUTPUT_GUESS).map(([k, v]) => k + " " + v).join(", ") + "):"];
  for (const c of plan) {
    if (c.done === true) {
      lines.push("  A+B  " + c.what);
      continue;
    }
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
    + "A run whose worst case above, added to what the course has spent so far, is over either cap sends nothing.");
  lines.push("Each cap is on the course's total, not on this run's new spend: what the ledger already holds counts against it, and the calls above are only those not yet answered.");
  if (caps?.soFar !== undefined) {
    const s = caps.soFar;
    lines.push("This course so far: Savant " + s.savant.calls + " call" + (s.savant.calls === 1 ? "" : "s") + ", $" + s.savant.usd.toFixed(4) + " real; Sonnet " + s.sonnet.calls + " call"
      + (s.sonnet.calls === 1 ? "" : "s") + ", $" + s.sonnet.usd.toFixed(4) + " notional. With the worst case above: Savant at most " + money(t.savant.worstUsd === undefined ? undefined : s.savant.usd + t.savant.worstUsd)
      + ", Sonnet at most " + money(t.sonnet.worstUsd === undefined ? undefined : s.sonnet.usd + t.sonnet.worstUsd) + ".");
  }
  if (caps?.maxUsd !== undefined)
    lines.push("This run's caps: Savant $" + caps.maxUsd.toFixed(2) + " real, Sonnet $" + notional.toFixed(2) + " notional"
      + (caps.savantCalls !== undefined && caps.sonnetCalls !== undefined ? "; at most " + caps.savantCalls + " Savant and " + caps.sonnetCalls + " Sonnet calls, the worst case with " + (caps.maxChapters ?? DEFAULT_MAX_CHAPTERS) + " chapters a book" : "") + ".");
  return lines;
}
