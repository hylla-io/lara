/**
 * The statement repair: problems whose statement only names the exercise ("Evaluate the limit of
 * a polynomial algebraically.") are posed again from the book. Stage A of the first runs asked
 * Savant for each exercise's number and where its answer is, never its statement, and its logs
 * replay by slot, so those books keep their old notes. This pass asks only the chapters that hold
 * such problems: one new Savant question a chapter for the whole statements of the listed
 * exercises, then one Sonnet call a batch to rewrite only those statements from the new notes.
 * Each has its own call log and slots, so the logs of stages A and B replay as they are, and every
 * later stage too: a statement is in no message of stages C to E. Ids, concept ties, hints and
 * solutions are kept; a statement that cannot be recovered keeps its old text and is listed.
 */
import { type Graph, type Problem, shortHash, sourceMayShare, thinStatement } from "karta";
import { checkJson, type JsonSchema, type Message, type Model, type Request, type Response } from "uttag";
import { jsonOf } from "../answer.ts";
import { clip, copyFaults } from "../assemble.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { DEFAULT_MAX_QUOTED_WORDS, words } from "../quote.ts";
import { SeenGrams, type SeenText } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Book } from "../types.ts";
import { numberInNotes } from "./notes-match.ts";
import type { ChapterProblems, Held } from "./pieces.ts";
import type { Left } from "./progress.ts";
import { GRAPH_BUILDER_SYSTEM, SAVANT_SYSTEM, statementsQuestion } from "./prompts.ts";
import { savantPlan } from "./savant.ts";
import { labelInNotes, notesSayLacking, SECTION_STATEMENTS_SAVANT_TAG, SECTION_STATEMENTS_TAG, sectionGroups, type SectionGroup, sectionsLogKey, sectionStatementsQuestion } from "./statements-sections.ts";

/** Ledger tags of the repair's calls: Savant's question, Sonnet's rewrite. */
export const STATEMENTS_SAVANT_TAG = "lara-bok:course-statements-savant";
export const STATEMENTS_TAG = "lara-bok:course-statements";
/** Problems a Sonnet call rewrites, at most. */
export const DEFAULT_STATEMENT_BATCH = 25;
/** The most batches a chapter may have: the slots leave room for this many. */
export const MAX_STATEMENT_BATCHES = 100;
/** Tokens guessed for one exercise in Savant's new notes: its statement in LaTeX, its number and section. Stated in the plan, not a fact. */
export const STATEMENT_NOTES_GUESS = 150;
/** Tokens guessed for one rewritten statement. */
export const STATEMENT_REWRITE_GUESS = 100;
/** The longest statement taken; a longer one is refused. */
export const MAX_STATEMENT_CHARS = 2000;
/** Call-log slots: Savant's question about chapter c; Sonnet's batch b of chapter c. */
export const STATEMENT_SLOTS = {
  savant: (c: number): number => c,
  sonnet: (c: number, batch: number): number => c * MAX_STATEMENT_BATCHES + batch,
} as const;

/**
 * The key of a book's repair logs. It names the book's text and id, not its licence record: a
 * licence corrected in course.json changes how a rewrite is checked, not what was asked.
 */
export function statementsLogKey(book: Book, which: "savant" | "sonnet"): string {
  return `${shortHash(book.text)}-${shortHash(JSON.stringify([book.source.id, which, "course-statements-v1"]))}`;
}

/** "Exercise Try It #2: Evaluate..." gives "Try It #2"; stage B writes every book problem so. */
const LABELLED = /^\s*Exercise\s+([^:\n]{1,40}):\s*/u;

/** A problem to repair: its id, the number stage B printed, and its statement as it is now. */
export interface StatementTarget {
  id: string;
  number: string;
  /** The whole text as stage B wrote it, label included. */
  text: string;
  section?: string;
}

/** The chapters holding problems whose statement only names the exercise (thinStatement), each with those problems in order. */
export function statementTargets(graph: Graph, chapters: readonly ChapterProblems[]): { chapter: ChapterProblems; targets: StatementTarget[] }[] {
  const byId = new Map(graph.problems.map((p) => [p.id, p]));
  const out: { chapter: ChapterProblems; targets: StatementTarget[] }[] = [];
  for (const chapter of chapters) {
    const targets: StatementTarget[] = [];
    for (const id of chapter.problems) {
      const p = byId.get(id);
      if (p === undefined) continue;
      const text = statementText(p);
      const number = LABELLED.exec(text)?.[1]?.trim();
      if (number === undefined || !thinStatement(text)) continue;
      targets.push({ id, number, text, ...(p.span?.section !== undefined ? { section: p.span.section } : {}) });
    }
    if (targets.length > 0) out.push({ chapter, targets });
  }
  return out;
}

const statementText = (p: Problem): string => p.statement.map((b) => (b.kind === "text" ? b.text : "")).join(" ").trim();

/** A list in batches of at most size, in order. */
export function batches<T>(items: readonly T[], size: number = DEFAULT_STATEMENT_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const STATEMENTS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["statements"],
  properties: {
    statements: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["ref", "statement"], properties: { ref: { type: "string" }, statement: { type: ["string", "null"] } } },
    },
  },
};

export interface StatementsMessageInput {
  bookTitle: string;
  chapter: string;
  mayShare: boolean;
  maxQuotedWords: number;
  targets: readonly StatementTarget[];
  notes: string;
}

/** The task of one rewrite call: only the listed exercises, from the reader's new notes. */
export function statementsMessage(i: StatementsMessageInput): string {
  return [
    `Task: rewrite the statement of each exercise below, from the reader's new notes on the chapter "${i.chapter}" of "${i.bookTitle}".`,
    "For each exercise give its ref exactly as listed (p1, p2, ...) and its statement: what the learner must do, with every expression, equation, function and given value the notes give, the mathematics in LaTeX between $ signs, in the book's notation.",
    "Books number exercises again in each section: match each by its number and its section.",
    i.mayShare
      ? "This book may be shared: you may keep its wording. The problem keeps its place in the book, which credits it."
      : `This book may not be shared: say each statement in your own words, never more than ${i.maxQuotedWords} words in a row from it; keep the mathematics exact.`,
    "When the notes do not give an exercise's statement, set its statement to null. Never make up an expression or a value.",
    "The exercises, with the statements they have now:",
    i.targets.map((t, k) => `- p${k + 1}: exercise ${t.number}${t.section !== undefined ? `, section ${t.section}` : ""}: ${t.text.replace(LABELLED, "")}`).join("\n"),
    "The reader's new notes:\n<<<\n" + i.notes + "\n>>>",
  ].join("\n\n");
}

export interface StatementsContext {
  mayShare: boolean;
  notes: string;
  maxQuotedWords: number;
  seen?: SeenText;
  /** How a statement's exercise is found in the notes; the first pass's own when not given (numberInNotes of its number). */
  numberMatch?: (t: StatementTarget, notes: string) => boolean;
}

export interface StatementsChecked {
  /** The new statement of each asked problem, by id, without its label. */
  fixed: Map<string, string>;
  /** Each asked problem not rewritten, by id, with why. */
  left: Map<string, string[]>;
}

/** The fault line that says a reply was refused whole because more than half of its statements fail. */
export const MORE_THAN_HALF_STATEMENTS = "more than half of the statements fail, so the whole reply is refused";

/**
 * Checks one rewrite; asked[k] is ref p(k+1). A statement is taken only when it poses the
 * exercise (thinStatement says no), its ref was asked, its number is printed in the new notes,
 * and, for a book that may not be shared, it copies at most maxQuotedWords words in a row from
 * the book. One that fails is left with its faults and keeps its old text; the reply is refused
 * whole only for the wrong shape or when more than half of the statements given fail.
 */
export function checkStatements(json: unknown, asked: readonly StatementTarget[], ctx: StatementsContext): Checked<StatementsChecked> {
  const shape = checkJson(STATEMENTS_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const given = (json as { statements: { ref: string; statement: string | null }[] }).statements;
  const fixed = new Map<string, string>();
  const left = new Map<string, string[]>();
  const faults: string[] = [];
  let judged = 0;
  let failed = 0;
  const done = new Set<number>();
  for (const g of given) {
    const ref = g.ref.trim();
    const k = /^p(\d+)$/u.test(ref) ? Number(ref.slice(1)) - 1 : -1;
    const t = asked[k];
    if (t === undefined || done.has(k)) {
      faults.push(t === undefined ? `ref "${clip(ref)}" was not asked; give only the refs listed` : `ref "${ref}" is given twice; give each once`);
      judged++;
      failed++;
      continue;
    }
    done.add(k);
    if (g.statement === null || g.statement.trim() === "") {
      left.set(t.id, ["the reader's new notes give no statement for it"]);
      continue;
    }
    judged++;
    const s = g.statement.trim();
    const n = clip(t.number);
    const f: string[] = [];
    if (thinStatement(s)) f.push(`${ref} (exercise ${n}): the statement still names the exercise without posing it; give the whole statement with its mathematics, or null`);
    if (s.length > MAX_STATEMENT_CHARS) f.push(`${ref} (exercise ${n}): the statement has ${s.length} characters, at most ${MAX_STATEMENT_CHARS}`);
    if (!(ctx.numberMatch ?? firstPassMatch)(t, ctx.notes)) f.push(`${ref}: exercise ${n} is not printed in the reader's new notes`);
    if (!ctx.mayShare) f.push(...copyFaults([{ name: "", fields: [{ name: `${ref} (exercise ${n}) statement`, text: s }] }], "", ctx.maxQuotedWords, ctx.seen));
    if (f.length > 0) {
      faults.push(...f);
      left.set(t.id, f);
      failed++;
    } else fixed.set(t.id, s);
  }
  for (const t of asked) if (!fixed.has(t.id) && !left.has(t.id)) left.set(t.id, ["the rewrite did not give it"]);
  if (judged > 0 && failed * 2 > judged) return { ok: false, faults: [...faults, `${failed} of ${given.length} statements fail: ${MORE_THAN_HALF_STATEMENTS}`] };
  return { ok: true, value: { fixed, left }, ...(failed > 0 ? { itemsAtFault: failed } : {}) };
}

const firstPassMatch = (t: StatementTarget, notes: string): boolean => numberInNotes(t.number, notes, "any-form");

export interface StatementRepairOptions {
  book: Book;
  /** The book's graph from stage B, and its chapters with the problems of each. */
  graph: Graph;
  chapters: readonly ChapterProblems[];
  savant: Model;
  sonnet: Model;
  store: StateStore;
  /** The repair's two call logs. */
  savantCalls: string;
  sonnetCalls: string;
  /**
   * The second pass's two call logs (statements-sections.ts). Given, the problems the first pass
   * left thin are asked again by section once the first pass's logs answer every call of the book.
   */
  sectionSavantCalls?: string;
  sectionSonnetCalls?: string;
  /** Ask the calls the logs do not answer. False: replay what the logs hold and ask nothing, so a later run keeps the repaired statements. */
  ask: boolean;
  batchSize?: number;
  maxQuotedWords?: number;
  estimateSavantUsd?: (request: Request) => number;
  estimateSonnetUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
}

/** What the repair would still ask, read from its logs before it asks: the calls if every answer is taken first time, and the worst. */
export interface StatementsOwed {
  book: string;
  /** Chapters holding thin problems, and those problems. */
  chapters: number;
  problems: number;
  savant: Left;
  sonnet: Left;
  /**
   * Input tokens, at 4 characters a token, of each Savant question still owed (the book itself not
   * counted), and of each owed Sonnet batch: the problems it lists and its chapter's new notes at
   * STATEMENT_NOTES_GUESS an exercise (the system and the task's fixed lines not counted).
   */
  savantQuestionTokens: number[];
  sonnetBatchTokens: number[];
  /** Exercise numbers in each owed Savant question, for the output guess. */
  savantNumbers: number[];
  /** The second pass, by section: counted from its logs once the first pass is done; absent before. */
  bySection?: SectionOwed;
}

/** What the second pass would still ask, from its logs: one Savant question and one Sonnet rewrite a group. */
export interface SectionOwed {
  /** Groups and the problems in them; problems not asked as the first notes say the book's text lacks their mathematics. */
  groups: number;
  problems: number;
  skipped: number;
  savant: Left;
  sonnet: Left;
  savantQuestionTokens: number[];
  sonnetBatchTokens: number[];
  /** Problems in each owed group, for the output guess. */
  savantNumbers: number[];
}

export interface StatementRepairResult {
  graph: Graph;
  held: Held[];
  /** Thin problems found, and of those the ones rewritten. */
  found: number;
  rewritten: number;
  owed: StatementsOwed;
  usage: { savant: Usage; sonnet: Usage };
}

type SlotState = { state: "accepted" } | { state: "given-up" } | { state: "open"; left: Left };

/** One window as askTwice sees it, from the log alone. */
function slotState(log: CallLog, window: number): SlotState {
  const first = log.recorded(window, 0);
  const second = log.recorded(window, 1);
  if (first === "ok" || second === "ok") return { state: "accepted" };
  if (second !== undefined) return { state: "given-up" };
  return { state: "open", left: first !== undefined ? { calls: 1, worst: 1 } : { calls: 1, worst: 2 } };
}

const tokens = (chars: number): number => Math.ceil(chars / 4);

/** An exercise as the Savant question lists it: its number, and its section when known, as books number exercises again in each section. */
const listed = (t: Pick<StatementTarget, "number" | "section">): string => t.number + (t.section !== undefined ? " (section " + t.section + ")" : "");

/**
 * The statement repair for one book. Replays every answer its two logs hold; with ask, asks what
 * they do not. Pure but for the logs: the same graph and logs give the same graph.
 */
export async function repairStatements(o: StatementRepairOptions): Promise<StatementRepairResult> {
  const found = statementTargets(o.graph, o.chapters);
  const book = o.book.source.id;
  const usage = { savant: { calls: 0, inputTokens: 0, outputTokens: 0 } as Usage, sonnet: { calls: 0, inputTokens: 0, outputTokens: 0 } as Usage };
  const owed: StatementsOwed = {
    book, chapters: found.length, problems: found.reduce((n, f) => n + f.targets.length, 0), savant: { calls: 0, worst: 0 }, sonnet: { calls: 0, worst: 0 },
    savantQuestionTokens: [], sonnetBatchTokens: [], savantNumbers: [],
  };
  const none: StatementRepairResult = { graph: o.graph, held: [], found: owed.problems, rewritten: 0, owed, usage };
  if (found.length === 0) return none;
  const size = o.batchSize ?? DEFAULT_STATEMENT_BATCH;
  if (!Number.isInteger(size) || size < 1) throw new Error("the statement batch size must be a whole number of at least 1");
  const savantLog = await CallLog.open({
    store: o.store, path: o.savantCalls, key: statementsLogKey(o.book, "savant"), model: o.savant, tag: STATEMENTS_SAVANT_TAG,
    otherJob: "lara-bok: the statement repair's Savant call log belongs to another book; give another course folder",
    ...(o.estimateSavantUsd ? { estimateUsd: o.estimateSavantUsd } : {}),
  });
  const sonnetLog = await CallLog.open({
    store: o.store, path: o.sonnetCalls, key: statementsLogKey(o.book, "sonnet"), model: o.sonnet, tag: STATEMENTS_TAG,
    otherJob: "lara-bok: the statement repair's Sonnet call log belongs to another book; give another course folder",
    ...(o.estimateSonnetUsd ? { estimateUsd: o.estimateSonnetUsd } : {}),
  });
  await settleLost(savantLog, usage.savant, o.onLost, async () => {});
  await settleLost(sonnetLog, usage.sonnet, o.onLost, async () => {});

  // What is owed, from the logs alone, before anything is asked: the plan's count.
  const add = (into: Left, more: Left): void => {
    into.calls += more.calls;
    into.worst += more.worst;
  };
  for (const { chapter, targets } of found) {
    const parts = batches(targets, size);
    if (parts.length > MAX_STATEMENT_BATCHES) throw new Error("lara-bok: " + book + ": " + chapter.label + " has more than " + MAX_STATEMENT_BATCHES * size + " problems to repair");
    const asked = slotState(savantLog, STATEMENT_SLOTS.savant(chapter.index));
    if (asked.state === "given-up") continue;
    if (asked.state === "open") {
      add(owed.savant, asked.left);
      owed.savantQuestionTokens.push(tokens(statementsQuestion(chapter.label, targets.map(listed)).length));
      owed.savantNumbers.push(targets.length);
    }
    for (const [b, part] of parts.entries()) {
      const s = asked.state === "open" ? { state: "open" as const, left: { calls: 1, worst: 2 } } : slotState(sonnetLog, STATEMENT_SLOTS.sonnet(chapter.index, b));
      if (s.state !== "open") continue;
      add(owed.sonnet, s.left);
      owed.sonnetBatchTokens.push(tokens(part.reduce((n, t) => n + t.text.length + 40, 0)) + targets.length * STATEMENT_NOTES_GUESS);
    }
  }

  const mayShare = sourceMayShare(o.book.source);
  const maxQuotedWords = o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS;
  let seen: SeenGrams | undefined;
  const seenOf = (): SeenGrams => {
    if (seen === undefined) {
      seen = new SeenGrams(maxQuotedWords, Math.max(1, words(o.book.text).length));
      seen.add(o.book.text);
    }
    return seen;
  };
  // Asked only when the flag says so; else only an answer the log holds is taken.
  const may = (log: CallLog, window: number): boolean => {
    if (log.blocked.has(window) && o.retryLost !== true) throw new Error(lostMessage(window));
    if (o.ask) return true;
    const s = slotState(log, window);
    return s.state !== "open" || log.recorded(window, 0) === "ok";
  };
  const prefix = savantPlan(o.book).prefix;
  const statements = new Map<string, string>();
  // By problem id, in the order kept: the second pass takes out those it recovers.
  const heldById = new Map<string, Held>();
  const firstNotes = new Map<number, string>();
  const keep = (chapter: ChapterProblems, t: StatementTarget, faults: string[]): void => {
    heldById.set(t.id, {
      stage: "B", what: book + ": " + chapter.label + ': problem "' + t.number + '": its statement was not recovered, so it keeps its old text', faults: [
        ...faults, ...(mayShare ? [] : ["this book may not be shared, so only what the copy check allows is kept; the problem points to its place in the book" + (t.section !== undefined ? ", section " + t.section : "")]),
      ],
      grain: "item", reason: "thin-statement", book, chapter: chapter.label, item: "problem", title: "Exercise " + t.number, ...(t.section !== undefined ? { sections: [t.section] } : {}),
    });
  };
  for (const { chapter, targets } of found) {
    const window = STATEMENT_SLOTS.savant(chapter.index);
    if (!may(savantLog, window)) continue;
    const first: Message = { role: "user", parts: [{ type: "text", text: prefix }, { type: "text", text: statementsQuestion(chapter.label, targets.map(listed)) }] };
    const notes = await askTwice(savantLog, window, { system: SAVANT_SYSTEM, temperature: 0 }, first,
      (r: Response): Checked<string> => (r.text.trim() === "" ? { ok: false, faults: ["the answer is empty; give the statements in prose or loose JSON"] } : { ok: true, value: r.text }),
      (u) => addUsage(usage.savant, u));
    if (!notes.ok) {
      for (const t of targets) keep(chapter, t, ["Savant gave no statements for this chapter, twice"]);
      continue;
    }
    firstNotes.set(chapter.index, notes.value);
    for (const [b, part] of batches(targets, size).entries()) {
      const slot = STATEMENT_SLOTS.sonnet(chapter.index, b);
      if (!may(sonnetLog, slot)) continue;
      const ctx: StatementsContext = { mayShare, notes: notes.value, maxQuotedWords, ...(mayShare ? {} : { seen: seenOf() }) };
      const message = statementsMessage({ bookTitle: o.book.source.title, chapter: chapter.label, mayShare, maxQuotedWords, targets: part, notes: notes.value });
      const done = await askTwice(sonnetLog, slot, { system: GRAPH_BUILDER_SYSTEM, json: { schema: STATEMENTS_SCHEMA, name: "statements" }, temperature: 0 }, userMessage(message),
        (r: Response) => checkStatements(jsonOf(r), part, ctx), (u) => addUsage(usage.sonnet, u));
      if (!done.ok) {
        for (const t of part) keep(chapter, t, ["the rewrite was refused twice: " + done.faults.slice(0, 3).join("; ")]);
        continue;
      }
      for (const t of part) {
        const s = done.value.fixed.get(t.id);
        if (s !== undefined) statements.set(t.id, "Exercise " + t.number + ": " + s);
        else keep(chapter, t, done.value.left.get(t.id) ?? ["the rewrite did not give it"]);
      }
    }
  }
  if (o.sectionSavantCalls !== undefined && o.sectionSonnetCalls !== undefined && owed.savant.worst === 0 && owed.sonnet.worst === 0) {
    owed.bySection = await secondPass({
      o, found, heldById, firstNotes, statements, usage, may, prefix, mayShare, maxQuotedWords, seenOf, sectionSavantCalls: o.sectionSavantCalls, sectionSonnetCalls: o.sectionSonnetCalls,
    });
  }
  const held = [...heldById.values()];
  if (statements.size === 0) return { ...none, held };
  const graph: Graph = {
    ...o.graph,
    problems: o.graph.problems.map((p) => (statements.has(p.id) ? { ...p, statement: [{ kind: "text" as const, text: statements.get(p.id)! }] } : p)),
  };
  return { graph, held, found: owed.problems, rewritten: statements.size, owed, usage };
}

interface SecondPassInput {
  o: StatementRepairOptions;
  found: { chapter: ChapterProblems; targets: StatementTarget[] }[];
  heldById: Map<string, Held>;
  firstNotes: ReadonlyMap<number, string>;
  statements: Map<string, string>;
  usage: { savant: Usage; sonnet: Usage };
  may: (log: CallLog, window: number) => boolean;
  prefix: string;
  mayShare: boolean;
  maxQuotedWords: number;
  seenOf: () => SeenGrams;
  sectionSavantCalls: string;
  sectionSonnetCalls: string;
}

/**
 * The second pass (statements-sections.ts) over the problems the first pass left thin: those
 * whose first notes say the book's text lacks their mathematics are not asked; the rest are asked
 * by section in groups, one Savant question and one Sonnet rewrite a group, each in its own log.
 * A problem it recovers leaves held; one it does not keeps its entry, with why first.
 */
async function secondPass(i: SecondPassInput): Promise<SectionOwed> {
  const { o } = i;
  const savantLog = await CallLog.open({
    store: o.store, path: i.sectionSavantCalls, key: sectionsLogKey(o.book, "savant"), model: o.savant, tag: SECTION_STATEMENTS_SAVANT_TAG,
    otherJob: "lara-bok: the statement repair's second Savant call log belongs to another book; give another course folder",
    ...(o.estimateSavantUsd ? { estimateUsd: o.estimateSavantUsd } : {}),
  });
  const sonnetLog = await CallLog.open({
    store: o.store, path: i.sectionSonnetCalls, key: sectionsLogKey(o.book, "sonnet"), model: o.sonnet, tag: SECTION_STATEMENTS_TAG,
    otherJob: "lara-bok: the statement repair's second Sonnet call log belongs to another book; give another course folder",
    ...(o.estimateSonnetUsd ? { estimateUsd: o.estimateSonnetUsd } : {}),
  });
  await settleLost(savantLog, i.usage.savant, o.onLost, async () => {});
  await settleLost(sonnetLog, i.usage.sonnet, o.onLost, async () => {});
  const note = (id: string, fault: string): void => {
    const h = i.heldById.get(id);
    if (h !== undefined) i.heldById.set(id, { ...h, faults: ["second pass, by section: " + fault, ...h.faults] });
  };
  const owed: SectionOwed = { groups: 0, problems: 0, skipped: 0, savant: { calls: 0, worst: 0 }, sonnet: { calls: 0, worst: 0 }, savantQuestionTokens: [], sonnetBatchTokens: [], savantNumbers: [] };
  const add = (into: Left, more: Left): void => {
    into.calls += more.calls;
    into.worst += more.worst;
  };
  const asked: { chapter: ChapterProblems; group: SectionGroup }[] = [];
  for (const { chapter, targets } of i.found) {
    const left = targets.filter((t) => i.heldById.has(t.id));
    if (left.length === 0) continue;
    const notes = i.firstNotes.get(chapter.index);
    const ask: StatementTarget[] = [];
    for (const t of left) {
      const line = notes === undefined ? null : notesSayLacking(notes, t);
      if (line === null) ask.push(t);
      else {
        owed.skipped++;
        note(t.id, "not asked, as the reader's first notes say the book's text lacks its mathematics: " + clip(line.trim()));
      }
    }
    for (const group of sectionGroups(chapter.index, ask)) {
      owed.groups++;
      owed.problems += group.targets.length;
      asked.push({ chapter, group });
      const s = slotState(savantLog, group.window);
      if (s.state === "given-up") continue;
      if (s.state === "open") {
        add(owed.savant, s.left);
        owed.savantQuestionTokens.push(tokens(sectionStatementsQuestion(chapter.label, group).length));
        owed.savantNumbers.push(group.targets.length);
      }
      const w = s.state === "open" ? { state: "open" as const, left: { calls: 1, worst: 2 } } : slotState(sonnetLog, group.window);
      if (w.state !== "open") continue;
      add(owed.sonnet, w.left);
      owed.sonnetBatchTokens.push(tokens(group.targets.reduce((n, t) => n + t.text.length + 40, 0)) + group.targets.length * STATEMENT_NOTES_GUESS);
    }
  }
  for (const { chapter, group } of asked) {
    if (!i.may(savantLog, group.window)) continue;
    const first: Message = { role: "user", parts: [{ type: "text", text: i.prefix }, { type: "text", text: sectionStatementsQuestion(chapter.label, group) }] };
    const notes = await askTwice(savantLog, group.window, { system: SAVANT_SYSTEM, temperature: 0 }, first,
      (r: Response): Checked<string> => (r.text.trim() === "" ? { ok: false, faults: ["the answer is empty; give the statements in prose or loose JSON"] } : { ok: true, value: r.text }),
      (u) => addUsage(i.usage.savant, u));
    if (!notes.ok) {
      for (const t of group.targets) note(t.id, "Savant gave no statements for this group, twice");
      continue;
    }
    if (!i.may(sonnetLog, group.window)) continue;
    const ctx: StatementsContext = { mayShare: i.mayShare, notes: notes.value, maxQuotedWords: i.maxQuotedWords, numberMatch: labelInNotes, ...(i.mayShare ? {} : { seen: i.seenOf() }) };
    const message = statementsMessage({ bookTitle: o.book.source.title, chapter: chapter.label, mayShare: i.mayShare, maxQuotedWords: i.maxQuotedWords, targets: group.targets, notes: notes.value });
    const done = await askTwice(sonnetLog, group.window, { system: GRAPH_BUILDER_SYSTEM, json: { schema: STATEMENTS_SCHEMA, name: "statements" }, temperature: 0 }, userMessage(message),
      (r: Response) => checkStatements(jsonOf(r), group.targets, ctx), (u) => addUsage(i.usage.sonnet, u));
    if (!done.ok) {
      for (const t of group.targets) note(t.id, "the rewrite was refused twice: " + done.faults.slice(0, 3).join("; "));
      continue;
    }
    for (const t of group.targets) {
      const s = done.value.fixed.get(t.id);
      if (s !== undefined) {
        i.statements.set(t.id, "Exercise " + t.number + ": " + s);
        i.heldById.delete(t.id);
      } else note(t.id, (done.value.left.get(t.id) ?? ["the rewrite did not give it"]).join("; "));
    }
  }
  return owed;
}

/**
 * The repair's calls guessed from the book graphs a run wrote (books/<id>.json), for a plan made
 * while a book still has calls of stages A and B: their thin problems grouped by chapter, as
 * though no repair call were answered. The run counts them exactly once stages A and B are done.
 */
export function statementsGuess(book: string, graph: Graph | null, batchSize: number = DEFAULT_STATEMENT_BATCH): StatementsOwed {
  const byChapter = new Map<string, Problem[]>();
  for (const p of graph?.problems ?? []) {
    if (!thinStatement(statementText(p)) || !LABELLED.test(statementText(p))) continue;
    const k = p.span?.chapter ?? "";
    byChapter.set(k, [...(byChapter.get(k) ?? []), p]);
  }
  const owed: StatementsOwed = {
    book, chapters: byChapter.size, problems: [...byChapter.values()].reduce((n, l) => n + l.length, 0), savant: { calls: 0, worst: 0 }, sonnet: { calls: 0, worst: 0 },
    savantQuestionTokens: [], sonnetBatchTokens: [], savantNumbers: [],
  };
  for (const [chapter, list] of byChapter) {
    const numbers = list.map((p) => listed({ number: LABELLED.exec(statementText(p))![1]!.trim(), ...(p.span?.section !== undefined ? { section: p.span.section } : {}) }));
    owed.savant.calls++;
    owed.savant.worst += 2;
    owed.savantQuestionTokens.push(tokens(statementsQuestion(chapter, numbers).length));
    owed.savantNumbers.push(list.length);
    for (const part of batches(list, batchSize)) {
      owed.sonnet.calls++;
      owed.sonnet.worst += 2;
      owed.sonnetBatchTokens.push(tokens(part.reduce((n, p) => n + statementText(p).length + 40, 0)) + list.length * STATEMENT_NOTES_GUESS);
    }
  }
  return owed;
}
