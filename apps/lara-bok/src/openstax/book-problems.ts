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
 * 4. shows the book's figures where its texts stand them (statement, hints, solution), and marks an
 *    item whose statement leans on a figure the course does not hold (no picture, or its media file not
 *    in the book's media folder), so practice picks it last.
 *
 * Run again on its own output it finds every problem by its item and changes nothing.
 */
import { type Answer, type Block, type BookItem, type FigureBlock, type Graph, type Problem, type Source, type Span, shortHash, sourceMayShare, statementBody } from "karta";
import { parse, toSympy } from "kvot";
import { FIGURE_REF, figureFiles, type ItemKind, type SourceItem, withoutFigureRefs } from "./cnxml.ts";
import type { SourceItemsFile } from "./source-items.ts";
import type { Held } from "../course/pieces.ts";
import { contentWords } from "./statements-from-source.ts";
import { mathFaults, mendMathEdges } from "./math-edges.ts";
import { continuesOf, endGroups } from "./groups.ts";
import { plainNames, serviceReads } from "./service-names.ts";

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
/** Whether the item's words lean on a figure: a picture, a placeholder where the book has one, or a figure named. */
export const needsFigure = (it: SourceItem): boolean =>
  [it.instruction ?? "", it.statement].some((t) => figureFiles(t).length > 0 || FIGURE_HOLDER.test(withoutFigureRefs(t)) || FIGURE_NAMED.test(t));

/**
 * Whether the item's statement leans on a figure the course does not hold: a placeholder left as words (a picture
 * in a table's cell), a picture whose media file is not here (has), or a figure named with no picture shown.
 */
export function lacksFigure(it: SourceItem, has: (file: string) => boolean): boolean {
  const texts = [it.instruction ?? "", it.statement];
  if (texts.some((t) => FIGURE_HOLDER.test(withoutFigureRefs(t)))) return true;
  const files = texts.flatMap(figureFiles);
  if (files.length > 0) return !files.every(has);
  return texts.some((t) => FIGURE_NAMED.test(t));
}

/** A text without the book's footnotes (" [footnote: …]", a source's address or a data credit): the credit line says where it is from. */
export function withoutFootnotes(t: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = t.indexOf("[footnote:", i);
    if (at < 0) return (out + t.slice(i)).replace(/[ \t]+([.,;:?!])/gu, "$1").replace(/[ \t]{2,}/gu, " ");
    out += t.slice(i, at).replace(/[ \t]+$/u, "");
    let depth = 0;
    let j = at;
    for (; j < t.length; j++) {
      if (t[j] === "[") depth++;
      else if (t[j] === "]" && --depth === 0) break;
    }
    i = j + 1;
  }
}

/** The words a problem poses as its own: its label, an example's title, the statement; no group instruction, no footnote; formulas mended. */
export function itemStatement(it: SourceItem): string {
  const title = it.kind === "example" && it.title !== undefined && it.title.trim() !== "" ? it.title.trim().replace(/[.:]?$/u, ". ") : "";
  return mendMathEdges(withoutFootnotes(itemLabel(it) + ": " + title + it.statement.trim()));
}

/** The group's instruction the item sits under, as the book prints it once above the group; null when none. */
export function itemInstruction(it: SourceItem): string | null {
  const t = it.instruction?.trim() ?? "";
  return t === "" ? null : mendMathEdges(withoutFootnotes(t));
}

const text = (t: string): Block => ({ kind: "text", text: t });

const ROW = /^\|.*\|$/u;
const RULE_ROW = /^\|(?:\s*:?-{3,}:?\s*\|)+$/u;
const cells = (row: string): string[] => row.slice(1, -1).split(" | ").map((c) => c.trim());

/**
 * A text as blocks: its words as text, and each run of table rows ("| a | b |") as a table a page draws with
 * headers. The rows before a rule row ("| --- | --- |") are the header; with no rule row (a file converted before
 * the rule) the first row is. A line above the rows that names the table ("Table 1: Sales") stays in the words.
 */
export function textBlocks(t: string, figures: readonly FigureBlock[] = []): Block[] {
  const out: Block[] = [];
  let words: string[] = [];
  let rows: string[] = [];
  const flushWords = (): void => {
    const w = words.join("\n").trim();
    if (w !== "") out.push(text(w));
    words = [];
  };
  const flushRows = (): void => {
    if (rows.length === 0) return;
    const rule = rows.findIndex((r) => RULE_ROW.test(r));
    const head = rule < 0 ? rows.slice(0, 1) : rows.slice(0, rule);
    const body = rule < 0 ? rows.slice(1) : rows.slice(rule + 1);
    const width = Math.max(...[...head, ...body].map((r) => cells(r).length));
    const pad = (r: string[]): string[] => [...r, ...Array.from({ length: width - r.length }, () => "")];
    out.push({ kind: "table", header: head.length > 0 ? pad(cells(head[0]!)) : [], rows: body.map((r) => pad(cells(r))) });
    rows = [];
  };
  for (const line of t.split("\n")) {
    if (ROW.test(line.trim())) {
      flushWords();
      rows.push(line.trim());
      continue;
    }
    flushRows();
    // A figure's line ("![alt](../media/<file>)") is a figure block where it stands, the book's own words for it from the item.
    let at = 0;
    for (const m of line.matchAll(FIGURE_REF)) {
      const before = line.slice(at, m.index).trim();
      if (before !== "") words.push(before);
      flushWords();
      const file = m[2]!;
      out.push(figures.find((f) => f.file === file) ?? { kind: "figure", file, alt: m[1]!.trim() });
      at = m.index + m[0].length;
    }
    const rest = at === 0 ? line : line.slice(at).trim();
    if (rest !== "") words.push(rest);
  }
  flushRows();
  flushWords();
  return out;
}

/** The statement a problem poses, as blocks: the group's instruction (as the book prints it, above), then its own words and tables. */
export function itemBlocks(it: SourceItem): Block[] {
  const ins = itemInstruction(it);
  return [...(ins !== null ? textBlocks(ins, it.figures) : []), ...textBlocks(itemStatement(it), it.figures)];
}

/** A paragraph that is only a figure the course does not hold ("[Figure 2: …]", "[image]"): no step of its own. */
const FIGURE_ONLY = /^(?:\s*\[(?:image|figure|table)\b[^\]]*\]\s*)+$/iu;
export const figureOnly = (p: string): boolean => FIGURE_ONLY.test(p) || (figureFiles(p).length > 0 && withoutFigureRefs(p).trim() === "");
/** Two pieces of a step as one: a table's rows keep their own lines. */
const joinStep = (a: string, b: string): string => (ROW.test(a.split("\n").at(-1)!.trim()) || ROW.test(b.split("\n")[0]!.trim()) ? a + "\n" + b : a + " " + b);

/**
 * A worked solution in steps, each a paragraph of the book's; short ones join the next, a paragraph
 * that is only a figure joins the step before it (the first step's figure, the step after), and at
 * most MAX_STEPS. A table's rows stay together in their step.
 */
export function workedSteps(solution: string): string[] {
  const paras = solution.split(/\n+/u).map((s) => s.trim()).filter((s) => s !== "")
    // The rows of a table are one paragraph.
    .reduce<string[]>((acc, p) => (ROW.test(p) && acc.length > 0 && ROW.test(acc.at(-1)!.split("\n").at(-1)!) ? [...acc.slice(0, -1), acc.at(-1)! + "\n" + p] : [...acc, p]), []);
  const out: string[] = [];
  let carry = "";
  for (const p of paras) {
    if (figureOnly(p)) {
      if (carry !== "") carry = joinStep(carry, p);
      else if (out.length > 0) out[out.length - 1] = joinStep(out[out.length - 1]!, p);
      else carry = p;
      continue;
    }
    const joined = carry === "" ? p : joinStep(carry, p);
    if (joined.length < MIN_STEP) carry = joined;
    else {
      out.push(joined);
      carry = "";
    }
  }
  if (carry !== "") {
    if (out.length > 0) out[out.length - 1] = joinStep(out[out.length - 1]!, carry);
    else out.push(carry);
  }
  while (out.length > MAX_STEPS) {
    const last = out.pop()!;
    out[out.length - 1] = joinStep(out[out.length - 1]!, last);
  }
  return out;
}

const NUMBER = /^\s*\$?\s*(-?\d+(?:\.\d+)?)\s*\$?\s*\.?\s*$/u;
const ONE_FORMULA = /^\s*\$([^$]+)\$\s*\.?\s*$/u;
/** Marks of an answer that is more than one value: a list, a choice of signs, an inequality, words, an approximation. */
const NOT_ONE = /,|\\pm|\\mp|\\approx|\\text|\\mathrm|\\le|\\ge|\\ne|<|>|\\cup|\\cap|\\infty|\\\{|&|\\\\|\\begin|\\in\b|\\to|\\mid|ⓐ|\\left\[|\\int|\\sum|\\lim/u;
/** A function's name written without its backslash ("sin x"): kvot reads it as letters multiplied, s·i·n. */
const BARE_FUNCTION = /(?<![\\A-Za-z])(?:arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|ln|log|exp)(?![A-Za-z])/u;
/** The left side of an answer "f(x)=…" that names what the right side is. */
const NAMES = /^\s*(?:[A-Za-z](?:'+)?(?:\([a-z]\))?|\\frac\{d[a-z]\}\{d[a-z]\})\s*$/u;

/**
 * The book's answer as one a page can check: one number (to the places the book gives), or one
 * expression (SymPy's form of it, for the math service to compare); null for any other answer.
 * An expression is offered only when its stored form is one the math service reads (service-names.ts):
 * e is Euler's number, a name is written plainly ("theta", "c_1"), and a name the service gives
 * another meaning, or a function written without its backslash, leaves it to a person.
 */
export function checkableAnswer(answer: string): Answer | null {
  const r = readAnswer(answer);
  return r.ok ? r.answer : null;
}

/** Why an answer is not checkable: not one value, or one expression the math service would not read. */
export type AnswerReading = { ok: true; answer: Answer } | { ok: false; why: "not-one" | "not-read" };

export function readAnswer(answer: string): AnswerReading {
  const one = oneAnswer(answer);
  if (one === null) return { ok: false, why: "not-one" };
  if (one.kind === "number") return { ok: true, answer: one };
  return one.value === "" ? { ok: false, why: "not-read" } : { ok: true, answer: one };
}

function oneAnswer(answer: string): Answer | null {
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
  const unread: Answer = { kind: "expr", value: "", check: { method: "symbolic-equal" } };
  if (BARE_FUNCTION.test(latex.replace(/\\(?:operatorname|mathrm|text)\{[^}]*\}/gu, " "))) return unread;
  const tree = parse(latex);
  if (!tree.ok) return unread;
  const s = toSympy(tree.tree, { e: "euler" });
  if (!s.ok) return unread;
  const code = plainNames(s.code);
  return code !== null && serviceReads(code).ok ? { kind: "expr", value: code, check: { method: "symbolic-equal" } } : unread;
}

/** What the book gives a learner for an item: hints one at a time, an answer and a solution; null when it gives none. unread: an expression the math service would not read. */
export function itemWork(it: SourceItem): { answer: Answer; hints: Block[][]; solution: Block[]; worked: boolean; checkable: boolean; unread: boolean } | null {
  const blocks = (t: string): Block[] => textBlocks(t, it.figures);
  const hint = it.hint !== undefined && it.hint.trim() !== "" ? [blocks(mendMathEdges(withoutFootnotes(it.hint.trim())))] : [];
  const book = it.answer !== undefined && it.answer.trim() !== "" ? mendMathEdges(withoutFootnotes(it.answer.trim())) : null;
  const none = { answer: { kind: "free" as const, value: "", check: { method: "person" as const } }, solution: [], worked: false, checkable: false, unread: false };
  if (book === null) return hint.length === 0 ? null : { ...none, hints: hint };
  if (it.kind === "example") {
    return { answer: { kind: "free", value: book, check: { method: "person" } }, hints: [...hint, ...workedSteps(book).map(blocks)], solution: blocks(book), worked: true, checkable: false, unread: false };
  }
  const read = readAnswer(book);
  const said = blocks(book);
  // "The book's answer:" leads its first words; a table alone follows it.
  const told: Block[] = said[0]?.kind === "text" ? [text("The book's answer: " + said[0].text), ...said.slice(1)] : [text("The book's answer:"), ...said];
  return {
    answer: read.ok ? read.answer : { kind: "free", value: book, check: { method: "person" } }, hints: [...hint, told], solution: said, worked: false,
    checkable: read.ok, unread: !read.ok && read.why === "not-read",
  };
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

export type LinkRule = "label" | "group" | "after-example" | "one-concept" | "words" | "section-name";

/** A book's concepts by chapter and section number, with the words of their names, and those named by an item's label. */
export interface ConceptPlaces {
  bySection: Map<string, string[]>;
  byChapter: Map<number, string[]>;
  words: Map<string, Set<string>>;
  /** A concept whose name is the book's label of one of its items ("Example 2.1"): the item it is, by that label. */
  byLabel: Map<string, string>;
  /** Every word of a concept's name but the smallest (titleWords). */
  full: Map<string, Set<string>>;
}

/** Words too common in a mathematics book to tell its concepts apart. */
const GENERIC = new Set([
  "function", "graph", "equation", "value", "number", "using", "use", "find", "form", "problem", "rule", "theorem", "formula", "definition", "property", "method", "solving", "solve",
  "general", "basic", "simple", "real", "two", "one", "write", "given", "following", "each", "with", "the", "and", "for", "from", "into", "its", "that", "this", "what", "when", "how",
  "are", "not", "over", "between", "region", "area", "curve", "interval", "point", "line", "set", "variable", "term", "expression", "result", "approximate", "approximation",
  "estimate", "calculate", "compute", "evaluate", "determine", "exercise", "example", "show", "given", "under", "about", "above", "below", "along", "through", "where", "which",
  "first", "second", "third", "order", "type", "case", "part", "step", "data", "model", "table", "change", "rate", "total", "sum", "length", "find", "make", "give", "work",
  "defined", "define", "consider", "suppose", "let", "prove", "explain", "describe", "state", "verify", "following", "using", "used", "each", "both", "all",
]);
/** A word as the link compares it: lower case, a plural made singular. */
const singular = (w: string): string => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 4 && /(?:ss|us|is)$/u.test(w) ? w : w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** The content words of a text for linking: letters only, formulas left out, common words left out, each once. */
export function linkWords(text: string): Set<string> {
  return new Set(withoutFigureRefs(text).replace(/\$[^$]*\$/gu, " ").toLowerCase().split(/[^a-z]+/u).filter((w) => w.length >= 3).map(singular).filter((w) => !GENERIC.has(w)));
}
const SMALL = new Set(["the", "a", "an", "of", "in", "and", "for", "to", "on", "with", "by", "at", "its"]);
/** Every word of a name, lower case, a plural made singular, but the smallest (the, of, in…); formulas left out. */
export function titleWords(text: string): Set<string> {
  return new Set(withoutFigureRefs(text).replace(/\$[^$]*\$/gu, " ").toLowerCase().split(/[^a-z]+/u).filter((w) => w !== "" && !SMALL.has(w)).map(singular));
}
/** Name words two names must share at least for the name rule to tie an item. */
export const MIN_NAME_WORDS = 2;

export function conceptPlaces(graph: Graph, source: string): ConceptPlaces {
  const bySection = new Map<string, string[]>();
  const byChapter = new Map<number, string[]>();
  const words = new Map<string, Set<string>>();
  const byLabel = new Map<string, string>();
  const full = new Map<string, Set<string>>();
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
      full.set(c.id, titleWords(c.title));
      const label = [c.label, c.title].find((t) => t !== undefined && ITEM_LABEL.test(t));
      if (label !== undefined && !byLabel.has(label.trim())) byLabel.set(label.trim(), c.id);
    }
  return { bySection, byChapter, words, byLabel, full };
}

/** A label as the book prints it on an item ("Example 2.1", "Checkpoint 4.3", "Try It #2"). */
const ITEM_LABEL = /^\s*(?:Example|Checkpoint)\s+\d+(?:\.\d+)?\s*$/u;

/** The concept a numbered concept of the book names as this very item ("Example 2.1" is Example 2.1), or undefined. */
export const labelConcept = (it: SourceItem, places: ConceptPlaces): string | undefined => (it.kind === "example" || it.kind === "checkpoint" ? places.byLabel.get(itemLabel(it)) : undefined);

/** Most concepts a section's title may name for the section-name rule ("Divergence and Curl" names two). */
const MAX_TITLE_CONCEPTS = 3;

/**
 * The concepts of the item's chapter that its section's title names: every word of the concept's name is in the
 * title ("Antiderivative" in "4.10 Antiderivatives", "Double integral over a rectangular region" in "5.1 Double
 * Integrals over Rectangular Regions"), at least one of them not common, and of those the ones with the most words.
 * When the title names more than one so ("Divergence and Curl"), those the item's own words name too, else all of
 * them, at most MAX_TITLE_CONCEPTS. When the title speaks of more than they name, only those the item's own words
 * name. Empty when none.
 */
export function sectionNameConcepts(it: SourceItem, places: ConceptPlaces): string[] {
  const title = titleWords(it.sectionTitle ?? "");
  if (title.size === 0) return [];
  const fits = (places.byChapter.get(it.chapter) ?? []).map((id) => ({ id, name: places.full.get(id) ?? new Set<string>() }))
    .filter((c) => c.name.size > 0 && (places.words.get(c.id)?.size ?? 0) > 0 && [...c.name].every((w) => title.has(w)));
  const most = Math.max(0, ...fits.map((c) => c.name.size));
  const top = fits.filter((c) => c.name.size === most);
  if (top.length === 0) return [];
  const own = titleWords([it.title ?? "", it.instruction ?? "", it.statement].join(" "));
  const named = top.filter((c) => [...(places.words.get(c.id) ?? [])].every((w) => own.has(w)));
  // A title that names more than these concepts ("Area and Arc Length in Polar Coordinates" beyond "Polar arc length")
  // speaks of other things too: only an item whose own words name the concept is tied to it.
  const covered = new Set(top.flatMap((c) => [...(places.words.get(c.id) ?? [])]));
  const more = [...linkWords(it.sectionTitle ?? "")].some((w) => !covered.has(w));
  if (more) return named.length > 0 && named.length <= MAX_TITLE_CONCEPTS ? named.map((c) => c.id) : [];
  const pick = top.length === 1 ? top : named.length > 0 ? named : top;
  return pick.length <= MAX_TITLE_CONCEPTS ? pick.map((c) => c.id) : [];
}

/**
 * The sections of the books whose title holds the whole name of a concept of that book and chapter, by concept, as
 * "<source>#<section>": where a unit whose concepts no problem is tied to can still find the book's practice.
 */
export function conceptSections(graph: Graph, books: readonly BookSource[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { source, file } of books) {
    const places = conceptPlaces(graph, source.id);
    const seen = new Set<string>();
    for (const it of file.items) {
      if (it.section === undefined || seen.has(it.section)) continue;
      seen.add(it.section);
      const title = titleWords(it.sectionTitle ?? "");
      for (const id of places.byChapter.get(it.chapter) ?? []) {
        const name = places.full.get(id) ?? new Set<string>();
        if (name.size === 0 || (places.words.get(id)?.size ?? 0) === 0 || ![...name].every((w) => title.has(w))) continue;
        const s = out.get(id) ?? new Set<string>();
        s.add(source.id + "#" + it.section);
        out.set(id, s);
      }
    }
  }
  return out;
}

/** The sections of each book's chapters, by "<source>#<chapter number>": their number and title. */
export function bookSections(books: readonly BookSource[]): Map<string, { key: string; title: string }[]> {
  const out = new Map<string, { key: string; title: string }[]>();
  for (const { source, file } of books)
    for (const it of file.items) {
      if (it.section === undefined) continue;
      const k = source.id + "#" + it.chapter;
      const l = out.get(k) ?? [];
      if (!l.some((s) => s.key === source.id + "#" + it.section)) l.push({ key: source.id + "#" + it.section, title: it.sectionTitle ?? "" });
      out.set(k, l);
    }
  return out;
}

/** A problem posed from a book's item, by "<source>#<section>"; none for a problem with no item or no section. */
export const problemSection = (p: Problem): string | undefined => {
  const m = /^section (\d+\.\d+)$/u.exec(p.item?.where ?? "");
  return m !== null && p.span !== undefined ? p.span.source + "#" + m[1] : undefined;
};

/** The concepts of the problems the course listed (not added), by the section of their items: where a section's own problems point. */
export function listedBySection(listed: ReadonlyMap<SourceItem, string[]>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [it, cs] of listed) {
    if (it.section === undefined) continue;
    const l = out.get(it.section) ?? [];
    for (const c of cs) if (!l.includes(c)) l.push(c);
    out.set(it.section, l);
  }
  return out;
}

/**
 * The concepts an item stage B never listed exercises, by the first rule that is sure, or null:
 * - label: a concept the book's reading named by the item's own label ("Example 2.1") is that item;
 * - group: an exercise under the same instruction, in the same section, as a listed problem takes
 *   that problem's concepts (the nearest such in the book's order);
 * - after-example: a Try It or checkpoint right after a listed example practises it;
 * - one-concept: the item's section holds one concept by the book's spans;
 * - words: the one concept of its section whose name shares the most words with the item's (whole
 *   words, common ones left out), strictly more than any other, and at least MIN_NAME_WORDS, one of
 *   them not a word of the section's title.
 * A section's concepts: in a precalculus book, those whose spans name the section; in a calculus
 * book (its concepts name only a chapter), and where no span names the section, those of the
 * problems the course listed from that section (own). Where no span names the section, first:
 * - section-name: the concepts of its chapter the section's title names (sectionNameConcepts);
 * An item none of these ties is left out: a whole chapter is too wide to choose in.
 */
export function linkItem(
  it: SourceItem, book: BookIndex, listed: ReadonlyMap<SourceItem, string[]>, places: ConceptPlaces, own: ReadonlyMap<string, string[]> = listedBySection(listed),
): { concepts: string[]; rule: LinkRule } | null {
  const at = book.index(it);
  const named = labelConcept(it, places);
  if (named !== undefined) return { concepts: [named], rule: "label" };
  if (it.instruction !== undefined && it.instruction.trim() !== "") {
    const same = [...listed.keys()].filter((o) => o.module === it.module && o.part === it.part && o.instruction === it.instruction)
      .sort((a, b) => Math.abs(book.index(a) - at) - Math.abs(book.index(b) - at) || book.index(a) - book.index(b));
    if (same.length > 0) return { concepts: [...listed.get(same[0]!)!], rule: "group" };
  }
  if (it.kind === "try-it" || it.kind === "checkpoint") {
    const before = book.file.items[at - 1];
    if (before !== undefined && before.kind === "example" && before.module === it.module && listed.has(before)) return { concepts: [...listed.get(before)!], rule: "after-example" };
  }
  // A chapter's review exercises and practice test sit in its last section's module, but cover the whole chapter.
  if (it.section === undefined || it.part === "review-exercises" || it.part === "practice-test") return null;
  const spans = book.file.style === "calculus" ? undefined : places.bySection.get(it.section);
  if (spans === undefined) {
    const titled = sectionNameConcepts(it, places);
    if (titled.length > 0) return { concepts: titled, rule: "section-name" };
  }
  const pool = spans ?? own.get(it.section) ?? [];
  if (pool.length === 0) return null;
  // One concept the book's spans give the section is its subject; one concept its listed problems happen to share is not.
  if (pool.length === 1 && spans !== undefined) return { concepts: [pool[0]!], rule: "one-concept" };
  const mine = linkWords([it.title ?? "", it.instruction ?? "", it.statement].join(" "));
  // The section's own title words are in most of its items: they choose nothing alone.
  const section = linkWords(it.sectionTitle ?? "");
  const scored = pool.map((id) => {
    const shared = [...(places.words.get(id) ?? new Set<string>())].filter((w) => mine.has(w));
    return { id, n: shared.length, own: shared.filter((w) => !section.has(w)).length };
  }).sort((a, b) => b.n - a.n);
  const top = scored[0]!;
  if (top.n >= MIN_NAME_WORDS && top.own >= 1 && (scored[1] === undefined || top.n > scored[1].n)) return { concepts: [top.id], rule: "words" };
  return null;
}

/** A concept that would take more added problems than this, from more than HOLD_SECTIONS sections, is held back: the ties are likely loose. */
export const HOLD_ADDED = 30;
export const HOLD_SECTIONS = 2;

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
  /** Concepts held back from added problems (more than HOLD_ADDED from more than HOLD_SECTIONS sections), with the problems not added. */
  heldBack: { concept: string; problems: number; sections: string[] }[];
  /** Added problems an earlier run made, taken out and tied again by these rules. */
  readded: number;
  unresolved: { id: string; label: string; code: UnresolvedCode; why: string }[];
  /** Problems with the book's worked solution, with its answer, and with an answer a page can check. */
  worked: number;
  answered: number;
  checkable: number;
  /** One expression each that the math service would not read: left to a person. */
  unread: number;
  /** Problems needing the book's figure (not held here); and those whose statement, hints or solution show the book's figures. */
  figures: number;
  pictured: number;
  /** The media files the problems show, and of those the ones not in the book's media folder. */
  pictures: number;
  picturesMissing: number;
  /** Exercises whose group's instruction no longer reaches them, those that continue the one before, and tables drawn as tables. */
  groupsEnded: number;
  continues: number;
  tables: number;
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
  /** Each posed problem's place in its book: its item's index in the items file. */
  order: Map<string, number>;
  changed: boolean;
}

const emptyKinds = (): Record<ItemKind, number> => ({ example: 0, "try-it": 0, checkpoint: 0, exercise: 0 });

/** The words of a stub's solution that said the book printed none: no solution. */
const NO_ANSWER = /^\s*answer not in the book\.?\s*$/iu;

/** The problem an item makes, from a problem whose place and ties it keeps (or from nothing: an added item). before: the item it continues. */
function posedFrom(base: Problem, it: SourceItem, id: string, added: boolean, has: (file: string) => boolean, before?: SourceItem): Problem {
  const work = itemWork(it);
  const figure = lacksFigure(it, has);
  // The item it continues is said in words, closed: its pictures are on its own page.
  const context = before !== undefined
    ? { label: itemLabel(before), text: [itemInstruction(before), itemStatement(before).slice(itemLabel(before).length + 2)].filter((t): t is string => t !== null && t !== "").map((t) => withoutFigureRefs(t).replace(/[ \t]*\n[ \t]*/gu, " ").replace(/\s{2,}/gu, " ").trim()).join(" ") }
    : undefined;
  const item: BookItem = { ref: itemRef(it), kind: it.kind, label: itemLabel(it), where: itemWhere(it), ...(added ? { added: true } : {}), ...(figure ? { figure: true } : {}), ...(context !== undefined ? { context } : {}) };
  const { item: _old, ...rest } = base;
  const solution = rest.solution.filter((b) => !(b.kind === "text" && NO_ANSWER.test(b.text)));
  return {
    ...rest, id, statement: itemBlocks(it),
    ...(work !== null ? { answer: work.answer, hints: work.hints, solution: work.solution } : { solution }),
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
 * Problems an earlier run added (item.added) are taken out first and tied again by today's rules,
 * so the pass gives the same graph from the course before any run and from one already passed.
 */
export function bookProblems(graph: Graph, books: readonly BookSource[], o: { add?: boolean; media?: (source: string, file: string) => boolean } = {}): BookProblemsResult {
  const reports: BookReport[] = [];
  const splits = new Map<string, string[]>();
  const posed: BookProblemsResult["posed"] = [];
  const replaced = new Map<string, Problem[]>();
  const appended: Problem[] = [];
  const order = new Map<string, number>();
  const ours = new Set(books.filter((b) => sourceMayShare(b.source)).map((b) => b.source.id));
  const readd = new Set(graph.problems.filter((p) => p.item?.added === true && ours.has(p.span?.source ?? "")).map((p) => p.id));
  const ids = new Set(graph.problems.filter((p) => !readd.has(p.id)).map((p) => p.id));
  const freshId = (source: string, it: SourceItem): string => {
    const base = source + "/problem-" + shortHash(source + "|" + itemRef(it));
    let id = base;
    for (let k = 2; ids.has(id); k++) id = base + "-" + k;
    ids.add(id);
    return id;
  };
  for (const { source, file: raw } of books) {
    if (!sourceMayShare(source)) continue;
    const media = o.media;
    const has = (file: string): boolean => media?.(source.id, file) ?? false;
    const items = endGroups(raw.items);
    const file: SourceItemsFile = { ...raw, items };
    const book = new BookIndex(file);
    const continues = continuesOf(items);
    const r: BookReport = {
      source: source.id, problems: 0, quoted: 0, stubs: 0, resolved: 0, stubsResolved: 0, ranges: 0, split: 0, added: emptyKinds(),
      linkedBy: { label: 0, group: 0, "after-example": 0, "one-concept": 0, words: 0, "section-name": 0 }, notAdded: 0, heldBack: [], readded: 0, unresolved: [], worked: 0, answered: 0, checkable: 0, unread: 0, figures: 0, pictured: 0, pictures: 0, picturesMissing: 0,
      groupsEnded: items.filter((it, i) => raw.items[i]!.instruction !== undefined && it.instruction === undefined).length, continues: 0, tables: 0, mathFaults: [],
    };
    const places = conceptPlaces(graph, source.id);
    // A listed item a numbered concept names ("Example 2.1") is tied to that concept too: it is the very item.
    const pose = (base: Problem, it: SourceItem, id: string, added: boolean): Problem => {
      const named = added ? undefined : labelConcept(it, places);
      const p = posedFrom(base, it, id, added, has, continues.get(it));
      return named !== undefined && !p.concepts.includes(named) ? { ...p, concepts: [...p.concepts, named] } : p;
    };
    const mine = graph.problems.filter((p) => p.span?.source === source.id && !readd.has(p.id));
    r.readded = graph.problems.filter((p) => p.span?.source === source.id && readd.has(p.id)).length;
    r.problems = mine.length;
    /** Item to the problem that holds it, and the concepts of every listed item. */
    const taken = new Map<SourceItem, string>();
    const listed = new Map<SourceItem, string[]>();
    // Problems posed by an earlier run are found by their item first: they hold it whatever comes after.
    // What a listed item ties others to: its problem's concepts, without the numbered concept that is the item itself.
    const ties = (it: SourceItem, concepts: readonly string[]): string[] => concepts.filter((c) => c !== labelConcept(it, places));
    for (const p of mine) {
      const it = p.item !== undefined ? book.byRef.get(p.item.ref) : undefined;
      if (it === undefined || taken.has(it)) continue;
      taken.set(it, p.id);
      listed.set(it, ties(it, p.concepts));
    }
    const lastIn = new Map<number, number>();
    for (const p of mine) {
      const chapter = chapterNumber(p) ?? -1;
      const quoted = p.redistributable === true;
      if (p.item !== undefined) {
        const it = book.byRef.get(p.item.ref);
        if (it !== undefined && taken.get(it) === p.id) {
          replaced.set(p.id, [pose(p, it, p.id, false)]);
          lastIn.set(chapter, book.index(it));
          r.resolved++;
          if (quoted) r.quoted++;
          else r.stubs++;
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
      const made = free.map((it, i) => pose(p, it, i === 0 ? p.id : freshId(source.id, it), false));
      free.forEach((it, i) => (taken.set(it, made[i]!.id), listed.set(it, ties(it, p.concepts))));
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
      const own = listedBySection(listed);
      const names = spanNames(graph, source.id);
      const links: { it: SourceItem; concepts: string[]; rule: LinkRule }[] = [];
      for (const it of items) {
        if (taken.has(it)) continue;
        const link = linkItem(it, book, listed, places, own);
        if (link === null) r.notAdded++;
        else links.push({ it, ...link });
      }
      // A concept that would take many added problems from many sections is held back: its ties are likely loose.
      const sectionOf = (it: SourceItem): string => it.section ?? "chapter " + it.chapter + " " + it.part;
      const per = new Map<string, { n: number; sections: Set<string> }>();
      for (const l of links) for (const c of l.concepts) {
        const e = per.get(c) ?? { n: 0, sections: new Set<string>() };
        e.n++;
        e.sections.add(sectionOf(l.it));
        per.set(c, e);
      }
      const held = new Set([...per].filter(([, e]) => e.n > HOLD_ADDED && e.sections.size > HOLD_SECTIONS).map(([c]) => c));
      for (const c of held) r.heldBack.push({ concept: c, problems: per.get(c)!.n, sections: [...per.get(c)!.sections].sort() });
      for (const l of links) {
        const concepts = l.concepts.filter((c) => !held.has(c));
        if (concepts.length === 0) {
          r.notAdded++;
          continue;
        }
        const it = l.it;
        const span: Span = {
          source: source.id, chapter: names.chapters.get(it.chapter) ?? "Chapter " + it.chapter + ". " + it.chapterTitle,
          ...(file.style === "precalculus" && it.section !== undefined ? { section: names.sections.get(it.section) ?? it.section + " " + (it.sectionTitle ?? "") } : {}),
        };
        const base: Problem = { id: "", statement: [], concepts, difficulty: 2, answer: { kind: "free", value: "", check: { method: "person" } }, hints: [], solution: [], span };
        const p = pose(base, it, freshId(source.id, it), true);
        taken.set(it, p.id);
        appended.push(p);
        r.added[it.kind]++;
        r.linkedBy[l.rule]++;
      }
    }
    // The counts of what the book's problems are now.
    const now = [...mine.flatMap((p) => replaced.get(p.id) ?? []), ...appended.filter((p) => p.span?.source === source.id)];
    for (const p of now) {
      const it = book.byRef.get(p.item!.ref)!;
      order.set(p.id, book.index(it));
      if (it.answer !== undefined && it.answer.trim() !== "") (it.kind === "example" ? r.worked++ : r.answered++);
      if (p.answer.kind === "number" || p.answer.kind === "expr") r.checkable++;
      if (itemWork(it)?.unread === true) r.unread++;
      if (p.item?.figure === true) r.figures++;
      const files = [...new Set([...p.statement, ...p.hints.flat(), ...p.solution].flatMap((b) => (b.kind === "figure" ? [b.file] : [])))];
      if (files.length > 0) r.pictured++;
      r.pictures += files.length;
      r.picturesMissing += files.filter((f) => !has(f)).length;
      if (p.item?.context !== undefined) r.continues++;
      if (p.statement.some((b) => b.kind === "table")) r.tables++;
      for (const t of [...p.statement, ...p.hints.flat(), ...p.solution]) if (t.kind === "text") for (const f of mathFaults(t.text)) r.mathFaults.push({ id: p.id, ...f });
    }
    reports.push(r);
  }
  const problems = [...graph.problems.filter((p) => !readd.has(p.id)).flatMap((p) => replaced.get(p.id) ?? [p]), ...appended];
  // Added items are appended in the book's order, the books in the order given: the same from any earlier run.
  const changed = JSON.stringify(problems) !== JSON.stringify(graph.problems);
  return { graph: changed ? { ...graph, problems } : graph, reports, splits, posed, order, changed };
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
    lines.push("  Added, never listed before: " + addedOf(r) + " (" + r.added.example + " examples, " + r.added["try-it"] + " Try Its, " + r.added.checkpoint + " checkpoints, " + r.added.exercise + " exercises); tied by the concept its label names "
      + r.linkedBy.label + ", by instruction group " + r.linkedBy.group + ", by the example before " + r.linkedBy["after-example"] + ", by a one-concept section " + r.linkedBy["one-concept"] + ", by name " + r.linkedBy.words
      + ", by the section's title " + r.linkedBy["section-name"] + "; left out with no sure concept: " + r.notAdded + "."
      + (r.readded > 0 ? " " + r.readded + " added by an earlier run were tied again." : ""));
    for (const h of r.heldBack) lines.push("  Held back: " + h.concept + " would take " + h.problems + " added problems from " + h.sections.length + " sections (" + h.sections.join(", ") + "); none added to it.");
    lines.push("  Unresolved: " + r.unresolved.length + " (" + unresolved([r]) + ").");
    lines.push("  With the book's worked solution: " + r.worked + "; with its answer: " + r.answered + "; checkable here: " + r.checkable + " (" + r.unread + " expressions the math service would not read, left to a person). Showing the book's figures: " + r.pictured + " (" + r.pictures + " pictures, " + r.picturesMissing + " not in the media folder). Needing the book's figure: " + r.figures + ". Formulas kvot cannot read: " + r.mathFaults.length + ".");
    lines.push("  Groups ended where an exercise brings its own setup: " + r.groupsEnded + " exercises without the group's words; continuing the one before: " + r.continues + "; with a table: " + r.tables + ".");
  }
  lines.push("All books: " + sum((r) => r.stubsResolved) + " of " + sum((r) => r.stubs) + " stubs posed; " + sum((r) => r.ranges) + " ranges split into " + sum((r) => r.split) + "; " + sum(addedOf) + " added; "
    + sum((r) => r.notAdded) + " left out; " + sum((r) => r.heldBack.length) + " concepts held back; "
    + sum((r) => r.unresolved.length) + " unresolved (" + unresolved(reports) + "); " + sum((r) => r.worked) + " worked solutions, " + sum((r) => r.answered) + " answers, " + sum((r) => r.checkable) + " checkable; "
    + sum((r) => r.pictured) + " show the book's figures (" + sum((r) => r.picturesMissing) + " of " + sum((r) => r.pictures) + " pictures not here); " + sum((r) => r.figures) + " need the book's figure; " + sum((r) => r.mathFaults.length) + " formulas do not read.");
  return lines;
}
