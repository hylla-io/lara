import {
  baseId, checkGraph, type Graph, type Limits, normaliseTitle, type Problem, shortHash, type Source, sourceMayShare,
} from "karta";
import { checkJson, type JsonSchema } from "uttag";
import { clip, copyFaults, spanOf } from "./assemble.ts";
import type { Checked } from "./call-log.ts";
import type { SeenText } from "./seen.ts";
import { type SplitOptions, splitBook } from "./split.ts";
import { runningSummary } from "./summary.ts";
import type { Window } from "./types.ts";

/** One exercise as the model returns it. */
export interface ExerciseAnswer {
  /** The exercise's number as the book prints it, for example "1.3" or "7". */
  number: string;
  statement: string;
  /** Titles of the concepts the exercise exercises, from the list given. */
  concepts: string[];
  /** A guess: 1 (easy) to 5 (hard). */
  difficulty: number;
  /** The answer only when the book prints it in this window, else null. */
  answer: string | null;
}

export interface ExercisesAnswer {
  exercises: ExerciseAnswer[];
}

export const MAX_NUMBER_CHARS = 20;

export const EXERCISES_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["exercises"],
  properties: {
    exercises: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "statement", "concepts", "difficulty", "answer"],
        properties: {
          number: { type: "string", maxLength: MAX_NUMBER_CHARS },
          statement: { type: "string" },
          concepts: { type: "array", items: { type: "string" } },
          difficulty: { type: "integer", enum: [1, 2, 3, 4, 5] },
          answer: { type: ["string", "null"] },
        },
      },
    },
  },
};

/** A section heading that names an exercise section: "Exercises", "Problems", "Exercises 2.4", "Problem set". */
const EXERCISE_HEADING = /\b(?:exercises?|problems?|problem set)\b/iu;

/**
 * The windows of the book's exercise sections, each keeping its index in the whole book. With
 * chapter, only the sections of chapters whose heading holds that text, case-blind.
 */
export function exerciseWindows(text: string, split: SplitOptions = {}, chapter?: string): Window[] {
  const want = chapter?.toLowerCase();
  return splitBook(text, split).filter((w) => {
    const heading = w.span.section ?? w.span.chapter ?? "";
    if (!EXERCISE_HEADING.test(heading)) return false;
    return want === undefined || (w.span.chapter ?? "").toLowerCase().includes(want);
  });
}

/** The instructions for the exercise windows of one book. */
export function exercisesPrompt(source: Source, maxQuotedWords: number): string {
  return [
    "You read the exercise section of a book, one window at a time, and return each exercise in it as JSON.",
    "For each exercise: its number exactly as the book prints it; its statement; the titles of the concepts it exercises, at least one, chosen only from the list given and written exactly as listed; a difficulty guess from 1 (easy) to 5 (hard); and its answer.",
    "Give an answer only when this window prints the book's own answer to that exercise. Otherwise answer is null. Never solve an exercise yourself.",
    "Leave out an exercise that is cut off at the window's edge before its statement ends; it is read whole in the next window.",
    "Keep the book's own notation and names exactly.",
    sourceMayShare(source)
      ? "This book may be shared: you may keep its wording."
      : `This book may not be shared. Write every statement and answer as a short paraphrase in your own words; the span points to the original. Never copy more than ${maxQuotedWords} words in a row from the book.`,
  ].join("\n");
}

/** The concepts an exercise window may name: those of its chapter in this book, or every concept of the book when its chapter has none. */
export function chapterConcepts(graph: Graph, source: Source, window: Window): Graph["concepts"] {
  const ofBook = graph.concepts.filter((c) => c.spans.some((s) => s.source === source.id));
  const ofChapter = ofBook.filter((c) => c.spans.some((s) => s.source === source.id && s.chapter === window.span.chapter));
  return ofChapter.length > 0 ? ofChapter : ofBook;
}

/** The message for one exercise window: where it is, the concepts it may name, and its text. */
export function exercisesMessage(graph: Graph, source: Source, window: Window, summaryChars: number): string {
  const where = [window.span.chapter, window.span.section].filter((x) => x !== undefined).join(" / ");
  const list = runningSummary({ ...graph, concepts: chapterConcepts(graph, source, window) }, summaryChars);
  return [
    `Book: ${source.title}. ${where === "" ? "Exercise section" : where}.`,
    list === "" ? "Concepts: none listed." : `Concepts:\n${list}`,
    "Window text:",
    "<<<",
    window.text,
    ">>>",
  ].join("\n");
}

export interface ExercisesContext {
  source: Source;
  window: Window;
  maxQuotedWords: number;
  limits?: Limits;
  seen?: SeenText;
}

/** The id of an exercise: its book, a hash of its chapter heading, and its number, so a number met again in an overlap is one problem. */
export function exerciseId(sourceId: string, chapter: string | undefined, number: string): string {
  return baseId({ sourceId, title: `exercise ${shortHash(chapter ?? "")} ${number}` });
}

/**
 * The problems of one exercise window, checked. Refused, with every fault: an answer of the
 * wrong shape, a concept title not in the graph, an empty number, copied text past the limit
 * from a source that may not be shared, or anything karta's checker finds with them added.
 * An exercise whose id the graph or the earlier windows already hold is left out.
 */
export function readExercises(graph: Graph, json: unknown, known: readonly Problem[], ctx: ExercisesContext): Checked<Problem[]> {
  const shape = checkJson(EXERCISES_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const answer = json as ExercisesAnswer;
  const { source, window } = ctx;
  const faults: string[] = [];
  if (!sourceMayShare(source)) {
    const groups = answer.exercises.map((e) => ({
      name: `exercise ${clip(e.number)} statement and answer together`,
      fields: [
        { name: `exercise ${clip(e.number)} statement`, text: e.statement },
        { name: `exercise ${clip(e.number)} answer`, text: e.answer ?? "" },
      ],
    }));
    faults.push(...copyFaults(groups, window.text, ctx.maxQuotedWords, ctx.seen));
  }
  const byTitle = new Map<string, string>();
  for (const c of graph.concepts) for (const t of [c.title, ...(c.aliases ?? [])]) byTitle.set(normaliseTitle(t), c.id);
  const taken = new Set([...graph.problems, ...known].map((p) => p.id));
  const span = spanOf(source, window);
  const out: Problem[] = [];
  for (const e of answer.exercises) {
    if (e.number.trim() === "") {
      faults.push(`an exercise has an empty number; give the number the book prints`);
      continue;
    }
    const concepts: string[] = [];
    for (const t of e.concepts) {
      const id = byTitle.get(normaliseTitle(t));
      if (id === undefined) faults.push(`exercise ${clip(e.number)} names "${clip(t)}", which is not a concept of the list`);
      else if (!concepts.includes(id)) concepts.push(id);
    }
    const id = exerciseId(source.id, window.span.chapter, e.number.trim());
    if (taken.has(id)) continue;
    taken.add(id);
    out.push({
      id,
      statement: [{ kind: "text", text: `Exercise ${e.number.trim()}: ${e.statement}` }],
      concepts,
      difficulty: e.difficulty,
      answer: { kind: "free", value: e.answer ?? "", check: { method: "person" } },
      hints: [],
      solution: e.answer !== null && e.answer.trim() !== "" ? [{ kind: "text", text: "The book prints this answer." }] : [],
      span,
    });
  }
  if (faults.length > 0) return { ok: false, faults };
  const checked = checkGraph({ ...graph, problems: [...graph.problems, ...known, ...out] }, ctx.limits ? { limits: ctx.limits } : {});
  if (checked.length > 0) return { ok: false, faults: checked.map((f) => f.message) };
  return { ok: true, value: out };
}
