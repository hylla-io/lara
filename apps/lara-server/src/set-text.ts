/**
 * The text of a problem set's problem, read at view time from the learner's own copy on this Mac.
 *
 * A source whose text may not be copied keeps no statement in the course graph: lara-bok writes
 * only the problem's name and a pointer (karta's LocalText: the set, the problem's key, the file
 * and its line). This server runs on his own Mac, so it reads the statement from the set's file
 * through lara-bok's own parser, cached per file by its stamp, and gives it to the page and, for
 * the one problem he asks about, to the tutor. It is never written anywhere: not into the course
 * folder, the search index or a log.
 */
import { type Graph, type LocalText, type Problem, type Source, sourceMayShare } from "karta";
import { itemKey, likelyDamaged, loadMarkdown, parseProblemSet, SET_KINDS, type SetItem, type SetKind, stripGutenberg } from "lara-bok";
import { isRecord } from "lara-delat";

/** One problem set of course.json, as this server needs it. */
export interface SetEntry {
  id: string;
  /** The source's title. */
  title: string;
  collection: string;
  kind: SetKind;
  /** As course.json names it, relative to the course folder ("../sets/imo.md"). */
  file: string;
  format: string;
  link: string | null;
  /** The source allows its text to be copied: the graph holds its statements. */
  mayShare: boolean;
}

const isString = (v: unknown): v is string => typeof v === "string";

/**
 * A set's name as the learner sees it: the collection's name, never a year range, a credit or a note baked into the
 * source's title. "International Mathematical Olympiad problems, 1976-2026 (1997-2026 from ...)" is shown as
 * "International Mathematical Olympiad"; "Symbolic Logic (Book VIII, Sec. 9: soriteses)" as "Symbolic Logic"; a title
 * with none ("A Tangled Tale") as it is. The title itself is kept as written, for its credit and licence. Pure.
 */
export function shownSetName(title: string): string {
  const cut = title
    // Notes in brackets: a credit, the part of a book, "(English)".
    .replace(/\s*\([^()]*\)/gu, " ")
    // From the first year on: "problems, 1976-2026", "Problem of the Week 2025-26, Problems A-E".
    .replace(/[\s,]*\b(?:1[5-9]|20)\d{2}(?:\s*[-\u2013]\s*\d{2,4})?\b.*$/u, "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[\s,;:]+$/u, "");
  if (cut === "") return title.trim();
  // With a year or note cut off, "problems" at the end is the rest of that phrase ("... Olympiad problems, 1976-2026").
  return cut === title.trim() ? cut : cut.replace(/\s+problems$/iu, "");
}

/** The problem sets course.json lists, by source id; one that does not read is left out. */
export function readSetEntries(course: unknown): Map<string, SetEntry> {
  const out = new Map<string, SetEntry>();
  if (!isRecord(course) || !Array.isArray(course.problemSets)) return out;
  for (const s of course.problemSets) {
    if (!isRecord(s) || !isString(s.file) || !isString(s.collection) || !(SET_KINDS as readonly unknown[]).includes(s.kind) || !isRecord(s.source)) continue;
    const src = s.source;
    if (!isString(src.id) || !isString(src.title) || !isString(src.licence) || typeof src.redistributable !== "boolean") continue;
    out.set(src.id, {
      id: src.id, title: src.title, collection: s.collection, kind: s.kind as SetKind, file: s.file, format: isString(s.format) ? s.format : "markdown",
      link: isString(s.link) ? s.link : null, mayShare: sourceMayShare(src as unknown as Source),
    });
  }
  return out;
}

/** The set files this reader can read: plain text formats only; a PDF or HTML set is shown by name. */
const READABLE = new Set(["markdown", "text"]);
const SAFE_FILE = /^(?:\.\.\/)*[A-Za-z0-9][A-Za-z0-9._\/-]{0,255}\.(?:md|markdown|txt)$/u;

/** Reads files relative to the course folder, as course.ts's CourseFiles does. */
export interface SetFiles {
  read(name: string): Promise<string | null>;
  stamp(name: string): Promise<string | null>;
}

/** Each set's problems by key, or null when its file is not on this Mac (or not one this reader reads). */
export type SetTexts = ReadonlyMap<string, ReadonlyMap<string, SetItem> | null>;

/**
 * A reader of the sets' files: each file parsed once and kept until its stamp changes. One call
 * looks at every set's stamp (a stat each), so a file he adds, moves or edits shows at once.
 */
export function setTextReader(files: SetFiles): (sets: ReadonlyMap<string, SetEntry>) => Promise<SetTexts> {
  const cache = new Map<string, { stamp: string; items: Map<string, SetItem> }>();
  return async (sets) => {
    const out = new Map<string, ReadonlyMap<string, SetItem> | null>();
    await Promise.all([...sets.values()].map(async (s) => {
      if (!READABLE.has(s.format) || !SAFE_FILE.test(s.file)) return void out.set(s.id, null);
      const stamp = await files.stamp(s.file);
      if (stamp === null) return void out.set(s.id, null);
      const had = cache.get(s.file);
      if (had !== undefined && had.stamp === stamp) return void out.set(s.id, had.items);
      const text = await files.read(s.file);
      if (text === null) return void out.set(s.id, null);
      const items = new Map<string, SetItem>();
      for (const it of parseProblemSet(s.format === "text" ? stripGutenberg(text) : loadMarkdown(text))) if (!items.has(itemKey(it))) items.set(itemKey(it), it);
      cache.set(s.file, { stamp, items });
      out.set(s.id, items);
    }));
    return out;
  };
}

/** Where a set problem's statement comes from: the graph (a shareable source), his own copy, or nowhere on this Mac. */
export type SetCopy = "shared" | "own" | "missing" | "changed";

export interface SetText {
  entry: SetEntry;
  item: SetItem | null;
  copy: SetCopy;
  /** The file as a person finds it under the data folder: "sets/imo.md". */
  file: string;
}

/** A problem's set and its item from his copy; null for a problem that is not a set's. */
export function setTextOf(problem: Problem, sets: ReadonlyMap<string, SetEntry>, texts: SetTexts): SetText | null {
  const local: LocalText | undefined = problem.local;
  const entry = sets.get(local?.set ?? problem.span?.source ?? "");
  if (entry === undefined || local === undefined) return null;
  const items = texts.get(entry.id) ?? null;
  const item = items?.get(local.key) ?? null;
  const copy: SetCopy = entry.mayShare ? "shared" : items === null ? "missing" : item === null ? "changed" : "own";
  return { entry, item, copy, file: shownFile(entry.file) };
}

/** A course-folder path as found under the data folder: the "../" that leaves the course folder taken off. */
export function shownFile(file: string): string {
  return file.replace(/^(?:\.\.\/)+/u, "");
}

/** A puzzle's printed title in sentence case: "A POST-OFFICE PERPLEXITY" is "A post-office perplexity". */
export function sentenceCase(title: string): string {
  const t = title.trim();
  if (t !== t.toUpperCase()) return t;
  const low = t.toLowerCase();
  return low.charAt(0).toUpperCase() + low.slice(1);
}

/** A statement as paragraphs: one text block a paragraph, as the source prints them. */
export function statementBlocks(statement: string): { kind: "text"; text: string }[] {
  return statement.split(/\n\s*\n/u).map((p) => p.replace(/\s*\n\s*/gu, " ").trim()).filter((p) => p !== "").map((text) => ({ kind: "text" as const, text }));
}

/**
 * The caution the tutor and the explainer maker read after a statement his copy likely damaged
 * (lara-bok's likelyDamaged): so neither teaches from numbers that lost their exponents or fractions.
 */
export function damagedCaution(link: string | null): string {
  return (
    "Caution: this copy of the statement may have lost exponents, subscripts or fractions in extraction (\"12 , 22 , 32\" may stand for 1^2, 2^2, 3^2). " +
    "Do not teach from its numbers as if they were exact: say that the copy may be damaged, and ask him to check the original" +
    (link !== null ? " (" + link + ")" : "") +
    " before working with them."
  );
}

/**
 * withLocalStatements kept while nothing under it changed: the same graph object back while the
 * course graph and every set's parsed file are the same, so the tutor (which starts afresh on a
 * new graph object) and the explainers read one graph. Both put a set problem's statement into
 * their prompt from his own copy, never only its name.
 */
export function localStatementsGraph(): (b: { graph: Graph | null; sets: ReadonlyMap<string, SetEntry>; setTexts: SetTexts }) => Graph | null {
  let last: { graph: Graph; texts: (ReadonlyMap<string, SetItem> | null)[]; ids: string[]; out: Graph } | null = null;
  return (b) => {
    if (b.graph === null) return null;
    const ids = [...b.setTexts.keys()];
    const texts = ids.map((id) => b.setTexts.get(id) ?? null);
    if (last !== null && last.graph === b.graph && last.ids.join("\n") === ids.join("\n") && last.texts.every((t, i) => t === texts[i])) return last.out;
    const out = withLocalStatements(b.graph, b.sets, b.setTexts);
    last = { graph: b.graph, texts, ids, out };
    return out;
  };
}

/**
 * The graph in memory with each set problem's statement read from his own copy, for the tutor
 * on this Mac: the tutor puts only the problem he asks about into its prompt (lara-larare's
 * context), and the statement only (the parser keeps no answer), with damagedCaution after a
 * statement his copy likely damaged. Never written: the course folder's graph is left as it is.
 */
export function withLocalStatements(graph: Graph, sets: ReadonlyMap<string, SetEntry>, texts: SetTexts): Graph {
  let changed = false;
  const problems = graph.problems.map((p) => {
    const t = setTextOf(p, sets, texts);
    if (t === null || t.item === null || t.copy === "shared") return p;
    changed = true;
    const blocks = statementBlocks(t.item.statement);
    return { ...p, statement: likelyDamaged(t.item.statement) ? [...blocks, { kind: "text" as const, text: damagedCaution(t.entry.link) }] : blocks };
  });
  return changed ? { ...graph, problems } : graph;
}
