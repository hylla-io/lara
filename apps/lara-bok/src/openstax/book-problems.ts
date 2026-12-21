/**
 * The OpenStax part of a course made workable from the books' own structured source, with no model
 * and no call. Stage B listed a book's problems by their number and a line of its own words
 * ("Exercise 9–18: Work through three population scenarios."); the items file holds every
 * example, Try It, checkpoint and exercise as the book prints it, and the book's worked solution
 * or answer where the source has one. This pass:
 *
 * 1. finds each problem's item by its chapter, section, kind and number (resolveLabel), splits a
 *    range or a list into one problem an exercise (the first keeps the problem's id, the others
 *    get an id from their item, so a second run makes the same ids), and poses each in the book's
 *    words with the item's place (BookItem): the credit line says where, so no attribution
 *    paragraph sits in the statement;
 * 2. gives it the book's work: a worked solution's steps as hints, one at a time, and an answer a
 *    page can check when the book's answer is one number or one expression;
 * 3. adds the items stage B never listed, tied to a concept only by a rule that is sure
 *    (linkItem), each marked added, so a page lists them only on request;
 * 4. marks an item whose statement leans on a figure the course does not hold, so practice picks
 *    it last.
 *
 * Run again on its own output it finds every problem by its item and changes nothing.
 */
import { type Answer, type Block, type BookItem, type Graph, type Problem, type Source, type Span, shortHash, sourceMayShare, statementBody } from "karta";
import { parse, toSympy } from "kvot";
import type { ItemKind, SourceItem } from "./cnxml.ts";
import type { SourceItemsFile } from "./source-items.ts";
import type { Held } from "../course/pieces.ts";
import { contentWords } from "./statements-from-source.ts";
import { mathFaults, mendMathEdges } from "./math-edges.ts";

/** One book of the course with its items file. */
export interface BookSource {
  source: Source;
  file: SourceItemsFile;
}

const LABELLED = /^\s*Exercise\s+([^:\n]{1,60}):\s*/u;
/** The most exercises one range or list is split into; a longer one is a misreading, left for a person. */
export const MAX_SPLIT = 60;
/** At most this many worked steps are hints; the rest join the last. */
export const MAX_STEPS = 6;
/** A worked step shorter than this joins the next one. */
const MIN_STEP = 60;

// ---- an item's identity, words and work ----------------------------------------------------------

/** The item's place in the source, the same at every conversion. */
export const itemRef = (it: SourceItem): string => it.module + "#" + (it.id ?? [it.part, it.section ?? "", it.kind, it.number].join("-"));

const KIND_LABEL: Readonly<Record<ItemKind, string>> = { example: "Example ", "try-it": "Try It #", checkpoint: "Checkpoint ", exercise: "Exercise " };
/** The label a page shows: "Example 7", "Try It #3", "Checkpoint 1.12", "Exercise 54". */
export const itemLabel = (it: SourceItem): string => KIND_LABEL[it.kind] + it.number;

/** Where the item is, as a credit line says it. */
export function itemWhere(it: SourceItem): string {
  if (it.part === "review-exercises") return "chapter " + it.chapter + " review exercises";
  if (it.part === "practice-test") return "chapter " + it.chapter + " practice test";
  return it.section !== undefined && it.section !== "" ? "section " + it.section : "chapter " + it.chapter;
}

const FIGURE_HOLDER = /\[(?:image|figure)(?:\s+[\w.-]+)?\s*:/iu;
const FIGURE_NAMED = /\bFigure\s+\d+(?:\.\d+)?\b|\b(?:graph|figure|diagram|picture)\s+(?:shown|below|above)\b|\bshown (?:below|above|here)\b/iu;
/** Whether the item's words lean on a figure: a placeholder where the book has a picture, or a figure named. */
export const needsFigure = (it: SourceItem): boolean => [it.instruction ?? "", it.statement].some((t) => FIGURE_HOLDER.test(t) || FIGURE_NAMED.test(t));

/** The statement a problem poses: its label, the group's instruction, an example's title, the statement; formulas mended. */
export function itemStatement(it: SourceItem): string {
  const title = it.kind === "example" && it.title !== undefined && it.title.trim() !== "" ? it.title.trim().replace(/[.:]?$/u, ". ") : "";
  return mendMathEdges(itemLabel(it) + ": " + (it.instruction !== undefined && it.instruction.trim() !== "" ? it.instruction.trim() + " " : "") + title + it.statement.trim());
}

const text = (t: string): Block => ({ kind: "text", text: t });

/** A worked solution in steps, each a paragraph of the book's; short ones join the next, and at most MAX_STEPS. */
export function workedSteps(solution: string): string[] {
  const paras = solution.split(/\n+/u).map((s) => s.trim()).filter((s) => s !== "");
  const out: string[] = [];
  let carry = "";
  for (const p of paras) {
    const joined = carry === "" ? p : carry + " " + p;
    if (joined.length < MIN_STEP) carry = joined;
    else {
      out.push(joined);
      carry = "";
    }
  }
  if (carry !== "") {
    if (out.length > 0) out[out.length - 1] += " " + carry;
    else out.push(carry);
  }
  while (out.length > MAX_STEPS) {
    const last = out.pop()!;
    out[out.length - 1] += " " + last;
  }
  return out;
}

const NUMBER = /^\s*\$?\s*(-?\d+(?:\.\d+)?)\s*\$?\s*\.?\s*$/u;
const ONE_FORMULA = /^\s*\$([^$]+)\$\s*\.?\s*$/u;
/** Marks of an answer that is more than one value: a list, a choice of signs, an inequality, words, an approximation. */
const NOT_ONE = /,|\\pm|\\mp|\\approx|\\text|\\mathrm|\\le|\\ge|\\ne|<|>|\\cup|\\cap|\\infty|\\\{|&|\\\\|\\begin|\\in\b|\\to|\\mid|ⓐ|\\left\[|\\int|\\sum|\\lim/u;
/** The left side of an answer "f(x)=…" that names what the right side is. */
const NAMES = /^\s*(?:[A-Za-z](?:'+)?(?:\([a-z]\))?|\\frac\{d[a-z]\}\{d[a-z]\})\s*$/u;

/**
 * The book's answer as one a page can check: one number (to the places the book gives), or one
 * expression (SymPy's form of it, for the math service to compare); null for any other answer.
 */
export function checkableAnswer(answer: string): Answer | null {
  const n = NUMBER.exec(answer);
  if (n !== null) {
    const digits = n[1]!.split(".")[1]?.length ?? 0;
    return { kind: "number", value: Number(n[1]), check: { method: "tolerance", absolute: digits > 0 ? 0.5 * 10 ** -digits : 1e-9 } };
  }
  const f = ONE_FORMULA.exec(answer);
  if (f === null) return null;
  let latex = f[1]!.trim().replace(/[.,;]$/u, "");
  if (NOT_ONE.test(latex)) return null;
  const sides = latex.split("=");
  if (sides.length > 2) return null;
  if (sides.length === 2) {
    if (!NAMES.test(sides[0]!)) return null;
    latex = sides[1]!.trim();
  }
  if (latex === "") return null;
  const tree = parse(latex);
  if (!tree.ok) return null;
  const s = toSympy(tree.tree);
  return s.ok ? { kind: "expr", value: s.code, check: { method: "symbolic-equal" } } : null;
}

/** What the book gives a learner for an item: hints one at a time, an answer and a solution; null when it gives none. */
export function itemWork(it: SourceItem): { answer: Answer; hints: Block[][]; solution: Block[]; worked: boolean; checkable: boolean } | null {
  const hint = it.hint !== undefined && it.hint.trim() !== "" ? [[text(mendMathEdges(it.hint.trim()))]] : [];
  const book = it.answer !== undefined && it.answer.trim() !== "" ? mendMathEdges(it.answer.trim()) : null;
  if (book === null) return hint.length === 0 ? null : { answer: { kind: "free", value: "", check: { method: "person" } }, hints: hint, solution: [], worked: false, checkable: false };
  if (it.kind === "example") {
    return { answer: { kind: "free", value: book, check: { method: "person" } }, hints: [...hint, ...workedSteps(book).map((s) => [text(s)])], solution: [text(book)], worked: true, checkable: false };
  }
  const checked = checkableAnswer(book);
  return { answer: checked ?? { kind: "free", value: book, check: { method: "person" } }, hints: [...hint, [text("The book's answer: " + book)]], solution: [text(book)], worked: false, checkable: checked !== null };
}

// ---- finding a problem's items ---------------------------------------------------------------------

export type Found = { ok: true; items: SourceItem[]; how: string } | { ok: false; why: string; code: UnresolvedCode };
export type UnresolvedCode = "no-label" | "no-chapter" | "not-a-printed-label" | "not-printed" | "too-long" | "may-be-another" | "duplicate";

const chapterNumber = (p: Problem): number | undefined => {
  const m = /Chapter\s+(\d+)/iu.exec(p.span?.chapter ?? "");
  return m ? Number(m[1]) : undefined;
};
const sectionNumber = (p: Problem): string | undefined => /^\s*(\d+\.\d+)\b/u.exec(p.span?.section ?? "")?.[1];

/** The label stage B wrote ("54", "Example 7", "9–18"), from "Exercise <label>:" at the head of the statement. */
export const labelOf = (p: Problem): string | undefined => {
  const first = p.statement[0];
  return first?.kind === "text" ? LABELLED.exec(first.text)?.[1]?.trim() : undefined;
};

/** The old words of a problem, without its label: what it says it is about. */
const oldWords = (p: Problem): Set<string> => contentWords(statementBody(p.statement.map((b) => (b.kind === "text" ? b.text : "")).join(" ")).replace(LABELLED, ""));
const itemWords = (it: SourceItem): Set<string> => contentWords([it.instruction ?? "", it.title ?? "", it.statement].join(" "));
const sharedOf = (a: Set<string>, b: Set<string>, kind: string): number => [...a].filter((w) => w.startsWith(kind) && b.has(w)).length;
/** Whole words first, then words by their first letters, then numbers: each only breaks the tie of the one before. */
const score = (a: Set<string>, b: Set<string>): number => 10000 * sharedOf(a, b, "w") + 100 * sharedOf(a, b, "s") + sharedOf(a, b, "#");

/** A book's items indexed for finding. */
export class BookIndex {
  readonly byRef = new Map<string, SourceItem>();
  readonly order = new Map<SourceItem, number>();
  private readonly byChapter = new Map<number, SourceItem[]>();
  constructor(readonly file: SourceItemsFile) {
    file.items.forEach((it, i) => {
      this.byRef.set(itemRef(it), it);
      this.order.set(it, i);
      const list = this.byChapter.get(it.chapter) ?? [];
      list.push(it);
      this.byChapter.set(it.chapter, list);
    });
  }
  chapter(n: number): SourceItem[] {
    return this.byChapter.get(n) ?? [];
  }
  index(it: SourceItem): number {
    return this.order.get(it) ?? -1;
  }
}

/**
 * The items a problem's label names. More than one candidate: the one whose words agree with the
 * problem's; with no word to choose, the first after the item the problem before it in the course
 * resolved to (the book's order: stage B listed a section's items in order), else the first.
 */
export function resolveLabel(p: Problem, book: BookIndex, previous?: number): Found {
  const label = labelOf(p);
  if (label === undefined) return { ok: false, why: "the statement carries no exercise label", code: "no-label" };
  const chapter = chapterNumber(p);
  if (chapter === undefined) return { ok: false, why: "the problem's chapter has no number", code: "no-chapter" };
  const style = book.file.style;
  const sectionText = p.span?.section ?? "";
  const section = sectionNumber(p);
  const inChapter = book.chapter(chapter);
  const old = oldWords(p);
  const choose = (cands: SourceItem[], what: string, before: number | undefined = previous): Found => {
    if (cands.length === 0) return { ok: false, why: "the book prints no " + what + " in chapter " + chapter + (section !== undefined ? " section " + section : ""), code: "not-printed" };
    if (cands.length === 1) return { ok: true, items: cands, how: what };
    const scored = cands.map((c) => ({ c, s: score(old, itemWords(c)) })).sort((a, b) => b.s - a.s || book.index(a.c) - book.index(b.c));
    if (scored[0]!.s > 0 && scored[0]!.s > scored[1]!.s) return { ok: true, items: [scored[0]!.c], how: what + ", the one whose words agree" };
    const inOrder = [...cands].sort((a, b) => book.index(a) - book.index(b));
    const after = before === undefined ? undefined : inOrder.find((c) => book.index(c) > before);
    return { ok: true, items: [after ?? inOrder[0]!], how: what + ", by the book's order" };
  };
  const part = /review/iu.test(sectionText) ? "review-exercises" : /practice/iu.test(sectionText) ? "practice-test" : undefined;
  const exercises = (n: string): SourceItem[] => {
    const all = inChapter.filter((i) => i.kind === "exercise" && i.number === n);
    if (style === "calculus") return all;
    if (part !== undefined) return all.filter((i) => i.part === part);
    if (section !== undefined) {
      const own = all.filter((i) => i.part === "section-exercises" && i.section === section);
      return own.length > 0 ? own : all.filter((i) => i.section === section);
    }
    return all;
  };
  const many = (numbers: string[], pick: (n: string) => SourceItem[], what: (n: string) => string): Found => {
    if (numbers.length > MAX_SPLIT) return { ok: false, why: "the range " + label + " holds more than " + MAX_SPLIT + " items", code: "too-long" };
    const out: SourceItem[] = [];
    let prev = previous;
    for (const n of numbers) {
      const r = choose(pick(n), what(n), prev);
      if (!r.ok) return r;
      out.push(...r.items);
      prev = book.index(r.items[0]!);
    }
    return { ok: true, items: out, how: what(numbers[0]!) + " to " + numbers.at(-1) };
  };
  const span = (a: number, b: number): string[] | null => (b < a ? null : Array.from({ length: b - a + 1 }, (_, i) => String(a + i)));
  let m: RegExpExecArray | null;
  if ((m = /^Example\s+(\d+(?:\.\d+)?)$/iu.exec(label))) {
    const c = inChapter.filter((i) => i.kind === "example" && i.number === m![1]);
    return choose(style === "precalculus" && section !== undefined ? c.filter((i) => i.section === section) : c, "Example " + m[1]);
  }
  if ((m = /^Try It\s+(\d+\.\d+)\s*#\s*(\d+)$/iu.exec(label))) {
    const sec = m[1];
    return choose(inChapter.filter((i) => i.kind === "try-it" && i.number === m![2] && i.section === sec), "Try It #" + m[2] + " of section " + sec);
  }
  if ((m = /^Try It\s*#?\s*(\d+)$/iu.exec(label))) {
    const c = inChapter.filter((i) => i.kind === "try-it" && i.number === m![1]);
    return choose(section !== undefined ? c.filter((i) => i.section === section) : c, "Try It #" + m[1]);
  }
  if ((m = /^Checkpoints?\s+(\d+)\.(\d+)\s*[\u2013\u2014-]\s*(?:\d+\.)?(\d+)$/iu.exec(label))) {
    const nums = span(Number(m[2]), Number(m[3]));
    if (nums === null) return { ok: false, why: "the range " + label + " runs backwards", code: "not-a-printed-label" };
    const ch = m[1];
    return many(nums.map((n) => ch + "." + n), (n) => inChapter.filter((i) => i.kind === "checkpoint" && i.number === n), (n) => "Checkpoint " + n);
  }
  if ((m = /^Checkpoints?\s+(\d+\.\d+)$/iu.exec(label))) return choose(inChapter.filter((i) => i.kind === "checkpoint" && i.number === m![1]), "Checkpoint " + m[1]);
  if ((m = /^(\d+)\.(\d+)$/u.exec(label)) && style === "calculus")
    return choose(inChapter.filter((i) => (i.kind === "checkpoint" || i.kind === "example") && i.number === label), "Checkpoint or Example " + label);
  if ((m = /^(\d+)\.(\d+)\.(\d+)$/u.exec(label))) {
    const sec = m[1] + "." + m[2];
    return choose(inChapter.filter((i) => i.kind === "exercise" && i.number === m![3] && (style === "calculus" || i.section === sec)), "exercise " + m[3] + " of " + sec);
  }
  if ((m = /^(\d+)$/u.exec(label))) return choose(exercises(m[1]!), "exercise " + m[1]);
  if ((m = /^(\d+)\s*[\u2013\u2014-]\s*(\d+)$/u.exec(label))) {
    const nums = span(Number(m[1]), Number(m[2]));
    if (nums === null) return { ok: false, why: "the range " + label + " runs backwards", code: "not-a-printed-label" };
    return many(nums, exercises, (n) => "exercise " + n);
  }
  if (/^\d+(?:\s*,\s*\d+)+$/u.test(label)) return many(label.split(/\s*,\s*/u), exercises, (n) => "exercise " + n);
  return { ok: false, why: "the label " + JSON.stringify(label) + " is not one the book prints", code: "not-a-printed-label" };
}

/** Content words the old statement shares with the item's, by their first letters. */
export const agreement = (p: Problem, it: SourceItem): number => sharedOf(oldWords(p), itemWords(it), "s");

/**
 * Whether a single item found by its number may not be the one stage B meant: the old words share
 * nothing with it, say something (three content words or more), and another item of its kind in
 * its section shares two words or more with them. Then a person should look.
 */
export function betterFit(p: Problem, it: SourceItem, book: BookIndex): SourceItem | null {
  const old = oldWords(p);
  if ([...old].filter((w) => w.startsWith("s")).length < 3 || sharedOf(old, itemWords(it), "s") > 0) return null;
  const near = book.chapter(it.chapter).filter((o) => o !== it && o.kind === it.kind && o.section === it.section && o.part === it.part);
  const best = near.map((o) => ({ o, n: sharedOf(old, itemWords(o), "s") })).sort((a, b) => b.n - a.n)[0];
  return best !== undefined && best.n >= 2 ? best.o : null;
}

// ---- tying an item stage B never listed to a concept ---------------------------------------------

export type LinkRule = "group" | "after-example" | "one-concept" | "words";

/** A book's concepts by chapter and section number, with the words of their names. */
export interface ConceptPlaces {
  bySection: Map<string, string[]>;
  byChapter: Map<number, string[]>;
  words: Map<string, Set<string>>;
}

/** Words too common in a mathematics book to tell its concepts apart. */
const GENERIC = new Set(["function", "graph", "equation", "value", "number", "using", "use", "find", "form", "problem", "rule", "theorem", "formula", "definition", "property", "method", "solving", "solve", "general", "basic", "simple", "real", "two", "one", "write", "given", "following", "each", "with", "the", "and", "for", "from", "into", "its", "that", "this", "what", "when", "how", "are", "not"]);
/** A word as the link compares it: lower case, a plural made singular. */
const singular = (w: string): string => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 4 && /(?:ss|us|is)$/u.test(w) ? w : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** The content words of a text for linking: letters only, formulas left out, common words left out, each once. */
export function linkWords(text: string): Set<string> {
  return new Set(text.replace(/\$[^$]*\$/gu, " ").toLowerCase().split(/[^a-z]+/u).filter((w) => w.length >= 3).map(singular).filter((w) => !GENERIC.has(w)));
}

export function conceptPlaces(graph: Graph, source: string): ConceptPlaces {
  const bySection = new Map<string, string[]>();
  const byChapter = new Map<number, string[]>();
  const words = new Map<string, Set<string>>();
  const add = (m: Map<string | number, string[]>, k: string | number, id: string): void => {
    const l = m.get(k) ?? [];
    if (!l.includes(id)) l.push(id);
    m.set(k, l);
  };
  for (const c of graph.concepts)
    for (const s of c.spans) {
      if (s.source !== source) continue;
      const ch = /Chapter\s+(\d+)/iu.exec(s.chapter ?? "");
      const sec = /^\s*(\d+\.\d+)\b/u.exec(s.section ?? "");
      if (sec) add(bySection as Map<string | number, string[]>, sec[1]!, c.id);
      if (ch) add(byChapter as Map<string | number, string[]>, Number(ch[1]), c.id);
      words.set(c.id, linkWords(c.title));
    }
  return { bySection, byChapter, words };
}

/**
 * The concepts an item stage B never listed exercises, by the first rule that is sure, or null:
 * - group: an exercise under the same instruction, in the same section, as a listed problem takes
 *   that problem's concepts (the nearest such in the book's order);
 * - after-example: a Try It or checkpoint right after a listed example practises it;
 * - one-concept: its section (a calculus book: its chapter) holds one concept;
 * - words: the one concept of its section or chapter whose name shares the most words with the
 *   item's (whole words, common ones left out), strictly more than any other: two words at least,
 *   or the one word of a one-word name.
 */
export function linkItem(it: SourceItem, book: BookIndex, listed: ReadonlyMap<SourceItem, string[]>, places: ConceptPlaces): { concepts: string[]; rule: LinkRule } | null {
  const at = book.index(it);
  if (it.instruction !== undefined && it.instruction.trim() !== "") {
    const same = [...listed.keys()].filter((o) => o.module === it.module && o.part === it.part && o.instruction === it.instruction)
      .sort((a, b) => Math.abs(book.index(a) - at) - Math.abs(book.index(b) - at) || book.index(a) - book.index(b));
    if (same.length > 0) return { concepts: [...listed.get(same[0]!)!], rule: "group" };
  }
  if (it.kind === "try-it" || it.kind === "checkpoint") {
    const before = book.file.items[at - 1];
    if (before !== undefined && before.kind === "example" && before.module === it.module && listed.has(before)) return { concepts: [...listed.get(before)!], rule: "after-example" };
  }
  const pool = it.section !== undefined && places.bySection.has(it.section) ? places.bySection.get(it.section)! : places.byChapter.get(it.chapter) ?? [];
  if (pool.length === 1) return { concepts: [pool[0]!], rule: "one-concept" };
  const mine = linkWords([it.title ?? "", it.instruction ?? "", it.statement].join(" "));
  const scored = pool.map((id) => {
    const name = places.words.get(id) ?? new Set<string>();
    return { id, n: [...name].filter((w) => mine.has(w)).length, size: name.size };
  }).sort((a, b) => b.n - a.n);
  const top = scored[0];
  if (top !== undefined && (top.n >= 2 || (top.n === 1 && top.size === 1)) && (scored[1] === undefined || top.n > scored[1].n)) return { concepts: [top.id], rule: "words" };
  return null;
}

// ---- the pass ----------------------------------------------------------------------------------------

export interface BookReport {
  source: string;
  /** The book's problems in the course, those already in the book's words, and those that only pointed at the book. */
  problems: number;
  quoted: number;
  stubs: number;
  /** Problems posed from their items now: stubs, and quoted ones given their work. */
  resolved: number;
  stubsResolved: number;
  /** Ranges and lists split, and the problems they became. */
  ranges: number;
  split: number;
  /** Items stage B never listed, added, by kind and by the rule that tied them; and those left out with no sure concept. */
  added: Record<ItemKind, number>;
  linkedBy: Record<LinkRule, number>;
  notAdded: number;
  unresolved: { id: string; label: string; code: UnresolvedCode; why: string }[];
  /** Problems with the book's worked solution, with its answer, and with an answer a page can check. */
  worked: number;
  answered: number;
  checkable: number;
  /** Problems needing the book's figure. */
  figures: number;
  /** Formulas posed that kvot cannot read. */
  mathFaults: { id: string; latex: string; fault: string }[];
}

export interface BookProblemsResult {
  graph: Graph;
  reports: BookReport[];
  /** A split problem's id and the ids of every problem it became, in order. */
  splits: Map<string, string[]>;
  /** Stubs now posed, by what their held entry names: book, chapter, label, section. */
  posed: { book: string; chapter?: string; label: string; section?: string }[];
  changed: boolean;
}

const emptyKinds = (): Record<ItemKind, number> => ({ example: 0, "try-it": 0, checkpoint: 0, exercise: 0 });

/** The problem an item makes, from a problem whose place and ties it keeps (or from nothing: an added item). */
function posedFrom(base: Problem, it: SourceItem, id: string, added: boolean): Problem {
  const work = itemWork(it);
  const figure = needsFigure(it);
  const item: BookItem = { ref: itemRef(it), kind: it.kind, label: itemLabel(it), where: itemWhere(it), ...(added ? { added: true } : {}), ...(figure ? { figure: true } : {}) };
  const { item: _old, ...rest } = base;
  return {
    ...rest, id, statement: [text(itemStatement(it))],
    ...(work !== null ? { answer: work.answer, hints: work.hints, ...(work.solution.length > 0 ? { solution: work.solution } : {}) } : {}),
    redistributable: true, item,
  };
}

/** The span's chapter and section names the course already uses for a book, by number. */
function spanNames(graph: Graph, source: string): { chapters: Map<number, string>; sections: Map<string, string> } {
  const count = new Map<string, number>();
  const bump = (k: string): void => void count.set(k, (count.get(k) ?? 0) + 1);
  const note = (s: Span | undefined): void => {
    if (s?.source !== source) return;
    if (s.chapter !== undefined) bump("c" + s.chapter);
    if (s.section !== undefined) bump("s" + s.section);
  };
  for (const p of graph.problems) note(p.span);
  for (const c of graph.concepts) for (const s of c.spans) note(s);
  const chapters = new Map<number, string>();
  const sections = new Map<string, string>();
  for (const [k] of [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    const name = k.slice(1);
    if (k[0] === "c") {
      const m = /Chapter\s+(\d+)/iu.exec(name);
      if (m && !chapters.has(Number(m[1]))) chapters.set(Number(m[1]), name);
    } else {
      const m = /^\s*(\d+\.\d+)\s/u.exec(name);
      if (m && !/exercises|practice|review/iu.test(name) && !sections.has(m[1]!)) sections.set(m[1]!, name);
    }
  }
  return { chapters, sections };
}

/**
 * The pass over a graph and its OpenStax books. books: each with its items file; a book that may
 * not be shared is left as it is. add: also add the items stage B never listed (default true).
 */
export function bookProblems(graph: Graph, books: readonly BookSource[], o: { add?: boolean } = {}): BookProblemsResult {
  const reports: BookReport[] = [];
  const splits = new Map<string, string[]>();
  const posed: BookProblemsResult["posed"] = [];
  const replaced = new Map<string, Problem[]>();
  const appended: Problem[] = [];
  const ids = new Set(graph.problems.map((p) => p.id));
  const freshId = (source: string, it: SourceItem): string => {
    const base = source + "/problem-" + shortHash(source + "|" + itemRef(it));
    let id = base;
    for (let k = 2; ids.has(id); k++) id = base + "-" + k;
    ids.add(id);
    return id;
  };
  for (const { source, file } of books) {
    if (!sourceMayShare(source)) continue;
    const book = new BookIndex(file);
    const r: BookReport = {
      source: source.id, problems: 0, quoted: 0, stubs: 0, resolved: 0, stubsResolved: 0, ranges: 0, split: 0, added: emptyKinds(),
      linkedBy: { group: 0, "after-example": 0, "one-concept": 0, words: 0 }, notAdded: 0, unresolved: [], worked: 0, answered: 0, checkable: 0, figures: 0, mathFaults: [],
    };
    const mine = graph.problems.filter((p) => p.span?.source === source.id);
    r.problems = mine.length;
    /** Item to the problem that holds it, and the concepts of every listed item. */
    const taken = new Map<SourceItem, string>();
    const listed = new Map<SourceItem, string[]>();
    // Problems posed by an earlier run are found by their item first: they hold it whatever comes after.
    for (const p of mine) {
      const it = p.item !== undefined ? book.byRef.get(p.item.ref) : undefined;
      if (it === undefined || taken.has(it)) continue;
      taken.set(it, p.id);
      // Only what stage B listed ties an item it never listed: an added one ties nothing, so a second run adds nothing new.
      if (p.item?.added !== true) listed.set(it, p.concepts);
    }
    const lastIn = new Map<number, number>();
    for (const p of mine) {
      const chapter = chapterNumber(p) ?? -1;
      const quoted = p.redistributable === true;
      if (p.item !== undefined) {
        const it = book.byRef.get(p.item.ref);
        if (it !== undefined && taken.get(it) === p.id) {
          replaced.set(p.id, [posedFrom(p, it, p.id, p.item.added === true)]);
          lastIn.set(chapter, book.index(it));
          if (p.item.added !== true) (r.resolved++, quoted ? r.quoted++ : r.stubs++);
          continue;
        }
      }
      if (quoted) r.quoted++;
      else r.stubs++;
      const found = resolveLabel(p, book, lastIn.get(chapter));
      const label = labelOf(p) ?? "";
      if (!found.ok) {
        r.unresolved.push({ id: p.id, label, code: found.code, why: found.why });
        continue;
      }
      const free = found.items.filter((it) => !taken.has(it));
      if (free.length === 0) {
        const it = found.items[0]!;
        r.unresolved.push({ id: p.id, label, code: "duplicate", why: "the book's " + itemLabel(it) + " is already problem " + taken.get(it) });
        continue;
      }
      if (found.items.length === 1 && !quoted) {
        const other = betterFit(p, found.items[0]!, book);
        if (other !== null) {
          r.unresolved.push({ id: p.id, label, code: "may-be-another", why: "its words share none with the book's " + itemLabel(found.items[0]!) + " and two or more with " + itemLabel(other) + "; a person should look" });
          continue;
        }
      }
      const made = free.map((it, i) => posedFrom(p, it, i === 0 ? p.id : freshId(source.id, it), false));
      free.forEach((it, i) => (taken.set(it, made[i]!.id), listed.set(it, p.concepts)));
      replaced.set(p.id, made);
      lastIn.set(chapter, book.index(free.at(-1)!));
      r.resolved++;
      if (!quoted) {
        r.stubsResolved++;
        posed.push({ book: source.id, ...(p.span?.chapter !== undefined ? { chapter: p.span.chapter } : {}), label, ...(p.span?.section !== undefined ? { section: p.span.section } : {}) });
      }
      if (made.length > 1 || found.items.length > 1) {
        r.ranges++;
        r.split += made.length;
        splits.set(p.id, made.map((x) => x.id));
      }
    }
    if (o.add !== false) {
      const places = conceptPlaces(graph, source.id);
      const names = spanNames(graph, source.id);
      for (const it of file.items) {
        if (taken.has(it)) continue;
        const link = linkItem(it, book, listed, places);
        if (link === null) {
          r.notAdded++;
          continue;
        }
        const span: Span = {
          source: source.id, chapter: names.chapters.get(it.chapter) ?? "Chapter " + it.chapter + ". " + it.chapterTitle,
          ...(file.style === "precalculus" && it.section !== undefined ? { section: names.sections.get(it.section) ?? it.section + " " + (it.sectionTitle ?? "") } : {}),
        };
        const base: Problem = { id: "", statement: [], concepts: link.concepts, difficulty: 2, answer: { kind: "free", value: "", check: { method: "person" } }, hints: [], solution: [], span };
        const p = posedFrom(base, it, freshId(source.id, it), true);
        taken.set(it, p.id);
        appended.push(p);
        r.added[it.kind]++;
        r.linkedBy[link.rule]++;
      }
    }
    // The counts of what the book's problems are now.
    const now = [...[...replaced.entries()].filter(([id]) => mine.some((p) => p.id === id)).flatMap(([, ps]) => ps), ...appended.filter((p) => p.span?.source === source.id)];
    for (const p of now) {
      const it = book.byRef.get(p.item!.ref)!;
      if (it.answer !== undefined && it.answer.trim() !== "") (it.kind === "example" ? r.worked++ : r.answered++);
      if (p.answer.kind === "number" || p.answer.kind === "expr") r.checkable++;
      if (p.item?.figure === true) r.figures++;
      for (const t of [...p.statement, ...p.hints.flat(), ...p.solution]) if (t.kind === "text") for (const f of mathFaults(t.text)) r.mathFaults.push({ id: p.id, ...f });
    }
    reports.push(r);
  }
  const problems = [...graph.problems.flatMap((p) => replaced.get(p.id) ?? [p]), ...appended];
  // Added items already in the graph (an earlier run) are replaced in place; new ones are appended in the book's order.
  const changed = JSON.stringify(problems) !== JSON.stringify(graph.problems);
  return { graph: changed ? { ...graph, problems } : graph, reports, splits, posed, changed };
}

// ---- the held list, and the report -----------------------------------------------------------------

const heldKey = (book: string, chapter: string | undefined, title: string | undefined, section: string | undefined): string => [book, chapter ?? "", title ?? "", section ?? ""].join("|");

/** The held list without the thin-statement entries of the stubs now posed: the book, chapter, "Exercise <label>" and section agree. */
export function releaseHeld(held: readonly Held[], posed: BookProblemsResult["posed"]): { held: Held[]; released: Held[] } {
  const now = new Set(posed.map((p) => heldKey(p.book, p.chapter, "Exercise " + p.label, p.section)));
  const released: Held[] = [];
  const kept = held.filter((h) => {
    const go = h.reason === "thin-statement" && h.book !== undefined && now.has(heldKey(h.book, h.chapter, h.title, h.sections?.[0]));
    if (go) released.push(h);
    return !go;
  });
  return { held: kept, released };
}

const UNRESOLVED_WORDS: Readonly<Record<UnresolvedCode, string>> = {
  "no-label": "no exercise label", "no-chapter": "no chapter number", "not-a-printed-label": "a label the book does not print", "not-printed": "no such item in the book",
  "too-long": "a range too long", "may-be-another": "may name another item", duplicate: "the same item as another problem",
};

/** The report in lines: a book a few lines, then the totals. */
export function formatBookProblems(reports: readonly BookReport[]): string[] {
  const lines: string[] = [];
  const sum = (f: (r: BookReport) => number): number => reports.reduce((n, r) => n + f(r), 0);
  const addedOf = (r: BookReport): number => r.added.example + r.added["try-it"] + r.added.checkpoint + r.added.exercise;
  const unresolved = (rs: readonly BookReport[]): string => {
    const by = new Map<UnresolvedCode, number>();
    for (const r of rs) for (const u of r.unresolved) by.set(u.code, (by.get(u.code) ?? 0) + 1);
    return by.size === 0 ? "none" : [...by].map(([c, n]) => n + " " + UNRESOLVED_WORDS[c]).join(", ");
  };
  for (const r of reports) {
    lines.push(r.source + ": " + r.problems + " problems, " + r.quoted + " in the book's words, " + r.stubs + " that only pointed at it.");
    lines.push("  Posed from the book's items: " + r.resolved + " (" + r.stubsResolved + " of the " + r.stubs + " that only pointed); " + r.ranges + " ranges and lists split into " + r.split + " problems.");
    lines.push("  Added, never listed before: " + addedOf(r) + " (" + r.added.example + " examples, " + r.added["try-it"] + " Try Its, " + r.added.checkpoint + " checkpoints, " + r.added.exercise + " exercises); tied by instruction group "
      + r.linkedBy.group + ", by the example before " + r.linkedBy["after-example"] + ", by a one-concept section " + r.linkedBy["one-concept"] + ", by name " + r.linkedBy.words + "; left out with no sure concept: " + r.notAdded + ".");
    lines.push("  Unresolved: " + r.unresolved.length + " (" + unresolved([r]) + ").");
    lines.push("  With the book's worked solution: " + r.worked + "; with its answer: " + r.answered + "; checkable here: " + r.checkable + ". Needing the book's figure: " + r.figures + ". Formulas kvot cannot read: " + r.mathFaults.length + ".");
  }
  lines.push("All books: " + sum((r) => r.stubsResolved) + " of " + sum((r) => r.stubs) + " stubs posed; " + sum((r) => r.ranges) + " ranges split into " + sum((r) => r.split) + "; " + sum(addedOf) + " added; "
    + sum((r) => r.unresolved.length) + " unresolved (" + unresolved(reports) + "); " + sum((r) => r.worked) + " worked solutions, " + sum((r) => r.answered) + " answers, " + sum((r) => r.checkable) + " checkable; "
    + sum((r) => r.figures) + " need the book's figure; " + sum((r) => r.mathFaults.length) + " formulas do not read.");
  return lines;
}
