/**
 * Search over the notebook's text: every text and explainer section's blocks, and every
 * reading's text and LaTeX (its newest correction when it has one), since the text is the truth
 * of a page. A plain word search: case-folded, accents set aside, each word of the query must
 * match a word of the text exactly or as its start; an exact match counts more than a prefix, and
 * a word found more often a little more.
 *
 * The canvas's converted regions are searched too: a region's result text, LaTeX, Lean statement,
 * graph labels and note. Search by meaning (meaning.ts) joins this word search with a vector
 * index, over the same documents. What a piece of the notebook gives to search is decided in one
 * place, searchContent: handwriting is searched only by the text it was converted to, and only a
 * region kept as a picture brings its picture.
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
  /**
   * The blob key of the picture, only for a region kept as a picture (result kind "image": a
   * diagram or a photo no model read). Search by meaning embeds it with the text (its caption).
   * Never set for handwriting: converted ink is searched by its converted text alone.
   */
  readonly image?: string;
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

/** A kept explainer, as search sees it: its id, its title, and its text (title, gist, each step's words and formula). */
export interface ExplainerSearchDoc {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  /** What search by meaning indexes of it: title, gist and step ideas, text only; its title alone when absent. */
  readonly meaning?: string;
}

/** An explainer found: the page opens it at /paj.html#x/<id>. */
export interface ExplainerHit {
  readonly id: string;
  readonly title: string;
  readonly snippet: string;
  readonly score: number;
}

/** The most explainers one answer lists. */
export const MAX_EXPLAINER_HITS = 5;

/** The word search over kept explainers: the same rule as the notebook's, one hit an explainer. */
export function explainerSearch(docs: readonly ExplainerSearchDoc[], query: string, limit = MAX_EXPLAINER_HITS): ExplainerHit[] {
  const titles = new Map(docs.map((d) => [d.id, d.title]));
  return textSearch(docs.map((d) => ({ page: d.id, section: null, text: d.text })), query, limit).map((h) => ({ id: h.page, title: titles.get(h.page) ?? "", snippet: h.snippet, score: h.score }));
}

/** The searchable text of blocks: each block's text and LaTeX, one per line. */
export function blocksText(blocks: readonly (SectionBlock | Block)[]): string {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.text) lines.push(b.text);
    if (b.latex) lines.push(b.latex);
  }
  return lines.join("\n");
}

/** One piece of the notebook, as searchContent sees it. */
export type NotePiece =
  /** A typed text or explainer section's blocks. */
  | { readonly kind: "typed"; readonly blocks: readonly (SectionBlock | Block)[] }
  /** The reading of an ink section: the text a model converted the handwriting to (its newest correction). */
  | { readonly kind: "reading"; readonly blocks: readonly (SectionBlock | Block)[] }
  /** An ink section with no reading yet: handwriting not converted. */
  | { readonly kind: "ink" }
  /** A canvas region, converted or not. */
  | { readonly kind: "region"; readonly region: Region };

/** What search holds of a piece: its text, and for a region kept as a picture the picture's blob key. */
export interface SearchContent {
  readonly text: string;
  readonly image?: string;
}

/**
 * The indexing rule, the one place that decides what search (words and meaning) holds of a piece
 * of the notebook. Text is the truth for search, and handwriting itself is never sent for it:
 * - a typed text block: its text;
 * - handwriting converted to text, LaTeX or Lean (a reading, or a region's result): the converted
 *   text only, never the ink's picture, though the region keeps that picture;
 * - a region converted to a graph: its text form, the node and edge labels, never the picture;
 * - a region kept as a picture (result kind "image": a diagram or a photo no model read): the
 *   picture, with its title and note as the caption; this is what search by meaning embeds as a
 *   picture;
 * - handwriting not converted yet (an ink section with no reading, a region with no result):
 *   nothing; it is searchable once converted.
 * null when the piece gives search nothing.
 */
export function searchContent(piece: NotePiece): SearchContent | null {
  if (piece.kind === "ink") return null;
  if (piece.kind === "typed" || piece.kind === "reading") {
    const text = blocksText(piece.blocks);
    return text === "" ? null : { text };
  }
  const region = piece.region;
  const result = region.result;
  if (result === undefined) return null;
  if (result.kind === "image") {
    const caption = [region.title, result.note].filter((s): s is string => s !== undefined && s.trim() !== "").join("\n");
    if (region.image !== undefined) return { text: caption, image: region.image.blob };
    return caption === "" ? null : { text: caption };
  }
  const text = regionText(region);
  return text === "" ? null : { text };
}

/**
 * A page's documents: one per text or explainer section, and one per reading. A reading is put
 * in the ink section that names it (its readingId), else in the implicit ink section when the
 * page has one, else in no section. An ink section has no text of its own: its text is its reading,
 * and one with no reading gives nothing (searchContent).
 */
export function pageDocs(page: string, sections: readonly Section[], readings: readonly ReadingRecord[]): SearchDoc[] {
  const docs: SearchDoc[] = [];
  const holder = new Map<string, string>();
  let implicit: string | null = null;
  const add = (section: string | null, content: SearchContent | null, reading?: string): void => {
    if (content !== null) docs.push({ page, section, ...(reading !== undefined ? { reading } : {}), text: content.text });
  };
  for (const s of sections) {
    if (s.text) add(s.id, searchContent({ kind: "typed", blocks: s.text.blocks }));
    if (s.explainer) add(s.id, searchContent({ kind: "typed", blocks: s.explainer.blocks }));
    if (s.ink?.readingId !== undefined && !holder.has(s.ink.readingId)) holder.set(s.ink.readingId, s.id);
    if (s.implicit) implicit = s.id;
  }
  for (const r of readings) {
    add(holder.get(r.id) ?? implicit, searchContent({ kind: "reading", blocks: r.corrected?.blocks ?? r.reading.blocks }), r.id);
  }
  return docs;
}

/** A region's searchable text: its result's text, LaTeX, Lean statement, graph labels and note (without the Lean status), one per line. */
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
  // The server's own Lean status ("Lean did not check this: …") is not the person's note: it is not searched or shown.
  const note = r.note === undefined ? "" : (r.note.includes(LEAN_STATUS) ? r.note.slice(0, r.note.indexOf(LEAN_STATUS)) : r.note).trim();
  if (note !== "") lines.push(note);
  return lines.join("\n");
}

/** Where convert.ts's Lean status starts in a region's note (LEAN_NOTE_START there). */
const LEAN_STATUS = "Lean did not check this";

/**
 * A page's region documents, by searchContent: one per region with a result (kept while it
 * converts again). In no section. A region kept as a picture carries its picture's key; a picture
 * with no caption matches no word, and search by meaning embeds it. A converted ink region
 * carries only its text.
 */
export function regionDocs(page: string, regions: readonly Region[]): SearchDoc[] {
  const docs: SearchDoc[] = [];
  for (const r of regions) {
    const content = searchContent({ kind: "region", region: r });
    if (content !== null) docs.push({ page, section: null, region: r.id, ...(content.image !== undefined ? { image: content.image } : {}), text: content.text });
  }
  return docs;
}
