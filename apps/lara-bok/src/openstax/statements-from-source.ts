/**
 * Problems posed in the book's own words, with no model: a problem whose statement only names
 * its exercise (karta's thinStatement) gets the statement the book prints under that number,
 * taken from the items file the converter wrote from the book's structured source. Allowed only
 * when the book may be shared (course.json marks it redistributable under a licence that allows
 * it, as karta's sourceMayShare reads it); the text then carries the licence's attribution as a
 * second block, and the problem is marked redistributable. Ids, concept ties, answers, hints and
 * solutions stay as they are.
 *
 * A problem is found by its label as stage B wrote it ("Exercise 54:", "Exercise Example 7:",
 * "Exercise Try It #2:", "Exercise Checkpoint 7.4:", a bare "7.8", a range "10–13"), its chapter
 * number and, where the book numbers again in each section, its section.
 */
import { type Graph, type Problem, type Source, sourceMayShare, statementBody, thinStatement } from "karta";
import { type SourceItem, withoutFigureRefs } from "./cnxml.ts";
import type { SourceItemsFile } from "./source-items.ts";
import type { Held } from "../course/pieces.ts";

const LABELLED = /^\s*Exercise\s+([^:\n]{1,40}):\s*/u;
/** Ranges stage B wrote for a group of exercises, at most this long. */
export const MAX_RANGE = 12;
/**
 * Content words (by their first five letters) the old statement must share with the book's for
 * the book's text to replace it. Below, the number may name another exercise than the one stage
 * B meant (its concept ties were chosen for that one), so the problem is held for a person.
 */
export const MIN_AGREEMENT = 1;

export type Resolution =
  | { ok: true; items: SourceItem[]; how: string }
  | { ok: false; why: string };

const STOP = new Set(["the", "and", "for", "of", "to", "in", "a", "an", "is", "on", "at", "by", "or", "be", "as", "with", "its", "it", "this", "that", "from", "each", "given", "book", "exercise", "following", "use", "find"]);
/**
 * Content words cut to their first five letters ("graphing" and "graph" agree), and the numbers
 * the text holds, mathematics included: for telling two candidates apart and for the agreement count.
 */
export function contentWords(raw: string): Set<string> {
  // A figure's line is a picture, not words of the text.
  const text = withoutFigureRefs(raw);
  const words = text.replace(/\$[^$]*\$/gu, " ").toLowerCase().split(/[^a-z]+/u).filter((w) => w.length >= 3 && !STOP.has(w));
  const numbers = text.replace(/\\[A-Za-z]+/gu, " ").match(/\d+(?:\.\d+)?/gu) ?? [];
  return new Set([...words.map((w) => "w" + w), ...words.map((w) => "s" + w.slice(0, 5)), ...numbers.map((n) => "#" + n)]);
}
const shared = (a: Set<string>, b: Set<string>, kind: string): number => [...a].filter((w) => w.startsWith(kind) && b.has(w)).length;
/** Words shared, by their first five letters: the agreement count. */
const overlap = (a: Set<string>, b: Set<string>): number => shared(a, b, "s");
/** Whole words first, then words by their first letters, then numbers, each only breaking the tie of the one before. */
const score = (a: Set<string>, b: Set<string>): number => 10000 * shared(a, b, "w") + 100 * shared(a, b, "s") + shared(a, b, "#");
const itemText = (it: SourceItem): string => [it.instruction ?? "", it.title ?? "", it.statement].join(" ");

const chapterOf = (p: Problem): number | undefined => {
  const m = /Chapter\s+(\d+)/iu.exec(p.span?.chapter ?? "");
  return m ? Number(m[1]) : undefined;
};
const sectionOf = (p: Problem): string | undefined => /^\s*(\d+\.\d+)\b/u.exec(p.span?.section ?? "")?.[1];

/** The book's items a problem names, or why none. */
export function resolveProblem(p: Problem, file: SourceItemsFile): Resolution {
  const text = p.statement.map((b) => (b.kind === "text" ? b.text : "")).join(" ").trim();
  const label = LABELLED.exec(text)?.[1]?.trim();
  if (label === undefined) return { ok: false, why: "the statement carries no exercise label" };
  const chapter = chapterOf(p);
  if (chapter === undefined) return { ok: false, why: "the problem's chapter has no number" };
  const sectionText = p.span?.section ?? "";
  const section = sectionOf(p);
  const inChapter = file.items.filter((i) => i.chapter === chapter);
  const old = contentWords(statementBody(text));
  const best = (cands: SourceItem[], how: string): Resolution => {
    if (cands.length === 0) return { ok: false, why: "the book prints no " + how + " in chapter " + chapter + (section ? " section " + section : "") };
    if (cands.length === 1) return { ok: true, items: cands, how };
    const scored = cands.map((c) => ({ c, s: score(old, contentWords(itemText(c))) })).sort((a, b) => b.s - a.s);
    if (scored[0]!.s > 0 && scored[0]!.s > scored[1]!.s) return { ok: true, items: [scored[0]!.c], how: how + ", the one whose words agree" };
    return { ok: false, why: cands.length + " items could be " + how + "; none is told apart by its words" };
  };
  const part = /review/iu.test(sectionText) ? "review-exercises" : /practice/iu.test(sectionText) ? "practice-test" : undefined;
  const exercise = (n: string): SourceItem[] => {
    const all = inChapter.filter((i) => i.kind === "exercise" && i.number === n);
    if (file.style === "calculus") return all;
    if (part !== undefined) return all.filter((i) => i.part === part);
    if (section !== undefined) return all.filter((i) => i.part === "section-exercises" && i.section === section);
    return all;
  };
  let m: RegExpExecArray | null;
  if ((m = /^Example\s+(\d+(?:\.\d+)?)$/u.exec(label))) {
    const c = inChapter.filter((i) => i.kind === "example" && i.number === m![1]);
    return best(file.style === "precalculus" && section !== undefined ? c.filter((i) => i.section === section) : c, "Example " + m[1]);
  }
  if ((m = /^Try It\s*#?\s*(\d+)$/iu.exec(label))) {
    const c = inChapter.filter((i) => i.kind === "try-it" && i.number === m![1]);
    return best(section !== undefined ? c.filter((i) => i.section === section) : c, "Try It #" + m[1]);
  }
  if ((m = /^Checkpoint\s+(\d+\.\d+)$/u.exec(label))) return best(inChapter.filter((i) => i.kind === "checkpoint" && i.number === m![1]), "Checkpoint " + m[1]);
  if ((m = /^(\d+)\.(\d+)$/u.exec(label)) && file.style === "calculus") {
    // A bare chapter.n: a checkpoint or an example of that number; the words choose when both exist.
    const c = inChapter.filter((i) => (i.kind === "checkpoint" || i.kind === "example") && i.number === label);
    return best(c, "Checkpoint or Example " + label);
  }
  if ((m = /^(\d+)\.(\d+)\.(\d+)$/u.exec(label))) {
    const sec = m[1] + "." + m[2];
    return best(inChapter.filter((i) => i.kind === "exercise" && i.number === m![3] && (file.style === "calculus" || i.section === sec)), "exercise " + m[3] + " of " + sec);
  }
  if ((m = /^(\d+)$/u.exec(label))) return best(exercise(m[1]!), "exercise " + m[1]);
  if ((m = /^(\d+)\s*[\u2013\u2014-]\s*(\d+)$/u.exec(label))) {
    const from = Number(m[1]);
    const to = Number(m[2]);
    if (to < from || to - from + 1 > MAX_RANGE) return { ok: false, why: "the range " + label + " is longer than " + MAX_RANGE + " or reversed" };
    const out: SourceItem[] = [];
    for (let n = from; n <= to; n++) {
      const r = best(exercise(String(n)), "exercise " + n);
      if (!r.ok) return r;
      out.push(...r.items);
    }
    return { ok: true, items: out, how: "exercises " + label };
  }
  return { ok: false, why: "the label " + JSON.stringify(label) + " is not one this book prints" };
}

/** One item's statement as a problem states it: the group's instruction, the title, the statement. */
export function itemStatement(it: SourceItem): string {
  const head = it.kind === "example" && it.title !== undefined ? it.title + ". " : "";
  return (it.instruction !== undefined ? it.instruction + " " : "") + head + it.statement;
}

/** The statement of a problem from its items: one item as it is; a range as its shared instruction, then each by number. */
export function problemStatement(label: string, items: readonly SourceItem[]): string {
  if (items.length === 1) return "Exercise " + label + ": " + itemStatement(items[0]!);
  const shared = items.every((i) => i.instruction === items[0]!.instruction) ? items[0]!.instruction : undefined;
  const lines = items.map((i) => i.label + ". " + (shared !== undefined ? i.statement : itemStatement(i)));
  return "Exercise " + label + ": " + (shared !== undefined ? shared + "\n" : "") + lines.join("\n");
}

/** The attribution shown with a statement taken from the book. */
export function attributionLine(file: SourceItemsFile, items: readonly SourceItem[]): string {
  const it = items[0]!;
  const where = it.section !== undefined ? "section " + it.section : "chapter " + it.chapter;
  const what = items.length === 1 ? it.label.replace(/^(\d+)$/u, "exercise $1") : "exercises " + items[0]!.number + "\u2013" + items[items.length - 1]!.number;
  return "From " + file.source.title + ", " + where + ", " + what + ": " + file.source.attribution;
}

export interface SourcedStatement {
  id: string;
  label: string;
  how: string;
  /** Content words the old statement shares with the book's: 0 means a person should look. */
  agreement: number;
  /** The book's statement leans on a figure only described in words. */
  figure: boolean;
}

export interface FromSourceResult {
  graph: Graph;
  /** Problems that only named their exercise and were found in the book. */
  sourced: SourcedStatement[];
  /** Problems that only named their exercise and were not found, with why. */
  unresolved: { id: string; label: string; why: string }[];
  /** Thin problems seen. */
  thin: number;
}

const heldKey = (chapter: string | undefined, title: string | undefined, section: string | undefined): string => [chapter ?? "", title ?? "", section ?? ""].join("|");

/**
 * statementsFromSource for one book of a course run, with its held list: the held entries of the
 * problems now posed go, the problems still thin keep theirs with why the book's text did not
 * pose them (a new entry when they had none). Returns the graph, the held list and the counts.
 */
export function applySourceStatements(graph: Graph, source: Source, file: SourceItemsFile, held: readonly Held[]): { graph: Graph; held: Held[]; result: FromSourceResult } {
  const result = statementsFromSource(graph, source, file);
  const byId = new Map(graph.problems.map((p) => [p.id, p]));
  const keyOf = (id: string, label: string): string => {
    const p = byId.get(id);
    return heldKey(p?.span?.chapter, "Exercise " + label, p?.span?.section);
  };
  const posed = new Set(result.sourced.map((s) => keyOf(s.id, s.label)));
  const why = new Map(result.unresolved.map((u) => [keyOf(u.id, u.label), u]));
  const seen = new Set<string>();
  const out: Held[] = [];
  for (const h of held) {
    if (h.reason !== "thin-statement" || h.book !== source.id) {
      out.push(h);
      continue;
    }
    const k = heldKey(h.chapter, h.title, h.sections?.[0]);
    if (posed.has(k)) continue;
    const u = why.get(k);
    if (u !== undefined) seen.add(k);
    out.push(u === undefined ? h : { ...h, faults: [...h.faults, "from the book's source: " + u.why] });
  }
  for (const [k, u] of why) {
    if (seen.has(k)) continue;
    const p = byId.get(u.id);
    out.push({
      stage: "B", what: source.id + ": " + (p?.span?.chapter ?? "") + ': problem "' + u.label + '": its statement only names its exercise', faults: ["from the book's source: " + u.why],
      grain: "item", reason: "thin-statement", book: source.id, ...(p?.span?.chapter !== undefined ? { chapter: p.span.chapter } : {}), item: "problem", title: "Exercise " + u.label,
      ...(p?.span?.section !== undefined ? { sections: [p.span.section] } : {}),
    });
  }
  return { graph: result.graph, held: out, result };
}

/**
 * Poses again, from the book's items, every problem of one book whose statement only names its
 * exercise. Refuses a book that may not be shared: its words may then only be paraphrased.
 */
export function statementsFromSource(graph: Graph, source: Source, file: SourceItemsFile): FromSourceResult {
  if (!sourceMayShare(source))
    throw new Error("lara-bok: " + source.id + " may not be shared (course.json: licence " + source.licence + ", redistributable " + source.redistributable + "), so its problems cannot be posed in the book's own words; mark it redistributable under its licence (" + file.source.licence + ") first");
  const sourced: SourcedStatement[] = [];
  const unresolved: FromSourceResult["unresolved"] = [];
  let thin = 0;
  const problems = graph.problems.map((p) => {
    if (p.span?.source !== source.id) return p;
    const text = p.statement.map((b) => (b.kind === "text" ? b.text : "")).join(" ").trim();
    if (!thinStatement(text)) return p;
    thin++;
    const label = LABELLED.exec(text)?.[1]?.trim() ?? "";
    const r = resolveProblem(p, file);
    if (!r.ok) {
      unresolved.push({ id: p.id, label, why: r.why });
      return p;
    }
    const statement = problemStatement(label, r.items);
    const agreement = overlap(contentWords(statementBody(text)), contentWords(r.items.map(itemText).join(" ")));
    if (agreement < MIN_AGREEMENT) {
      unresolved.push({ id: p.id, label, why: "the book's " + r.items.map((i) => i.label).join(", ") + " reads \u201c" + statement.replace(LABELLED, "").slice(0, 120)
        + "\u201d, and shares no word with the old statement, so the number may name another exercise; a person should look" });
      return p;
    }
    sourced.push({ id: p.id, label, how: r.how, agreement, figure: /\[(?:image|Figure)/u.test(statement) });
    return { ...p, statement: [{ kind: "text" as const, text: statement }, { kind: "text" as const, text: attributionLine(file, r.items) }], redistributable: true };
  });
  return { graph: { ...graph, problems }, sourced, unresolved, thin };
}
