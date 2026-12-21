/**
 * The credit each of a course's books carries to the page: the licence's full name and address,
 * the book's own address, its publisher, and what was changed in making the course from it. They
 * come from what the person recorded, never from a guess: an OpenStax book's licence record
 * (<slug>.source.json beside its items file, written by lara-bok openstax convert), and the
 * fields course.json gives a book or a problem set (a set's link is its address). A licence that
 * is "unknown" stays unknown; the page then says the licence is not recorded.
 *
 * lara-bok course credit writes them into a built course-graph.json in place, with no model and
 * no other change (creditCourse); a course run writes them as it writes the graph.
 */
import { join } from "node:path";
import { type Graph, parseGraph, type Source, toJson } from "karta";
import type { StateStore } from "../state.ts";
import { readItemsFile, type SourceRecord } from "../openstax/source-items.ts";
import { type LoadedCourse, readCourseFile } from "./course.ts";

/** The credit fields of a source, in the order a graph keeps them. */
export const CREDIT_FIELDS = ["licenceName", "licenceUrl", "url", "publisher", "changes"] as const;
export type CreditField = (typeof CREDIT_FIELDS)[number];
export type Credit = Partial<Record<CreditField, string>>;

/** The book's address OpenStax gives a slug, as its attribution names it. */
export const openstaxBookUrl = (slug: string): string => "https://openstax.org/details/books/" + slug;

const https = (url: string): string => url.replace(/^http:\/\//u, "https://");

/** The credit an OpenStax licence record states. */
export function creditOfRecord(r: SourceRecord): Credit {
  return {
    ...(r.licenceName.trim() !== "" ? { licenceName: r.licenceName.trim() } : {}),
    ...(r.licenceUrl.trim() !== "" ? { licenceUrl: https(r.licenceUrl.trim()) } : {}),
    ...(r.slug.trim() !== "" ? { url: openstaxBookUrl(r.slug.trim()) } : {}),
    ...(typeof r.publisher === "string" && r.publisher.trim() !== "" ? { publisher: r.publisher.trim() } : {}),
    ...(typeof r.changes === "string" && r.changes.trim() !== "" ? { changes: r.changes.trim() } : {}),
  };
}

/** The credit fields a course.json source spells out itself; empty ones are not fields. */
export function creditOfSource(s: Source): Credit {
  const out: Credit = {};
  for (const k of CREDIT_FIELDS) {
    const v = (s as Partial<Record<CreditField, unknown>>)[k];
    if (typeof v === "string" && v.trim() !== "") out[k] = v.trim();
  }
  return out;
}

/** A book's credit: its licence record's, with what course.json says on top (the person's own word wins). */
export const creditOf = (entry: Source, record: SourceRecord | undefined, link?: string): Credit => ({
  ...(link !== undefined && link.trim() !== "" ? { url: link.trim() } : {}),
  ...(record !== undefined ? creditOfRecord(record) : {}),
  ...creditOfSource(entry),
});

/**
 * The graph with each source's credit fields set from its credit; every other field, and every
 * source with no credit, as it was. A field the credit lacks is left as the graph has it. changed
 * names the sources whose fields were not already so.
 */
export function creditGraph(graph: Graph, credits: ReadonlyMap<string, Credit>): { graph: Graph; changed: string[] } {
  const changed: string[] = [];
  const sources = graph.sources.map((s) => {
    const c = credits.get(s.id);
    if (c === undefined) return s;
    const next: Source = { ...s };
    for (const k of CREDIT_FIELDS) if (c[k] !== undefined) next[k] = c[k];
    if (CREDIT_FIELDS.some((k) => next[k] !== s[k])) changed.push(s.id);
    return next;
  });
  return { graph: changed.length === 0 ? graph : { ...graph, sources }, changed };
}

const isString = (v: unknown): v is string => typeof v === "string";

/** A licence record read from a .source.json; null when the text is not one. */
export function readSourceRecord(text: string): SourceRecord | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  const r = v as Partial<SourceRecord> | null;
  if (r === null || typeof r !== "object" || ![r.title, r.slug, r.licenceName, r.licenceUrl].every(isString)) return null;
  return r as SourceRecord;
}

/** The licence record beside an items file: <slug>.source.json for <slug>.items.json. */
export const sourceFileOf = (itemsPath: string): string => itemsPath.replace(/\.items\.json$/u, ".source.json");

export interface CreditDeps {
  readText(path: string): Promise<string>;
}

/** Every book's and problem set's credit in a course folder, by source id, from course.json and the licence records it points at. */
export async function courseCredits(dir: string, deps: CreditDeps): Promise<Map<string, Credit>> {
  const file = readCourseFile(await deps.readText(join(dir, "course.json")));
  const out = new Map<string, Credit>();
  for (const b of file.books) {
    let record: SourceRecord | undefined;
    if (b.statementsFrom !== undefined) {
      const text = await deps.readText(join(dir, sourceFileOf(b.statementsFrom))).catch(() => null);
      // With no record beside it, the items file holds the same record.
      record = (text === null ? null : readSourceRecord(text)) ?? readItemsFile(await deps.readText(join(dir, b.statementsFrom)), b.statementsFrom).source;
    }
    out.set(b.source.id, creditOf(b.source, record));
  }
  for (const s of file.problemSets) out.set(s.source.id, creditOf(s.source, undefined, s.link));
  return out;
}

/** The same credits from a course as a run loaded it (its items files hold the licence records). */
export function loadedCredits(course: LoadedCourse): Map<string, Credit> {
  const out = new Map<string, Credit>();
  for (const b of course.books) out.set(b.source.id, creditOf(b.source, course.sourceItems?.get(b.source.id)?.source));
  for (const s of course.sets) out.set(s.source.id, creditOf(s.source, undefined, s.link));
  return out;
}

/** Where lara-bok course credit keeps the graph as it was before its first change. */
export const CREDIT_BACKUP = "course-graph.pre-credit.bak.json";

/**
 * Writes each source's credit into a built course's course-graph.json, in place: the graph's other
 * parts stay as they are. The first change keeps a copy of the graph as it was (CREDIT_BACKUP); the
 * write goes through the store, a temporary file renamed over. Run again, it finds nothing to change
 * and writes nothing. Sends nothing; reads only course.json, the licence records and the graph.
 */
export async function creditCourse(dir: string, deps: CreditDeps & { store: StateStore }): Promise<{ changed: string[]; credits: Map<string, Credit>; backup: string | null }> {
  const graphPath = join(dir, "course-graph.json");
  const text = await deps.store.read(graphPath);
  if (text === null) throw new Error("lara-bok: " + graphPath + " is not there; build the course first");
  const parsed = parseGraph(text);
  if (!parsed.ok) throw new Error("lara-bok: " + graphPath + " does not read as a graph: " + (parsed.faults[0]?.message ?? ""));
  const credits = await courseCredits(dir, deps);
  const { graph, changed } = creditGraph(parsed.value, credits);
  if (changed.length === 0) return { changed, credits, backup: null };
  const backup = join(dir, CREDIT_BACKUP);
  if ((await deps.store.read(backup)) === null) await deps.store.write(backup, text);
  await deps.store.write(graphPath, toJson(graph));
  return { changed, credits, backup };
}
