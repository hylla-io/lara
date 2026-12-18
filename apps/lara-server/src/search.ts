/**
 * Search over the notebook's text: every text and explainer section's blocks, and every
 * reading's text and LaTeX (its newest correction when it has one), since the text is the truth
 * of a page. A plain word search: case-folded, accents set aside, each word of the query must
 * match a word of the text exactly or as its start; an exact match counts more than a prefix, and
 * a word found more often a little more.
 *
 * The canvas's converted regions are searched too: a region's result text, LaTeX, Lean statement,
 * graph labels and note. Search by meaning (meaning.ts) joins this word search with a vector
 * index, over the same documents.
 */
import type { Block } from "blicka";
import type { SectionBlock } from "lara-delat";
import type { Region } from "./canvas.ts";
import type { ReadingRecord } from "./readings.ts";
import type { Section } from "./sections.ts";

/** One searchable piece of text: a section's, or a reading's. */
export interface SearchDoc {
  readonly page: string;
  /** The section the text is in; null for a reading no section holds. */
  readonly section: string | null;
  /** The reading the text came from, when it is a reading's. */
  readonly reading?: string;
  /** The canvas region whose converted result the text is, when it is a region's. */
  readonly region?: string;
  readonly text: string;
}

export interface SearchHit {
  readonly page: string;
  readonly section: string | null;
  readonly reading?: string;
  readonly region?: string;
  /** Plain text around the first match, at most about 160 characters; the page shows it as text, never as HTML. */
  readonly snippet: string;
  /** Higher is better; only the order between hits of one answer means anything. */
  readonly score: number;
}

/** The one function a search is: documents and a query in, hits out, best first, at most limit. */
export type Search = (docs: readonly SearchDoc[], query: string, limit: number) => SearchHit[];

export const MAX_QUERY = 200;
export const MAX_QUERY_WORDS = 16;
export const MAX_HITS = 50;
const SNIPPET_BEFORE = 50;
const SNIPPET_AFTER = 110;

/** A word folded for matching: Unicode compatibility form, accents removed, lower case. */
export function foldWord(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
}

interface Word {
  readonly folded: string;
  readonly at: number;
}

/** The words of a text (letters and digits), each with where it starts. A LaTeX command such as \frac is the word "frac". */
export function wordsOf(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const folded = foldWord(m[0]);
    if (folded !== "") out.push({ folded, at: m.index });
  }
  return out;
}

/** The query's words, folded, each once, at most MAX_QUERY_WORDS. */
export function queryWords(query: string): string[] {
  return [...new Set(wordsOf(query).map((w) => w.folded))].slice(0, MAX_QUERY_WORDS);
}

function snippet(text: string, at: number): string {
  let start = Math.max(0, at - SNIPPET_BEFORE);
  let end = Math.min(text.length, at + SNIPPET_AFTER);
  // Cut at a space when there is one near, so a word is not split.
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space >= 0 && space < at) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space > at) end = space;
  }
  return (start > 0 ? "… " : "") + text.slice(start, end).replace(/\s+/g, " ").trim() + (end < text.length ? " …" : "");
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The plain word search: every query word must match; exact 2, prefix 1, plus a quarter for each further match, up to four. */
export const textSearch: Search = (docs, query, limit) => {
  const terms = queryWords(query);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const doc of docs) {
    const words = wordsOf(doc.text);
    let score = 0;
    let first = Number.POSITIVE_INFINITY;
    let all = true;
    for (const term of terms) {
      let exact = 0;
      let prefix = 0;
      for (const w of words) {
        if (w.folded === term) exact += 1;
        else if (w.folded.startsWith(term)) prefix += 1;
        else continue;
        if (w.at < first) first = w.at;
      }
      if (exact + prefix === 0) {
        all = false;
        break;
      }
      score += (exact > 0 ? 2 : 1) + 0.25 * Math.min(exact + prefix - 1, 4);
    }
    if (!all) continue;
    hits.push({ page: doc.page, section: doc.section, ...(doc.reading !== undefined ? { reading: doc.reading } : {}), ...(doc.region !== undefined ? { region: doc.region } : {}), snippet: snippet(doc.text, first), score: Math.round(score * 1000) / 1000 });
  }
  hits.sort((a, b) => b.score - a.score || cmp(a.page, b.page) || cmp(a.section ?? "", b.section ?? "") || cmp(a.reading ?? "", b.reading ?? "") || cmp(a.region ?? "", b.region ?? ""));
  return hits.slice(0, limit);
};

/** The searchable text of blocks: each block's text and LaTeX, one per line. */
export function blocksText(blocks: readonly (SectionBlock | Block)[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.text) lines.push(b.text);
    if (b.latex) lines.push(b.latex);
  }
  return lines.join("\n");
}

/**
 * A page's documents: one per text or explainer section, and one per reading. A reading is put
 * in the ink section that names it (its readingId), else in the implicit ink section when the
 * page has one, else in no section. An ink section has no text of its own: its text is its reading.
 */
export function pageDocs(page: string, sections: readonly Section[], readings: readonly ReadingRecord[]): SearchDoc[] {
  const docs: SearchDoc[] = [];
  const holder = new Map<string, string>();
  let implicit: string | null = null;
  for (const s of sections) {
    if (s.text) docs.push({ page, section: s.id, text: blocksText(s.text.blocks) });
    if (s.explainer) docs.push({ page, section: s.id, text: blocksText(s.explainer.blocks) });
    if (s.ink?.readingId !== undefined && !holder.has(s.ink.readingId)) holder.set(s.ink.readingId, s.id);
    if (s.implicit) implicit = s.id;
  }
  for (const r of readings) {
    docs.push({ page, section: holder.get(r.id) ?? implicit, reading: r.id, text: blocksText(r.corrected?.blocks ?? r.reading.blocks) });
  }
  return docs.filter((d) => d.text !== "");
}

/** A region's searchable text: its result's text, LaTeX, Lean statement, graph labels and note, one per line. */
export function regionText(region: Region): string {
  const r = region.result;
  if (r === undefined) return "";
  const lines: string[] = [];
  if (region.title) lines.push(region.title);
  if (r.text) lines.push(r.text);
  if (r.latex) lines.push(r.latex);
  if (r.lean?.statement) lines.push(r.lean.statement);
  if (r.graph) {
    for (const n of r.graph.nodes) if (n.label) lines.push(n.label);
    for (const e of r.graph.edges) if (e.label) lines.push(e.label);
  }
  if (r.note) lines.push(r.note);
  return lines.join("\n");
}

/** A page's region documents: one per region with a result that has text (kept while it converts again). In no section. */
export function regionDocs(page: string, regions: readonly Region[]): SearchDoc[] {
  return regions.filter((r) => r.result !== undefined).map((r) => ({ page, section: null, region: r.id, text: regionText(r) })).filter((d) => d.text !== "");
}
