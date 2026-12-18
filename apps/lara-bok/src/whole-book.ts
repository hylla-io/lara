import { CONCEPT_KINDS, DEFAULT_LIMITS, emptyGraph, type Graph, type Limits, shortHash, sourceMayShare, type Source } from "karta";
import { checkJson, type JsonSchema, type Message, type Model, openAiCompatible, type Request, type Response } from "uttag";
import { type ConceptAnswer, jsonOf, LINK_KINDS, type LinkAnswer, MAX_TITLE_CHARS, type ProblemAnswer } from "./answer.ts";
import { assemble, clip } from "./assemble.ts";
import { addUsage, askTwice, CallLog, type Checked, lostMessage, settleLost, type Usage } from "./call-log.ts";
import { jobFiles, type LostCall } from "./calls.ts";
import { DEFAULT_MAX_QUOTED_WORDS, words } from "./quote.ts";
import { SeenGrams } from "./seen.ts";
import { splitBook } from "./split.ts";
import type { StateStore } from "./state.ts";
import type { Book, Justification, RefusedWindow, Window } from "./types.ts";

/**
 * SubQ Savant as a reader of this project found it: an OpenAI-compatible endpoint with a
 * context of 4 million tokens. As the reader reported, unverified by this code's author:
 * nothing here has called the service.
 */
export const SUBQ_SAVANT = {
  baseUrl: "https://api.subq.ai/v1",
  model: "subq-savant-1.4",
  contextTokens: 4_000_000,
  keyEnv: "SUBQ_API_KEY",
  /** Verified by a real call: Savant answers 400 "Unsupported value: 'temperature' must be 1." to temperature 0. */
  sendTemperature: false,
  reported: "as the reader reported, unverified",
} as const;

/** The ledger tag of the whole-book route's calls; each call adds its id. */
export const WHOLE_TAG = "lara-bok:whole-book";

/** A model for SubQ Savant through uttag. The key is read by readKey at each call, never kept. */
/**
 * Streamed: Savant may think for minutes on a whole book before its first word, and a
 * connection that waits that long with no byte is cut (Bun's own idle limit is 5 minutes).
 * callTimeoutMs is the most one request may take.
 */
export function savantModel(o: { readKey: () => string | undefined; fetch?: typeof fetch; baseUrl?: string; model?: string; callTimeoutMs?: number }): Model {
  return openAiCompatible({
    baseUrl: o.baseUrl ?? SUBQ_SAVANT.baseUrl,
    model: o.model ?? SUBQ_SAVANT.model,
    sendTemperature: SUBQ_SAVANT.sendTemperature,
    stream: true,
    ...(o.callTimeoutMs !== undefined ? { callTimeoutMs: o.callTimeoutMs } : {}),
    apiKey: () => {
      const key = o.readKey();
      if (key === undefined || key === "") throw new Error(`set the environment variable ${SUBQ_SAVANT.keyEnv} to the API key`);
      return key;
    },
    ...(o.fetch ? { fetch: o.fetch } : {}),
  });
}

export type PassKind = "concepts" | "dependencies" | "problems";

/** One question asked against the whole book. */
export interface WholeBookPass {
  index: number;
  kind: PassKind;
  /** For a concepts pass: the chapter it asks about; absent when the book has no chapters. */
  chapter?: string;
}

export interface WholeBookPlan {
  system: string;
  /** The book as one text, sent first and unchanged in every call, so the provider can cache it. */
  prefix: string;
  passes: WholeBookPass[];
  /** The book's sections (one per heading), for the place of each concept. Nothing of them is sent but the book. */
  sections: Window[];
}

const str: JsonSchema = { type: "string" };
const strOrNull: JsonSchema = { type: ["string", "null"] };

export const CONCEPTS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["concepts"],
  properties: {
    concepts: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["title", "kind", "one_line", "short", "section"],
        properties: { title: { type: "string", maxLength: MAX_TITLE_CHARS }, kind: { type: "string", enum: [...CONCEPT_KINDS] }, one_line: str, short: str, section: strOrNull },
      },
    },
  },
};

export const LINKS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["links"],
  properties: {
    links: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["from", "kind", "to", "sentence"],
        properties: { from: str, kind: { type: "string", enum: [...LINK_KINDS] }, to: str, sentence: str },
      },
    },
  },
};

export const PROBLEMS_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["problems"],
  properties: {
    problems: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["statement", "concepts", "difficulty", "answer", "answer_where", "chapter", "section"],
        properties: {
          statement: str, concepts: { type: "array", items: str }, difficulty: { type: "integer", enum: [1, 2, 3, 4, 5] },
          answer: strOrNull, answer_where: strOrNull, chapter: strOrNull, section: strOrNull,
        },
      },
    },
  },
};

type PlacedConcept = ConceptAnswer & { section: string | null };
type PlacedProblem = ProblemAnswer & { chapter: string | null; section: string | null };

function systemOf(source: Source, maxQuotedWords: number, limits: Limits): string {
  return [
    "You read one whole book, given first, and answer one question about it at a time with JSON only.",
    `A concept: title of at most ${limits.titleWords} words; kind one of definition, theorem, technique, example, notation; one_line of at most ${limits.oneLineChars} characters; short of at most ${limits.shortWords} words. Keep the book's own names and notation.`,
    "A link reads from \"from\" to \"to\": prereq (from must be learned before to), uses, example-of, encompasses (from, the larger idea, includes to). Give the sentence of the book that justifies it.",
    sourceMayShare(source)
      ? "This book may be shared: you may keep its wording."
      : `This book may not be shared. Write every statement as a short paraphrase in your own words. Never copy more than ${maxQuotedWords} words in a row from the book.`,
  ].join("\n");
}

/** The passes: one per chapter for its concepts, then the dependencies among all of them, then the problems. Pure. */
export function wholeBookPlan(book: Book, o: { maxQuotedWords?: number; limits?: Limits } = {}): WholeBookPlan {
  const sections = splitBook(book.text, { maxChars: Math.max(100, book.text.length + 1), overlapChars: 0 });
  const chapters: (string | undefined)[] = [];
  for (const s of sections) if (!chapters.includes(s.span.chapter)) chapters.push(s.span.chapter);
  const passes: WholeBookPass[] = chapters.map((chapter, index) => ({ index, kind: "concepts", ...(chapter !== undefined ? { chapter } : {}) }));
  passes.push({ index: passes.length, kind: "dependencies" }, { index: passes.length + 1, kind: "problems" });
  return {
    system: systemOf(book.source, o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS, o.limits ?? DEFAULT_LIMITS),
    prefix: [`The book "${book.source.title}", whole:`, "<<<", book.text, ">>>"].join("\n"),
    passes,
    sections,
  };
}

/** The question of one pass. The dependencies pass lists the concepts found so far, by title. */
export function passQuestion(plan: WholeBookPlan, pass: WholeBookPass, titles: readonly string[]): string {
  if (pass.kind === "concepts") {
    const inChapter = plan.sections.filter((s) => s.span.chapter === pass.chapter && s.span.section !== undefined).map((s) => `- ${s.span.section}`);
    return [
      `Question ${pass.index + 1}: list the concepts ${pass.chapter !== undefined ? `of the chapter "${pass.chapter}"` : "of the book"}, each once.`,
      inChapter.length > 0 ? `For each, give the section it is defined in, exactly as written here, or null:\n${inChapter.join("\n")}` : "Set section to null.",
    ].join("\n");
  }
  if (pass.kind === "dependencies")
    return [
      `Question ${pass.index + 1}: give the links between these concepts, across the whole book. Name each end by its exact title from this list:`,
      ...titles.map((t) => `- ${t}`),
    ].join("\n");
  return [
    `Question ${pass.index + 1}: list the exercises and problems the book poses. For each: its statement, the titles of the concepts it exercises from this list, difficulty 1 to 5, the answer and where the book gives it (or null for both), and its chapter and section exactly as headed in the book (or null).`,
    ...titles.map((t) => `- ${t}`),
  ].join("\n");
}

export interface WholeBookOptions {
  book: Book;
  model: Model;
  /** The job folder: only the call log (the answers) is kept there; the book is never stored. */
  stateDir: string;
  store: StateStore;
  maxQuotedWords?: number;
  limits?: Limits;
  maxOutputTokens?: number;
  estimateUsd?: (request: Request) => number;
  retryLost?: boolean;
  onLost?: (lost: readonly LostCall[]) => Promise<void>;
  onPass?: (done: number, total: number, pass: WholeBookPass) => void;
}

export interface WholeBookResult {
  graph: Graph;
  justifications: Justification[];
  /** Passes whose answer was refused twice; they added nothing. */
  refused: RefusedWindow[];
  usage: Usage;
}

const OTHER_JOB = "lara-bok: the whole-book call log belongs to another book or other settings; give another state folder";

/**
 * Reads a book the whole-book way: the book is sent once per pass as the same first text (a
 * prefix the provider can cache), and each pass asks one question against it. Nothing is cut
 * into windows or stored on our side but the answers, which the call log keeps; a run stopped
 * anywhere goes on by replaying them, without paying again. Each answer is checked as in the
 * windowed read (karta's checker, and for a source that may not be shared, runs copied from the
 * book) and asked again once with its faults.
 */
export async function runWholeBook(o: WholeBookOptions): Promise<WholeBookResult> {
  const maxQuotedWords = o.maxQuotedWords ?? DEFAULT_MAX_QUOTED_WORDS;
  const limits = o.limits ?? DEFAULT_LIMITS;
  const plan = wholeBookPlan(o.book, { maxQuotedWords, limits });
  const key = `${shortHash(o.book.text)}-${shortHash(JSON.stringify([o.book.source, maxQuotedWords, limits, "whole-v1"]))}`;
  const log = await CallLog.open({
    store: o.store, path: jobFiles(o.stateDir, "whole").calls, key, model: o.model, tag: WHOLE_TAG, otherJob: OTHER_JOB,
    ...(o.estimateUsd ? { estimateUsd: o.estimateUsd } : {}),
  });
  const usage: Usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
  await settleLost(log, usage, o.onLost, async () => {});
  let seen: SeenGrams | undefined;
  if (!sourceMayShare(o.book.source)) {
    seen = new SeenGrams(maxQuotedWords, Math.max(1, words(o.book.text).length));
    seen.add(o.book.text);
  }
  let graph: Graph = { ...emptyGraph(), sources: [o.book.source] };
  const justifications: Justification[] = [];
  const refused: RefusedWindow[] = [];
  for (const pass of plan.passes) {
    if (log.blocked.has(pass.index) && o.retryLost !== true) throw new Error(lostMessage(pass.index));
    const first: Message = {
      role: "user",
      parts: [{ type: "text", text: plan.prefix }, { type: "text", text: passQuestion(plan, pass, graph.concepts.map((c) => c.title)) }],
    };
    const ctx = { source: o.book.source, maxQuotedWords, limits, ...(seen ? { seen } : {}) };
    const check = (r: Response): Checked<{ graph: Graph; justifications: Justification[] }> => applyPass(graph, plan, pass, jsonOf(r), ctx);
    const schema = pass.kind === "concepts" ? CONCEPTS_SCHEMA : pass.kind === "dependencies" ? LINKS_SCHEMA : PROBLEMS_SCHEMA;
    const done = await askTwice(log, pass.index, {
      system: plan.system, json: { schema, name: `book_${pass.kind}` }, temperature: 0,
      ...(o.maxOutputTokens !== undefined ? { maxOutputTokens: o.maxOutputTokens } : {}),
    }, first, check, (u) => addUsage(usage, u));
    if (done.ok) {
      graph = done.value.graph;
      justifications.push(...done.value.justifications);
    } else refused.push({ window: pass.index, faults: done.faults });
    o.onPass?.(pass.index + 1, plan.passes.length, pass);
  }
  return { graph, justifications, refused, usage };
}

type Ctx = { source: Source; maxQuotedWords: number; limits: Limits; seen?: SeenGrams };

/** Adds one pass's answer to the graph, group by group of place, or every fault found. */
function applyPass(graph: Graph, plan: WholeBookPlan, pass: WholeBookPass, json: unknown, ctx: Ctx): Checked<{ graph: Graph; justifications: Justification[] }> {
  const schema = pass.kind === "concepts" ? CONCEPTS_SCHEMA : pass.kind === "dependencies" ? LINKS_SCHEMA : PROBLEMS_SCHEMA;
  const shape = checkJson(schema, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  const faults: string[] = [];
  const justifications: Justification[] = [];
  let g = graph;
  const add = (window: Window, part: { concepts: ConceptAnswer[]; links: LinkAnswer[]; problems: ProblemAnswer[] }): void => {
    const a = assemble(g, part, { ...ctx, window: { ...window, index: pass.index, text: "" } });
    if (!a.ok) faults.push(...a.faults);
    else {
      g = a.graph;
      justifications.push(...a.justifications);
    }
  };
  if (pass.kind === "dependencies") add(placeWindow(plan, undefined, undefined)!, { concepts: [], links: (json as { links: LinkAnswer[] }).links, problems: [] });
  else if (pass.kind === "concepts") {
    const concepts = (json as { concepts: PlacedConcept[] }).concepts;
    for (const [section, group] of groupBy(concepts, (c) => c.section)) {
      const w = placeWindow(plan, pass.chapter, section);
      if (w === undefined) faults.push(`section "${clip(section ?? "")}" is not a section of ${pass.chapter !== undefined ? `the chapter "${clip(pass.chapter)}"` : "the book"}`);
      else add(w, { concepts: group.map(({ section: _, ...c }) => c), links: [], problems: [] });
    }
  } else {
    const problems = (json as { problems: PlacedProblem[] }).problems;
    for (const [place, group] of groupBy(problems, (p) => JSON.stringify([p.chapter, p.section]))) {
      const [chapter, section] = JSON.parse(place) as [string | null, string | null];
      const w = chapter === null && section === null ? placeWindow(plan, undefined, undefined) : placeWindow(plan, chapter ?? undefined, section, true);
      if (w === undefined) faults.push(`the place "${clip([chapter, section].filter((x) => x !== null).join(" / "))}" is not a chapter and section of the book`);
      else add(w, { concepts: [], links: [], problems: group.map(({ chapter: _c, section: _s, ...p }) => p) });
    }
  }
  return faults.length > 0 ? { ok: false, faults } : { ok: true, value: { graph: g, justifications } };
}

/**
 * The window whose span is the place: a section of the chapter, or the chapter as a whole
 * (section null), or no place at all (chapter undefined and section undefined). With
 * anyChapter, a section is found in any chapter when the chapter is not named.
 */
export function placeWindow(plan: WholeBookPlan, chapter: string | undefined, section: string | null | undefined, anyChapter = false): Window | undefined {
  if (section === undefined && chapter === undefined) return { index: 0, text: "", span: { start: 0, end: 0 } };
  if (section !== null && section !== undefined) {
    const w = plan.sections.find((s) => s.span.section === section && (s.span.chapter === chapter || (anyChapter && chapter === undefined)));
    return w;
  }
  const inChapter = plan.sections.filter((s) => s.span.chapter === chapter);
  if (inChapter.length === 0) return chapter === undefined ? { index: 0, text: "", span: { start: 0, end: 0 } } : undefined;
  const pages = inChapter.flatMap((s) => (s.span.pages ? [s.span.pages] : []));
  return {
    index: 0, text: "",
    span: {
      ...(chapter !== undefined ? { chapter } : {}), start: inChapter[0]!.span.start, end: inChapter.at(-1)!.span.end,
      ...(pages.length > 0 ? { pages: { from: Math.min(...pages.map((p) => p.from)), to: Math.max(...pages.map((p) => p.to)) } } : {}),
    },
  };
}

function groupBy<T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const t of items) out.set(key(t), [...(out.get(key(t)) ?? []), t]);
  return out;
}
