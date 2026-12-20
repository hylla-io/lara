import { CONCEPT_KINDS, DEFAULT_LIMITS, emptyGraph, type Graph, type Limits, normaliseTitle, shortHash, type Source, sourceMayShare } from "karta";
import { checkJson, type JsonSchema, type Message, type Model, type Request, type Response } from "uttag";
import { type ConceptAnswer, jsonOf, LINK_KINDS, type LinkAnswer, MAX_TITLE_CHARS, type ProblemAnswer, type WindowAnswer } from "../answer.ts";
import { assemble, clip } from "../assemble.ts";
import { addUsage, askTwiceAt, CallLog, type Checked, lostMessage, settleLost, type Usage, userMessage, WITHHELD } from "../call-log.ts";
import type { LostCall } from "../calls.ts";
import { DEFAULT_MAX_QUOTED_WORDS, words } from "../quote.ts";
import { SeenGrams } from "../seen.ts";
import type { StateStore } from "../state.ts";
import type { Book, Justification, Window } from "../types.ts";
import { placeWindow, type WholeBookPlan } from "../whole-book.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { DEFAULT_MAX_CHAPTERS, OutlineRefused } from "./outline.ts";
import { inNotes, type NotesMatch, numberInNotes, plainTitle } from "./notes-match.ts";
import { BookReader, keysOverLicences, MAX_QUESTIONS_LIMIT, sectionsOf } from "./savant.ts";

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

/** For pieces: the graph with every piece that passed, and the pieces left out (none when every piece passed). */
export type PiecesOutcome = { kind: "questions"; questions: string[] } | { kind: "pieces"; graph: Graph; justifications: Justification[]; dropped: DroppedItem[] };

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

export { inNotes, labelledInNotes, mathKey, type NotesMatch, numberInNotes, plainTitle } from "./notes-match.ts";

/** Why a piece, or a whole chapter, waits for a person. */
export const HELD_REASONS = [
  "copied", "not-in-notes", "number-not-in-notes", "section", "no-concept", "unknown-title", "points-at-dropped", "other",
  "malformed", "more-than-half", "no-notes", "no-outline", "thin-statement",
] as const;
export type HeldReason = (typeof HELD_REASONS)[number];

/** The three kinds of piece a reply gives. */
export type ItemKind = "concept" | "link" | "problem";

/** One piece of a reply the checks left out, with its faults; the rest of the reply is kept. */
export interface DroppedItem {
  kind: ItemKind;
  /** How a repair names it, exactly: 'concept "Turning point"', 'link "A" prereq "B"', 'problem "7"'. */
  label: string;
  /** What a person reads: the concept's title, the link's ends, the exercise number. */
  title: string;
  reason: HeldReason;
  faults: string[];
  /** The piece as the reply gave it, for the repair. */
  item: PlacedConcept | LinkAnswer | NumberedProblem;
}

/** The kind of a piece's faults, the first that holds, for held.json. */
export function reasonOf(faults: readonly string[]): HeldReason {
  const f = faults.join("\n");
  if (/copies (?:more than )?\d+ words in a row/u.test(f)) return "copied";
  if (/is not named in the reader's notes/u.test(f)) return "not-in-notes";
  if (/is not printed in the reader's notes/u.test(f)) return "number-not-in-notes";
  if (/, which was refused/u.test(f)) return "points-at-dropped";
  if (/exercises no concept/u.test(f)) return "no-concept";
  if (/is not a section of this chapter|has no place/u.test(f)) return "section";
  if (/which is not a concept/u.test(f)) return "unknown-title";
  return "other";
}

function labelOf(kind: ItemKind, item: DroppedItem["item"]): { label: string; title: string } {
  if (kind === "concept") {
    const c = item as PlacedConcept;
    return { label: `concept "${c.title}"`, title: c.title };
  }
  if (kind === "link") {
    const l = item as LinkAnswer;
    return { label: `link "${l.from}" ${l.kind} "${l.to}"`, title: `${l.from} ${l.kind} ${l.to}` };
  }
  const p = item as NumberedProblem;
  return { label: `problem "${p.number}"`, title: "Exercise " + p.number.trim() };
}

/** karta's fault for a link from a concept to itself, as when "Divides" and ".divides()" name one concept. */
const SELF_LINK = /: an edge from a concept to itself$/u;

/** The pieces of a reply, without its kind and questions. */
type ReplyItems = Pick<PiecesAnswer, "concepts" | "links" | "problems">;

interface ItemsChecked {
  graph: Graph;
  justifications: Justification[];
  dropped: DroppedItem[];
  /** Pieces in the reply. */
  total: number;
}

/**
 * Checks a reply piece by piece and adds every piece that passes. A piece is left out, with
 * its faults, when its title is not in the notes, its number is not printed there, its section
 * is not one of the chapter's, or assemble refuses it (copied words, an unknown title, karta's
 * checker). A link or a problem that points at a concept left out goes with it, and says so.
 * Pieces are added in the same groups as the whole-chapter rule, so an answer that rule
 * accepted gives the same graph.
 */
function checkItems(graph: Graph, a: ReplyItems, ctx: PiecesContext, how: NotesMatch = "words"): ItemsChecked {
  const dropped: DroppedItem[] = [];
  const drop = (kind: ItemKind, item: DroppedItem["item"], faults: string[]): void => {
    // A link whose two ends name one concept says nothing: it is left out, and no person needs to see it.
    if (kind === "link" && faults.length > 0 && faults.every((f) => SELF_LINK.test(f))) return;
    dropped.push({ kind, ...labelOf(kind, item), reason: reasonOf(faults), faults, item });
  };
  let g = graph;
  const justifications: Justification[] = [];
  const plan: WholeBookPlan = { system: "", prefix: "", passes: [], sections: ctx.plan.sections };
  const allowed = new Set(sectionsOf({ prefix: "", chapters: [], sections: ctx.plan.sections }, ctx.chapter));
  const badSection = (s: string | null): boolean => s !== null && !allowed.has(s);
  /** Adds a group at its place; when the group is refused, each piece is tried alone and only those refused are left out. */
  const place = <T extends DroppedItem["item"]>(kind: ItemKind, section: string | null, items: T[], part: (items: T[]) => WindowAnswer): void => {
    const w: Window | undefined = placeWindow(plan, ctx.chapter, section);
    if (w === undefined) {
      for (const it of items) drop(kind, it, [`the chapter "${clip(ctx.chapter ?? "")}" has no place "${clip(section ?? "")}"`]);
      return;
    }
    const tryAdd = (list: T[]) => assemble(g, part(list), {
      source: ctx.source, maxQuotedWords: ctx.maxQuotedWords, limits: ctx.limits, window: { ...w, index: ctx.index, text: "" }, ...(ctx.seen ? { seen: ctx.seen } : {}),
      answerEvidence: ctx.placeNotes ?? ctx.notes,
    });
    const all = tryAdd(items);
    if (all.ok) {
      g = all.graph;
      justifications.push(...all.justifications);
      return;
    }
    if (items.length === 1) {
      drop(kind, items[0]!, all.faults);
      return;
    }
    for (const it of items) {
      const one = tryAdd([it]);
      if (one.ok) {
        g = one.graph;
        justifications.push(...one.justifications);
      } else drop(kind, it, one.faults);
    }
  };

  const concepts: PlacedConcept[] = [];
  for (const c of a.concepts) {
    const f: string[] = [];
    if (!inNotes(c.title, ctx.notes, how)) f.push(`concept "${clip(c.title)}" is not named in the reader's notes; give only what the notes say`);
    if (badSection(c.section)) f.push(`concept "${clip(c.title)}": section "${clip(c.section ?? "")}" is not a section of this chapter`);
    if (f.length > 0) drop("concept", c, f);
    else concepts.push(c);
  }
  for (const [section, group] of groupBy(concepts, (c) => c.section)) place("concept", section, group, (list) => ({ concepts: list.map(({ section: _s, ...c }) => c), links: [], problems: [] }));

  const gone = new Set(dropped.filter((d) => d.kind === "concept").map((d) => normaliseTitle(d.title)));
  const known = (title: string): boolean => g.concepts.some((c) => [c.title, ...(c.aliases ?? [])].some((t) => normaliseTitle(t) === normaliseTitle(title)));
  const pointsAtGone = (title: string): boolean => gone.has(normaliseTitle(title)) && !known(title);

  const links: LinkAnswer[] = [];
  for (const l of a.links) {
    const at = [l.from, l.to].filter(pointsAtGone);
    if (at.length > 0) drop("link", l, at.map((t) => `link "${clip(l.from)}" ${l.kind} "${clip(l.to)}" points at "${clip(t)}", which was refused`));
    else links.push(l);
  }
  if (links.length > 0) place("link", null, links, (list) => ({ concepts: [], links: list, problems: [] }));

  const problems: NumberedProblem[] = [];
  for (const p of a.problems) {
    const f: string[] = [];
    if (!numberInNotes(p.number, ctx.notes, how)) f.push(`problem number "${clip(p.number)}" is not printed in the reader's notes`);
    if (badSection(p.section)) f.push(`problem "${clip(p.number)}": section "${clip(p.section ?? "")}" is not a section of this chapter`);
    for (const t of p.concepts.filter(pointsAtGone)) f.push(`problem "${clip(p.number)}" points at "${clip(t)}", which was refused`);
    if (f.length > 0) drop("problem", p, f);
    else problems.push(p);
  }
  for (const [section, group] of groupBy(problems, (p) => p.section))
    place("problem", section, group, (list) => ({
      concepts: [], links: [], problems: list.map(({ number, statement, section: _s, ...p }) => ({ ...p, statement: `Exercise ${number.trim()}: ${statement}` })),
    }));
  return { graph: g, justifications, dropped, total: a.concepts.length + a.links.length + a.problems.length };
}

function groupBy<T, K>(items: readonly T[], key: (t: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const t of items) out.set(key(t), [...(out.get(key(t)) ?? []), t]);
  return out;
}

/** The fault line that says a reply was refused whole because more than half of its pieces fail. */
export const MORE_THAN_HALF = "more than half of the pieces fail, so the whole reply is refused";

/**
 * Checks one stage B reply. Questions are refused when none may be asked, too many, or empty.
 * Pieces are checked one by one (checkItems): a piece at fault is left out, with its faults,
 * and the rest is kept. The whole reply is refused only when it has the wrong shape, gives
 * more than half of its pieces fail. Questions given with kind pieces are left unasked.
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
  const r = checkItems(graph, a, ctx);
  const faults = r.dropped.flatMap((d) => d.faults);
  // Questions given with kind pieces are not asked: the pieces are judged as they are.
  if (r.dropped.length * 2 > r.total) return { ok: false, faults: [...faults, `${r.dropped.length} of ${r.total} pieces fail: ${MORE_THAN_HALF}`] };
  return {
    ok: true, value: { kind: "pieces", graph: r.graph, justifications: r.justifications, dropped: r.dropped },
    ...(r.dropped.length > 0 ? { itemsAtFault: r.dropped.length } : {}),
  };
}

const conceptItem = (PIECES_SCHEMA.properties as Record<string, JsonSchema>).concepts!.items as JsonSchema;
const linkItem = (PIECES_SCHEMA.properties as Record<string, JsonSchema>).links!.items as JsonSchema;
const problemItem = (PIECES_SCHEMA.properties as Record<string, JsonSchema>).problems!.items as JsonSchema;
const withWas = (item: JsonSchema): JsonSchema => ({
  ...item, required: [...((item.required as string[] | undefined) ?? []), "was"], properties: { ...(item.properties as Record<string, JsonSchema>), was: str },
});

/** A repair's reply: only the pieces asked about, each naming in "was" the label of the piece it replaces. */
export const REPAIR_SCHEMA: JsonSchema = {
  type: "object", additionalProperties: false, required: ["concepts", "links", "problems"],
  properties: {
    concepts: { type: "array", items: withWas(conceptItem) },
    links: { type: "array", items: withWas(linkItem) },
    problems: { type: "array", items: withWas(problemItem) },
  },
};

/** Repair rounds a chapter may have, at most; each is one call, in the ledger and the plan's worst case. */
export const MAX_REPAIRS = 2;
/** Call-log attempts of a chapter's round: 0 and 1, the whole-chapter rule's (replayed only); 2 and 3, the item rule's; then the repairs. */
export const ITEM_RULE_ATTEMPT = 2;
export const REPAIR_ATTEMPT = 4;
/**
 * A chapter refused whole twice is asked again in parts, a few sections a call. Part p takes
 * attempts splitAttempt(p) and the next (the ask and its retry), then two more for its repairs.
 */
export const SPLIT_ATTEMPT = 10;
export const SPLIT_STRIDE = 2 + MAX_REPAIRS;
/** The most parts a chapter is asked in: its sections are grouped, in order, into at most this many. */
export const MAX_SPLIT_PARTS = 8;
export const splitAttempt = (part: number): number => SPLIT_ATTEMPT + part * SPLIT_STRIDE;

/** A chapter's sections in at most max groups, in order, as even as can be; none for a chapter without sections. */
export function splitParts(sections: readonly string[], max: number = MAX_SPLIT_PARTS): string[][] {
  const n = Math.min(max, sections.length);
  const out: string[][] = [];
  let from = 0;
  for (let p = 0; p < n; p++) {
    const to = Math.round(((p + 1) * sections.length) / n);
    out.push(sections.slice(from, to));
    from = to;
  }
  return out;
}

/** The task of a repair: only the pieces left out, each with its exact faults. */
export function repairMessage(asked: readonly DroppedItem[], source: Source, maxQuotedWords: number): string {
  return [
    `Some pieces of your reply were refused; the rest of the chapter is kept. Give again only the ${asked.length} piece${asked.length === 1 ? "" : "s"} below, each with "was" set to its label exactly, and fix each fault.`,
    sourceMayShare(source)
      ? "This book may be shared: you may keep its wording."
      : `Where words are copied from the book, say it in your own words, shorter: never more than ${maxQuotedWords} words in a row from the book.`,
    "A concept's title must be a name the reader's notes use. Leave out a piece you cannot fix.",
    ...asked.map((d) => `- ${d.label}\n  Faults: ${d.faults.join("; ")}\n  As you gave it: ${JSON.stringify(d.item)}`),
  ].join("\n\n");
}

export interface Repaired {
  graph: Graph;
  justifications: Justification[];
  /** The pieces asked about that are still left out, with their newest faults. */
  remaining: DroppedItem[];
  /** Concepts the repair put in under a new title: the title asked about, then the title given. */
  renamed: [from: string, to: string][];
}

/**
 * Checks a repair's reply against the graph so far: each piece that names an asked label and
 * passes is added; an asked piece not given again, or given and refused, remains. Refused only
 * for the wrong shape.
 */
export function checkRepair(graph: Graph, json: unknown, ctx: PiecesContext, asked: readonly DroppedItem[]): Checked<Repaired> {
  const shape = checkJson(REPAIR_SCHEMA, json);
  if (shape.length > 0) return { ok: false, faults: shape };
  type Was = { was: string };
  const r = json as { concepts: (PlacedConcept & Was)[]; links: (LinkAnswer & Was)[]; problems: (NumberedProblem & Was)[] };
  const labels = new Set(asked.map((d) => d.label));
  const was = new Map<object, string>();
  const strip = <T extends Was>(list: T[]): Omit<T, "was">[] => list.filter((x) => labels.has(x.was.trim())).map(({ was: w, ...x }) => {
    was.set(x, w.trim());
    return x;
  });
  const items: ReplyItems = { concepts: strip(r.concepts), links: strip(r.links), problems: strip(r.problems) };
  const done = checkItems(graph, items, ctx);
  const refused = new Map<string, DroppedItem>();
  for (const d of done.dropped) refused.set(was.get(d.item)!, d);
  const given = new Set(was.values());
  const remaining = asked.flatMap((d): DroppedItem[] => {
    if (!given.has(d.label)) return [{ ...d, faults: [...d.faults, "the repair did not give it again"] }];
    const again = refused.get(d.label);
    return again === undefined ? [] : [{ ...again, label: d.label }];
  });
  const renamed: [string, string][] = [];
  for (const c of items.concepts) {
    const d = asked.find((x) => x.kind === "concept" && x.label === was.get(c));
    if (d !== undefined && !refused.has(d.label) && normaliseTitle(d.title) !== normaliseTitle(c.title)) renamed.push([d.title, c.title]);
  }
  return {
    ok: true, value: { graph: done.graph, justifications: done.justifications, remaining, renamed }, ...(remaining.length > 0 ? { itemsAtFault: remaining.length } : {}),
  };
}

/**
 * The pieces still left out after the repairs, checked once more against the graph as it now
 * stands, with no call: a link or a problem that pointed at a concept a repair put in under a
 * new title points at that title, a title in LaTeX is written plain (plainTitle), and the notes
 * are read in any form (NotesMatch). Each that passes
 * goes in; the rest remain with their newest faults and their first label.
 */
export function recheckRemaining(graph: Graph, remaining: readonly DroppedItem[], renamed: readonly (readonly [string, string])[], ctx: PiecesContext): Repaired {
  if (remaining.length === 0) return { graph, justifications: [], remaining: [], renamed: [] };
  const known = (t: string): boolean => graph.concepts.some((c) => [c.title, ...(c.aliases ?? [])].some((x) => normaliseTitle(x) === normaliseTitle(t)));
  const to = new Map(renamed.map(([a, b]) => [normaliseTitle(a), b]));
  const re = (t: string): string => (known(t) ? t : to.get(normaliseTitle(t)) ?? plainTitle(t));
  const items: ReplyItems = { concepts: [], links: [], problems: [] };
  const from = new Map<object, DroppedItem>();
  for (const d of remaining) {
    if (d.kind === "concept") {
      const c = { ...(d.item as PlacedConcept), title: plainTitle((d.item as PlacedConcept).title) };
      items.concepts.push(c);
      from.set(c, d);
    } else if (d.kind === "link") {
      const l = d.item as LinkAnswer;
      const x = { ...l, from: re(l.from), to: re(l.to) };
      items.links.push(x);
      from.set(x, d);
    } else {
      const p = d.item as NumberedProblem;
      const x = { ...p, concepts: p.concepts.map(re) };
      items.problems.push(x);
      from.set(x, d);
    }
  }
  const done = checkItems(graph, items, ctx, "any-form");
  const refused = new Map<object, DroppedItem>(done.dropped.map((d) => [d.item, d]));
  const left: DroppedItem[] = [];
  for (const [item, d] of from) {
    const again = refused.get(item);
    if (again !== undefined) left.push({ ...again, label: d.label });
  }
  return { graph: done.graph, justifications: done.justifications, remaining: left, renamed: [] };
}

export interface PiecesMessageInput {
  source: Source;
  chapter: string | undefined;
  sections: readonly string[];
  outline: string | null;
  chapterNotes: string;
  followUps: readonly { question: string; answer: string }[];
  titlesSoFar: readonly string[];
  /** When a chapter is asked in parts: the sections this call covers. */
  part?: readonly string[];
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
    ...(i.part !== undefined
      ? ["This call covers only part of the chapter; other calls give the rest. Give only the pieces of these sections"
        + (i.sections.length > 0 ? ", and set each piece's section to one of them" : " (keep every section null)") + ":\n" + listed(i.part)]
      : []),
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
  /** Stage B: a whole chapter waits, or one piece of it while the rest went in. */
  grain?: "chapter" | "item";
  /** Stage B: the kind of fault. */
  reason?: HeldReason;
  /** Stage B: the book and the chapter, as the book's outline names it. */
  book?: string;
  chapter?: string;
  /** Stage B, a piece: its kind and its title (a concept's title, a link's ends, an exercise's number). */
  item?: ItemKind;
  title?: string;
  /** Stage B, a chapter asked in parts: the sections of the part that waits. */
  sections?: string[];
}

/** Stage B's held entries in a person's words, one line a chapter: "3 ideas of Chapter 5. Trigonometric Functions wait for a look". */
export function heldSummary(held: readonly Held[]): string[] {
  const out: string[] = [];
  const items = new Map<string, Held[]>();
  for (const h of held) {
    if (h.stage !== "B" || h.book === undefined) continue;
    if (h.grain === "chapter") out.push(h.book + ": all of " + (h.chapter ?? "the book") + " waits for a look (" + (h.reason ?? "other") + ")");
    else if (h.grain === "item") {
      const k = JSON.stringify([h.book, h.chapter ?? ""]);
      items.set(k, [...(items.get(k) ?? []), h]);
    }
  }
  for (const [k, list] of items) {
    const [book, chapter] = JSON.parse(k) as [string, string];
    const count = (kind: ItemKind, one: string, many: string): string[] => {
      const n = list.filter((h) => h.item === kind).length;
      return n === 0 ? [] : [n + " " + (n === 1 ? one : many)];
    };
    const parts = [...count("concept", "idea", "ideas"), ...count("link", "link", "links"), ...count("problem", "problem", "problems")];
    out.push(book + ": " + parts.join(", ") + " of " + chapter + " " + (list.length === 1 ? "waits" : "wait") + " for a look");
  }
  return out;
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

/** One chapter of Savant's outline, and the problems stage B added for it, by id. */
export interface ChapterProblems {
  /** The chapter's index in the outline: its slot in stage A. */
  index: number;
  /** As the book's outline names it. */
  label: string;
  problems: string[];
}

export interface BookGraphResult {
  graph: Graph;
  /** Each chapter with its notes, in outline order, with the problems added for it; empty when no outline was read. */
  chapters: ChapterProblems[];
  justifications: Justification[];
  held: Held[];
  /** Questions stage B put to the book. */
  questions: number;
  usage: { savant: Usage; sonnet: Usage };
}

/** Call-log slot of stage B for one chapter and round. */
export const piecesSlot = (c: number, round: number): number => c * 10 + round;

/** The key of a book's stage B call log: lines under another key belong to another book or other settings. */
export function piecesLogKey(book: Book, maxRounds: number, maxQuestions: number, maxQuotedWords: number, limits: Limits): string {
  return piecesLogKeys(book, maxRounds, maxQuestions, maxQuotedWords, limits).key;
}

/** piecesLogKey with the keys of the same book and settings under every other licence record (keysOverLicences). */
export function piecesLogKeys(book: Book, maxRounds: number, maxQuestions: number, maxQuotedWords: number, limits: Limits): { key: string; olderKeys: string[] } {
  return keysOverLicences(book, (text, source) => `${text}-${shortHash(JSON.stringify([source, maxRounds, maxQuestions, maxQuotedWords, limits, "course-pieces-v1"]))}`);
}

const OTHER_PIECES = "lara-bok: the course's Sonnet call log belongs to another book or other settings; give another course folder";

/**
 * Stages A and B for one book. Savant answers the outline and each chapter; Sonnet turns each
 * chapter's answer into strict karta pieces, or asks up to maxQuestions questions, which are put
 * to Savant and answered, for at most maxRounds rounds. Pieces are held at the smallest grain:
 * a piece at fault is left out and repaired alone, at most MAX_REPAIRS rounds, then checked
 * once more with no call; one that still fails waits in held while the rest of the chapter goes
 * in. A reply with the wrong shape, or with more than half of its pieces at fault, is asked again
 * once with its faults; refused twice, the chapter is asked again in parts by section
 * (splitParts), each part held alone if it fails twice. A chapter without sections is held.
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
  const { key, olderKeys } = piecesLogKeys(o.book, maxRounds, maxQuestions, maxQuotedWords, limits);
  const log = await CallLog.open({
    store: o.store, path: o.sonnetCalls, key, olderKeys, model: o.sonnet, tag: PIECES_TAG, otherJob: OTHER_PIECES,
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
    held.push({ stage: "B", what: o.book.source.id + ": the outline", faults: ["Savant gave no outline that could be read, twice; no chapter was asked"], grain: "chapter", reason: "no-outline", book: o.book.source.id });
    return { graph, chapters: [], justifications, held, questions, usage: { savant: reader.usage, sonnet: sonnetUsage } };
  }
  const chapters: ChapterProblems[] = [];
  const maxChapters = o.maxChapters ?? DEFAULT_MAX_CHAPTERS;
  if (read.chapters.length > maxChapters) throw new OutlineRefused(o.book.source.id, read.chapters.length, maxChapters);
  const book = o.book.source.id;
  for (const [c, outlined] of read.chapters.entries()) {
    const chapter = outlined.label;
    /** The local heading of this chapter, to place its pieces; none places them in the book as a whole. */
    const local = reader.localChapter(c);
    const sections = local !== undefined ? sectionsOf(plan, local) : [];
    const where = book + ": " + chapter;
    const notes = await reader.chapter(c);
    if (notes === null) {
      held.push({ stage: "B", what: where, faults: ["Savant gave no answer twice"], grain: "chapter", reason: "no-notes", book, chapter });
      continue;
    }
    const problemsBefore = new Set(graph.problems.map((p) => p.id));
    const followUps: { question: string; answer: string }[] = [];
    const request = { system: GRAPH_BUILDER_SYSTEM, temperature: 0 } as const;
    /**
     * Takes an accepted reply's pieces: each piece left out is repaired alone, at most MAX_REPAIRS
     * rounds from attempt repairAt; then what is left is checked once more with no call, and what
     * still fails waits for a person.
     */
    const take = async (value: Extract<PiecesOutcome, { kind: "pieces" }>, first: Message, text: string | null, slot: number, repairAt: number, ctx: PiecesContext, at: string): Promise<void> => {
      graph = value.graph;
      justifications.push(...value.justifications);
      let remaining = value.dropped;
      const renamed: [string, string][] = [];
      const talk: Message[] = [first, { role: "assistant", parts: [{ type: "text", text: text ?? WITHHELD }] }];
      for (let k = 0; k < MAX_REPAIRS && remaining.length > 0; k++) {
        const ask = userMessage(repairMessage(remaining, o.book.source, maxQuotedWords));
        const base = graph;
        const asked = remaining;
        const repaired = await log.ask(slot, repairAt + k, { ...request, json: { schema: REPAIR_SCHEMA, name: "graph_repair" }, messages: [...talk, ask] },
          (r: Response) => checkRepair(base, jsonOf(r), ctx, asked));
        addUsage(sonnetUsage, repaired.usage);
        talk.push(ask, { role: "assistant", parts: [{ type: "text", text: repaired.text ?? WITHHELD }] });
        if (!repaired.checked.ok) continue;
        graph = repaired.checked.value.graph;
        justifications.push(...repaired.checked.value.justifications);
        remaining = repaired.checked.value.remaining;
        renamed.push(...repaired.checked.value.renamed);
      }
      const again = recheckRemaining(graph, remaining, renamed, ctx);
      graph = again.graph;
      justifications.push(...again.justifications);
      for (const d of again.remaining)
        held.push({ stage: "B", what: at + ": " + d.label, faults: d.faults, grain: "item", reason: d.reason, book, chapter, item: d.kind, title: d.title });
    };
    for (let round = 0; round <= maxRounds; round++) {
      const slot = piecesSlot(c, round);
      if (log.blocked.has(slot) && o.retryLost !== true) throw new Error(lostMessage(slot));
      // Attempts 0 and 1 hold the answers of the whole-chapter rule, replayed only: one it accepted stands.
      // A round that rule held is worked again at attempts 2 and 3 under the item rule, with no question to
      // the book, so no Savant call: its notes are in the log. A round never asked is asked there too.
      const old = [log.recorded(slot, 0), log.recorded(slot, 1)];
      const oldOk = old.includes("ok");
      const rework = !oldOk && old.some((x) => x !== undefined);
      const asRound = rework ? maxRounds : round;
      const allNotes = [read.text, notes, ...followUps.map((f) => f.answer)].join("\n");
      const ctx: PiecesContext = {
        source: o.book.source, plan, chapter: local, notes: allNotes, placeNotes: [notes, ...followUps.map((f) => f.answer)].join("\n"), round: asRound, maxRounds, maxQuestions, maxQuotedWords, limits, index: c, ...(seen ? { seen } : {}),
      };
      const messageOf = (part?: readonly string[]): string => piecesMessage({
        source: o.book.source, chapter, sections, outline: read.text, chapterNotes: notes, followUps,
        titlesSoFar: graph.concepts.map((x) => x.title), round: part !== undefined ? maxRounds : asRound, maxRounds, maxQuestions, maxQuotedWords, limits, ...(part !== undefined ? { part } : {}),
      });
      const before = graph;
      const first = userMessage(messageOf());
      const done = await askTwiceAt(log, slot, oldOk ? 0 : ITEM_RULE_ATTEMPT, { ...request, json: { schema: PIECES_SCHEMA, name: "graph_pieces" } }, first,
        (r: Response) => checkPieces(before, jsonOf(r), ctx), (u) => addUsage(sonnetUsage, u));
      if (!done.checked.ok) {
        const faults = done.checked.faults;
        const reason = (fs: readonly string[]): HeldReason => (fs.some((f) => f.endsWith(MORE_THAN_HALF)) ? "more-than-half" : "malformed");
        // The whole chapter was refused twice. Its answer is not kept, so a new call is needed: the chapter is
        // asked again in parts, a few sections a call, each part on its own attempts of this slot, with no question.
        // The local sections when the splitter found them, else the sections of Savant's outline (pieces then keep section null).
        const parts = splitParts(sections.length > 0 ? sections : reader.sections(c));
        if (parts.length < 2) {
          held.push({ stage: "B", what: where, faults, grain: "chapter", reason: reason(faults), book, chapter });
          break;
        }
        const partCtx: PiecesContext = { ...ctx, round: maxRounds };
        for (const [p, part] of parts.entries()) {
          const at = splitAttempt(p);
          const base = graph;
          const ask = userMessage(messageOf(part));
          const got = await askTwiceAt(log, slot, at, { ...request, json: { schema: PIECES_SCHEMA, name: "graph_pieces" } }, ask,
            (r: Response) => checkPieces(base, jsonOf(r), partCtx), (u) => addUsage(sonnetUsage, u));
          const named = where + " (part " + (p + 1) + " of " + parts.length + ": " + part.join("; ") + ")";
          if (!got.checked.ok) {
            held.push({ stage: "B", what: named, faults: got.checked.faults, grain: "chapter", reason: reason(got.checked.faults), book, chapter, sections: part });
            continue;
          }
          if (got.checked.value.kind === "pieces") await take(got.checked.value, ask, got.text, slot, at + 2, partCtx, where);
        }
        break;
      }
      const value = done.checked.value;
      if (value.kind === "pieces") {
        await take(value, first, done.text, slot, REPAIR_ATTEMPT, ctx, where);
        break;
      }
      for (const [q, question] of value.questions.entries()) {
        questions++;
        const answer = await reader.followUp(c, round, q, question);
        followUps.push({ question, answer: answer ?? "(The reader gave no answer.)" });
      }
    }
    chapters.push({ index: c, label: chapter, problems: graph.problems.filter((p) => !problemsBefore.has(p.id)).map((p) => p.id) });
    o.onChapter?.(c + 1, read.chapters.length);
  }
  // Places use the local headings; a person reads the chapter as the book's own outline names it.
  const names = new Map<string, string>();
  for (const [c, outlined] of read.chapters.entries()) {
    const local = reader.localChapter(c);
    if (local !== undefined && local !== outlined.label && !names.has(local)) names.set(local, outlined.label);
  }
  graph = renameChapters(graph, names);
  return { graph, chapters, justifications, held, questions, usage: { savant: reader.usage, sonnet: sonnetUsage } };
}

/**
 * The graph with each span's chapter named as the book's own outline names it. The local
 * finder may take a heading of the back matter for a chapter ("Chapter 2" over "Try It" in an
 * answer key); its places stay as they are, so no answer is asked again, and only the name a
 * person reads changes.
 */
export function renameChapters(graph: Graph, names: ReadonlyMap<string, string>): Graph {
  if (names.size === 0) return graph;
  const span = <S extends { chapter?: string }>(s: S): S => (s.chapter !== undefined && names.has(s.chapter) ? { ...s, chapter: names.get(s.chapter)! } : s);
  return {
    ...graph,
    concepts: graph.concepts.map((c) => ({ ...c, spans: c.spans.map(span) })),
    problems: graph.problems.map((p) => (p.span !== undefined ? { ...p, span: span(p.span) } : p)),
  };
}
