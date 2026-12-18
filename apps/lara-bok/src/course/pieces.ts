import { CONCEPT_KINDS, DEFAULT_LIMITS, emptyGraph, type Graph, type Limits, normaliseTitle, shortHash, type Source, sourceMayShare } from "karta";
import { checkJson, type JsonSchema, type Model, type Request, type Response } from "uttag";
import { type ConceptAnswer, jsonOf, LINK_KINDS, type LinkAnswer, MAX_TITLE_CHARS, type ProblemAnswer } from "../answer.ts";
import { assemble, clip } from "../assemble.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { DEFAULT_MAX_QUOTED_WORDS, words } from "../quote.ts";
import { SeenGrams } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Book, Justification, Window } from "../types.ts";
import { placeWindow, type WholeBookPlan } from "../whole-book.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { DEFAULT_MAX_CHAPTERS, OutlineRefused } from "./outline.ts";
import { BookReader, MAX_QUESTIONS_LIMIT, sectionsOf } from "./savant.ts";

/** The ledger tag of stage B's calls; each call adds its id. */
export const PIECES_TAG = "lara-bok:course-pieces";
/** Rounds of questions to the book per chapter, at most. */
export const DEFAULT_MAX_ROUNDS = 2;
/** Questions per round, at most. */
export const DEFAULT_MAX_QUESTIONS = 3;

const str: JsonSchema = { type: "string" };
const strOrNull: JsonSchema = { type: ["string", "null"] };

/** Stage B's one reply: either the graph pieces of a chapter, or questions for the book. */
export const PIECES_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["kind", "questions", "concepts", "links", "problems"],
  properties: {
    kind: { type: "string", enum: ["pieces", "questions"] },
    questions: { type: "array", items: str },
    concepts: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["title", "kind", "one_line", "short", "section"],
        properties: { title: { type: "string", maxLength: MAX_TITLE_CHARS }, kind: { type: "string", enum: [...CONCEPT_KINDS] }, one_line: str, short: str, section: strOrNull },
      },
    },
    links: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["from", "kind", "to", "sentence"],
        properties: { from: str, kind: { type: "string", enum: [...LINK_KINDS] }, to: str, sentence: str },
      },
    },
    problems: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["number", "statement", "concepts", "difficulty", "answer", "answer_where", "section"],
        properties: {
          number: str, statement: str, concepts: { type: "array", items: str }, difficulty: { type: "integer", enum: [1, 2, 3, 4, 5] },
          answer: strOrNull, answer_where: strOrNull, section: strOrNull,
        },
      },
    },
  },
};

export type PlacedConcept = ConceptAnswer & { section: string | null };
export type NumberedProblem = Omit<ProblemAnswer, "statement"> & { number: string; statement: string; section: string | null };

export interface PiecesAnswer {
  kind: "pieces" | "questions";
  questions: string[];
  concepts: PlacedConcept[];
  links: LinkAnswer[];
  problems: NumberedProblem[];
}

export type PiecesOutcome = { kind: "questions"; questions: string[] } | { kind: "pieces"; graph: Graph; justifications: Justification[] };

export interface PiecesContext {
  source: Source;
  plan: Pick<WholeBookPlan, "sections">;
  chapter: string | undefined;
  /** Every word Savant said about this chapter: the outline, the chapter's answer and the follow-up answers. */
  notes: string;
  /**
   * What Savant returned for this chapter itself (its answer and the follow-up answers, not the
   * book's outline): a problem's answer is stored only when found here. ctx.notes when not given.
   */
  placeNotes?: string;
  round: number;
  maxRounds: number;
  maxQuestions: number;
  maxQuotedWords: number;
  limits: Limits;
  seen?: SeenGrams;
  /** The index stage B gives the chapter, for the justifications. */
  index: number;
}

/** Is the title found, word for word, in the notes? Case, accents and punctuation aside. */
export function inNotes(title: string, notes: string): boolean {
  return `-${normaliseTitle(notes)}-`.includes(`-${normaliseTitle(title)}-`);
}

/** Is the exercise number printed in the notes as a number of its own? */
export function numberInNotes(number: string, notes: string): boolean {
  const n = number.trim();
  if (n === "") return false;
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp("(^|[^\\w.])" + escaped + "(?![\\w]|\\.\\d)", "u").test(notes);
}

/**
 * Checks one stage B reply and, for pieces, adds them to the book's graph. Refused, with every
 * fault: the wrong shape; questions when none may be asked, too many, or empty; a concept whose
 * title the notes never name, or a problem whose number they never print (nothing is invented);
 * a section that is not one of the chapter's; and everything assemble refuses (unknown titles,
 * copied runs from a book that may not be shared, karta's checker).
 */
export function checkPieces(graph: Graph, json: unknown, ctx: PiecesContext): Checked<PiecesOutcome> {
  const shape = checkJson(PIECES_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const a = json as PiecesAnswer;
  if (a.kind === "questions") {
    const faults: string[] = [];
    if (ctx.round >= ctx.maxRounds) faults.push("no more questions may be asked about this chapter; give the pieces from what you have");
    if (a.questions.length === 0) faults.push("kind is questions but no question is given");
    if (a.questions.length > ctx.maxQuestions) faults.push(`${a.questions.length} questions; ask at most ${ctx.maxQuestions}`);
    if (a.questions.some((q) => q.trim() === "" || q.length > 400)) faults.push("each question must be one short question, at most 400 characters");
    return faults.length > 0 ? { ok: false, faults } : { ok: true, value: { kind: "questions", questions: a.questions.map((q) => q.trim()) } };
  }
  const faults: string[] = [];
  if (a.questions.length > 0) faults.push("kind is pieces, so questions must be empty");
  for (const c of a.concepts) if (!inNotes(c.title, ctx.notes)) faults.push(`concept "${clip(c.title)}" is not named in the reader's notes; give only what the notes say`);
  for (const p of a.problems) if (!numberInNotes(p.number, ctx.notes)) faults.push(`problem number "${clip(p.number)}" is not printed in the reader's notes`);
  const allowed = new Set(sectionsOf({ prefix: "", chapters: [], sections: ctx.plan.sections }, ctx.chapter));
  const badSection = (s: string | null): boolean => s !== null && !allowed.has(s);
  for (const c of a.concepts) if (badSection(c.section)) faults.push(`concept "${clip(c.title)}": section "${clip(c.section ?? "")}" is not a section of this chapter`);
  for (const p of a.problems) if (badSection(p.section)) faults.push(`problem "${clip(p.number)}": section "${clip(p.section ?? "")}" is not a section of this chapter`);
  if (faults.length > 0) return { ok: false, faults };

  let g = graph;
  const justifications: Justification[] = [];
  const plan: WholeBookPlan = { system: "", prefix: "", passes: [], sections: ctx.plan.sections };
  const add = (section: string | null, part: { concepts: ConceptAnswer[]; links: LinkAnswer[]; problems: ProblemAnswer[] }): void => {
    const w: Window | undefined = placeWindow(plan, ctx.chapter, section);
    if (w === undefined) {
      faults.push(`the chapter "${clip(ctx.chapter ?? "")}" has no place "${clip(section ?? "")}"`);
      return;
    }
    const done = assemble(g, part, {
      source: ctx.source, maxQuotedWords: ctx.maxQuotedWords, limits: ctx.limits, window: { ...w, index: ctx.index, text: "" }, ...(ctx.seen ? { seen: ctx.seen } : {}),
      answerEvidence: ctx.placeNotes ?? ctx.notes,
    });
    if (!done.ok) faults.push(...done.faults);
    else {
      g = done.graph;
      justifications.push(...done.justifications);
    }
  };
  const bySection = new Map<string | null, PlacedConcept[]>();
  for (const c of a.concepts) bySection.set(c.section, [...(bySection.get(c.section) ?? []), c]);
  for (const [section, group] of bySection) add(section, { concepts: group.map(({ section: _s, ...c }) => c), links: [], problems: [] });
  if (faults.length === 0) add(null, { concepts: [], links: a.links, problems: [] });
  const problemsBySection = new Map<string | null, NumberedProblem[]>();
  for (const p of a.problems) problemsBySection.set(p.section, [...(problemsBySection.get(p.section) ?? []), p]);
  for (const [section, group] of problemsBySection)
    if (faults.length === 0)
      add(section, { concepts: [], links: [], problems: group.map(({ number, statement, section: _s, ...p }) => ({ ...p, statement: `Exercise ${number.trim()}: ${statement}` })) });
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: { kind: "pieces", graph: g, justifications } };
}

export interface PiecesMessageInput {
  source: Source;
  chapter: string | undefined;
  sections: readonly string[];
  outline: string | null;
  chapterNotes: string;
  followUps: readonly { question: string; answer: string }[];
  titlesSoFar: readonly string[];
  round: number;
  maxRounds: number;
  maxQuestions: number;
  maxQuotedWords: number;
  limits: Limits;
}

/** The task message of one stage B call. */
export function piecesMessage(i: PiecesMessageInput): string {
  const may = i.round < i.maxRounds;
  const listed = (items: readonly string[]): string => items.map((s) => "- " + s).join("\n");
  return [
    `Task: turn the reader's notes on ${i.chapter !== undefined ? 'the chapter "' + i.chapter + '"' : "the book"} of "${i.source.title}" into graph pieces.`,
    `A concept: title of at most ${i.limits.titleWords} words; kind one of ${CONCEPT_KINDS.join(", ")}; one_line of at most ${i.limits.oneLineChars} characters; short of at most ${i.limits.shortWords} words; section.`,
    "Links: prereq, uses, example-of or encompasses, between titles of this reply or of the list below, each with the sentence of the notes that supports it.",
    "Problems: the number as printed, a statement, the titles it exercises, difficulty 1 to 5, the answer and where the book gives it (or null for both), section.",
    sourceMayShare(i.source)
      ? "This book may be shared: you may keep its wording."
      : `This book may not be shared: paraphrase everything, never more than ${i.maxQuotedWords} words in a row from it.`,
    may
      ? `Round ${i.round + 1} of at most ${i.maxRounds + 1}. If the notes leave something you need unclear, set kind to questions and ask at most ${i.maxQuestions} short questions; otherwise set kind to pieces.`
      : "No more questions may be asked: set kind to pieces and give what the notes support.",
    i.sections.length > 0 ? "Sections of this chapter, exactly:\n" + listed(i.sections) : "This chapter has no sections: set every section to null.",
    i.titlesSoFar.length > 0 ? "Concepts of earlier chapters, by exact title:\n" + listed(i.titlesSoFar) : "No earlier concepts.",
    i.outline !== null ? "The reader's outline of the book:\n<<<\n" + i.outline + "\n>>>" : "No outline.",
    "The reader's notes on this chapter:\n<<<\n" + i.chapterNotes + "\n>>>",
    ...i.followUps.map((f, k) => `Question ${k + 1}: ${f.question}\nThe reader's answer:\n<<<\n${f.answer}\n>>>`),
  ].join("\n\n");
}

/** Something a person must look at: an answer refused twice, or a piece no check could accept. */
export interface Held {
  stage: "B" | "C" | "sets" | "D" | "E";
  what: string;
  faults: string[];
}

export interface BookGraphOptions {
  book: Book;
  savant: Model;
  sonnet: Model;
  store: StateStore;
  /** Call-log paths of stage A and stage B for this book. */
  savantCalls: string;
  sonnetCalls: string;
  maxRounds?: number;
  maxQuestions?: number;
  maxQuotedWords?: number;
  limits?: Limits;
  estimateSavantUsd?: (request: Request) => number;
  estimateSonnetUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  onChapter?: (done: number, total: number) => void;
  /** The most chapters Savant's outline may list; more stops the run (OutlineRefused). Default 60. */
  maxChapters?: number;
}

export interface BookGraphResult {
  graph: Graph;
  justifications: Justification[];
  held: Held[];
  /** Questions stage B put to the book. */
  questions: number;
  usage: { savant: Usage; sonnet: Usage };
}

/** Call-log slot of stage B for one chapter and round. */
export const piecesSlot = (c: number, round: number): number => c * 10 + round;

const OTHER_PIECES = "lara-bok: the course's Sonnet call log belongs to another book or other settings; give another course folder";

/**
 * Stages A and B for one book. Savant answers the outline and each chapter; Sonnet turns each
 * chapter's answer into strict karta pieces, or asks up to maxQuestions questions, which are put
 * to Savant and answered, for at most maxRounds rounds. A reply that fails the checks is asked
 * again once with its faults, then held for a person and the chapter adds nothing.
 */
export async function buildBookGraph(o: BookGraphOptions): Promise<BookGraphResult> {
  const maxRounds = o.maxRounds ?? DEFAULT_MAX_ROUNDS;
  const maxQuestions = o.maxQuestions ?? DEFAULT_MAX_QUESTIONS;
  if (!Number.isInteger(maxRounds) || maxRounds < 0 || maxRounds > 9) throw new Error("maxRounds must be a whole number from 0 to 9");
  if (!Number.isInteger(maxQuestions) || maxQuestions < 1 || maxQuestions > MAX_QUESTIONS_LIMIT)
    throw new Error(`maxQuestions must be a whole number from 1 to ${MAX_QUESTIONS_LIMIT}`);
  const maxQuotedWords = o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS;
  const limits = o.limits ?? DEFAULT_LIMITS;
  const reader = await BookReader.open({
    book: o.book, model: o.savant, store: o.store, calls: o.savantCalls,
    ...(o.estimateSavantUsd ? { estimateUsd: o.estimateSavantUsd } : {}), ...(o.retryLost !== undefined ? { retryLost: o.retryLost } : {}),
    ...(o.onLost ? { onLost: o.onLost } : {}),
  });
  const key = `${shortHash(o.book.text)}-${shortHash(JSON.stringify([o.book.source, maxRounds, maxQuestions, maxQuotedWords, limits, "course-pieces-v1"]))}`;
  const log = await CallLog.open({
    store: o.store, path: o.sonnetCalls, key, model: o.sonnet, tag: PIECES_TAG, otherJob: OTHER_PIECES,
    ...(o.estimateSonnetUsd ? { estimateUsd: o.estimateSonnetUsd } : {}),
  });
  const sonnetUsage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, sonnetUsage, o.onLost, async () => {});
  let seen: SeenGrams | undefined;
  if (!sourceMayShare(o.book.source)) {
    seen = new SeenGrams(maxQuotedWords, Math.max(1, words(o.book.text).length));
    seen.add(o.book.text);
  }
  const plan = reader.plan;
  let graph: Graph = { ...emptyGraph(), sources: [o.book.source] };
  const justifications: Justification[] = [];
  const held: Held[] = [];
  let questions = 0;
  const read = await reader.outline();
  if (read === null) {
    held.push({ stage: "B", what: o.book.source.id + ": the outline", faults: ["Savant gave no outline that could be read, twice; no chapter was asked"] });
    return { graph, justifications, held, questions, usage: { savant: reader.usage, sonnet: sonnetUsage } };
  }
  const maxChapters = o.maxChapters ?? DEFAULT_MAX_CHAPTERS;
  if (read.chapters.length > maxChapters) throw new OutlineRefused(o.book.source.id, read.chapters.length, maxChapters);
  for (const [c, outlined] of read.chapters.entries()) {
    const chapter = outlined.label;
    /** The local heading of this chapter, to place its pieces; none places them in the book as a whole. */
    const local = reader.localChapter(c);
    const sections = local !== undefined ? sectionsOf(plan, local) : [];
    const where = o.book.source.id + ": " + chapter;
    const notes = await reader.chapter(c);
    if (notes === null) {
      held.push({ stage: "B", what: where, faults: ["Savant gave no answer twice"] });
      continue;
    }
    const followUps: { question: string; answer: string }[] = [];
    for (let round = 0; round <= maxRounds; round++) {
      const slot = piecesSlot(c, round);
      if (log.blocked.has(slot) && o.retryLost !== true) throw new Error(lostMessage(slot));
      const allNotes = [read.text, notes, ...followUps.map((f) => f.answer)].join("\n");
      const ctx: PiecesContext = {
        source: o.book.source, plan, chapter: local, notes: allNotes, placeNotes: [notes, ...followUps.map((f) => f.answer)].join("\n"), round, maxRounds, maxQuestions, maxQuotedWords, limits, index: c, ...(seen ? { seen } : {}),
      };
      const message = piecesMessage({
        source: o.book.source, chapter, sections, outline: read.text, chapterNotes: notes, followUps,
        titlesSoFar: graph.concepts.map((x) => x.title), round, maxRounds, maxQuestions, maxQuotedWords, limits,
      });
      const before = graph;
      const done = await askTwice(log, slot, {
        system: GRAPH_BUILDER_SYSTEM, json: { schema: PIECES_SCHEMA, name: "graph_pieces" }, temperature: 0,
      }, userMessage(message), (r: Response) => checkPieces(before, jsonOf(r), ctx), (u) => addUsage(sonnetUsage, u));
      if (!done.ok) {
        held.push({ stage: "B", what: where, faults: done.faults });
        break;
      }
      if (done.value.kind === "pieces") {
        graph = done.value.graph;
        justifications.push(...done.value.justifications);
        break;
      }
      for (const [q, question] of done.value.questions.entries()) {
        questions++;
        const answer = await reader.followUp(c, round, q, question);
        followUps.push({ question, answer: answer ?? "(The reader gave no answer.)" });
      }
    }
    o.onChapter?.(c + 1, read.chapters.length);
  }
  return { graph, justifications, held, questions, usage: { savant: reader.usage, sonnet: sonnetUsage } };
}
