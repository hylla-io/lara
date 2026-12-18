// Hybrid ranking and graph-aware search over a VectorIndex. Pure: the embedder is passed in.

import { canonicalIds } from "./merge.ts";
import type { Concept, EdgeKind, Graph } from "./types.ts";
import {
  type IndexHit, type IndexText, searchText, searchVectors, type TextEmbedder, type VectorIndex, type VectorItem, type VectorKind,
} from "./vector-index.ts";

/** The constant of reciprocal rank fusion; 60 is the value its authors found works well. */
export const RRF_K = 60;

export interface FusedHit {
  readonly id: string;
  /** The sum over the lists of 1 / (RRF_K + rank), rank counted from 1. */
  readonly score: number;
  /** Rank in the word list, from 1, when the word match found it. */
  readonly wordRank?: number;
  /** Rank in the vector list, from 1, when the vector search found it. */
  readonly vectorRank?: number;
}

/**
 * Joins a word-match ranking and a vector ranking by reciprocal rank fusion (Cormack, Clarke
 * and Büttcher, "Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning
 * Methods", SIGIR 2009): each id scores the sum of 1 / (k + rank) over the lists it is in.
 * One rule on top: a word hit is never cut. When the limit leaves no room for all, vector-only
 * hits are dropped first, so a query for an exact term such as "Banach" always returns the
 * texts that hold it. Best first; ties by id.
 */
export function hybridRank(input: {
  readonly words: readonly string[];
  readonly vectors: readonly string[];
  readonly limit: number;
  readonly k?: number;
}): FusedHit[] {
  const k = input.k ?? RRF_K;
  const fused = new Map<string, { score: number; wordRank?: number; vectorRank?: number }>();
  const add = (ids: readonly string[], which: "wordRank" | "vectorRank") => {
    ids.forEach((id, i) => {
      const f = fused.get(id) ?? { score: 0 };
      if (f[which] !== undefined) return;
      f[which] = i + 1;
      f.score += 1 / (k + i + 1);
      fused.set(id, f);
    });
  };
  add(input.words, "wordRank");
  add(input.vectors, "vectorRank");
  const all = [...fused].map(([id, f]) => ({ id, ...f }));
  const order = (a: FusedHit, b: FusedHit) => b.score - a.score || cmp(a.id, b.id);
  const wordHits = all.filter((h) => h.wordRank !== undefined).sort(order).slice(0, input.limit);
  const room = Math.max(0, input.limit - wordHits.length);
  const vectorOnly = all.filter((h) => h.wordRank === undefined).sort(order).slice(0, room);
  return [...wordHits, ...vectorOnly].sort(order);
}

/** A word folded for matching: compatibility form, accents removed, lower case. */
export function foldWord(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();
}

function words(text: string): string[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => foldWord(m[0])).filter((w) => w !== "");
}

/**
 * The word match the hybrid ranker joins with: every query word must be a word of the text,
 * or the start of one. An exact word counts 2, a prefix 1, and a word found more often a
 * little more. Best first; ties by id.
 */
export function wordRank(texts: readonly { readonly id: string; readonly text: string }[], query: string): string[] {
  const terms = [...new Set(words(query))];
  if (terms.length === 0) return [];
  const scored: { id: string; score: number }[] = [];
  for (const t of texts) {
    const ws = words(t.text);
    let score = 0;
    let all = true;
    for (const term of terms) {
      let exact = 0;
      let prefix = 0;
      for (const w of ws) {
        if (w === term) exact++;
        else if (w.startsWith(term)) prefix++;
      }
      if (exact + prefix === 0) {
        all = false;
        break;
      }
      score += (exact > 0 ? 2 : 1) + 0.25 * Math.min(exact + prefix - 1, 4);
    }
    if (all) scored.push({ id: t.id, score });
  }
  return scored.sort((a, b) => b.score - a.score || cmp(a.id, b.id)).map((s) => s.id);
}

/** A concept's text for the index: title, aliases, one line and short explanation. */
export function conceptText(concept: Concept): string {
  const aliases = concept.aliases !== undefined && concept.aliases.length > 0 ? ` (also: ${concept.aliases.join(", ")})` : "";
  return `${concept.title}${aliases}. ${concept.one_line}\n${concept.short}`;
}

/** One IndexText per concept of the graph, for updateIndex. */
export function conceptItems(graph: Graph): IndexText[] {
  return graph.concepts.map((c) => ({ id: c.id, kind: "concept" as const, text: conceptText(c) }));
}

/** The vector of a concept: its own, or, for a canonical concept of a join, the first vector of a joined original. */
function conceptVector(graph: Graph, index: VectorIndex, conceptId: string): VectorItem | undefined {
  const folded = canonicalIds(graph);
  const canonical = folded.get(conceptId) ?? conceptId;
  const byId = new Map(index.items.map((i) => [i.id, i]));
  const own = byId.get(canonical);
  if (own !== undefined) return own;
  for (const [from, to] of folded) if (to === canonical && byId.has(from)) return byId.get(from);
  return undefined;
}

export interface NearConcept {
  readonly conceptId: string;
  /** Cosine similarity of the two concepts' vectors. */
  readonly score: number;
  /** Kinds of the edges that already join the two, in either direction; empty when none. */
  readonly linked: readonly EdgeKind[];
}

/**
 * Concepts whose vectors are nearest this concept's, best first. Concepts folded by a join
 * count as their canonical concept, and the concept itself is left out. Each hit says which
 * edges already join it to this concept, so a caller can show the ones not yet linked.
 * Empty when the concept has no vector.
 */
export function conceptsNear(graph: Graph, index: VectorIndex, conceptId: string, options: { readonly k?: number } = {}): NearConcept[] {
  const k = options.k ?? 10;
  const folded = canonicalIds(graph);
  const self = folded.get(conceptId) ?? conceptId;
  const own = conceptVector(graph, index, self);
  if (own === undefined) return [];
  const live = new Set(graph.concepts.map((c) => c.id));
  const linked = new Map<string, Set<EdgeKind>>();
  for (const e of graph.edges) {
    const other = e.from === self ? e.to : e.to === self ? e.from : undefined;
    if (other === undefined) continue;
    const set = linked.get(other) ?? new Set<EdgeKind>();
    set.add(e.kind);
    linked.set(other, set);
  }
  const out = new Map<string, number>();
  // Ask for every concept vector: joined originals can fold several hits into one concept.
  for (const hit of searchVectors(index, own.vector, { kinds: ["concept"], k: index.items.length })) {
    const id = folded.get(hit.id) ?? hit.id;
    if (id === self || !live.has(id) || out.has(id)) continue;
    out.set(id, hit.score);
    if (out.size === k) break;
  }
  return [...out].map(([id, score]) => ({ conceptId: id, score, linked: [...(linked.get(id) ?? [])].sort() }));
}

export interface AboutHit extends FusedHit {
  readonly kind: VectorKind;
}

/**
 * Sections, readings and passages about a concept: the vector search from the concept's own
 * vector, joined by hybridRank with a word match on the concept's title and aliases when the
 * texts are given, so a text that names the concept is never lost. Needs no embed call.
 */
export function sectionsAbout(
  graph: Graph,
  index: VectorIndex,
  conceptId: string,
  options: { readonly k?: number; readonly kinds?: readonly VectorKind[]; readonly texts?: readonly IndexText[] } = {},
): AboutHit[] {
  const k = options.k ?? 10;
  const kinds = options.kinds ?? (["section", "reading", "passage"] as const);
  const allowed = new Set<VectorKind>(kinds);
  const canonical = canonicalIds(graph).get(conceptId) ?? conceptId;
  const concept = graph.concepts.find((c) => c.id === canonical);
  const own = conceptVector(graph, index, canonical);
  const vectorHits: IndexHit[] = own === undefined ? [] : searchVectors(index, own.vector, { kinds, k });
  const kindOf = new Map<string, VectorKind>(vectorHits.map((h) => [h.id, h.kind]));
  let wordIds: string[] = [];
  if (concept !== undefined && options.texts !== undefined) {
    const texts = options.texts.filter((t) => allowed.has(t.kind));
    for (const t of texts) kindOf.set(t.id, t.kind);
    // A text found by any of the names counts at its best rank.
    const best = new Map<string, number>();
    for (const name of [concept.title, ...(concept.aliases ?? [])]) {
      wordRank(texts, name).forEach((id, i) => best.set(id, Math.min(best.get(id) ?? Infinity, i)));
    }
    wordIds = [...best].sort((a, b) => a[1] - b[1] || cmp(a[0], b[0])).map(([id]) => id);
  }
  return hybridRank({ words: wordIds, vectors: vectorHits.map((h) => h.id), limit: k }).map((h) => ({
    ...h,
    kind: kindOf.get(h.id) as VectorKind,
  }));
}

// What the notebook server plugs in: its documents and hits, by their shape only.

/** A searchable document as the notebook server has it. */
export interface DocLike {
  readonly page: string;
  readonly section: string | null;
  readonly reading?: string;
  readonly text: string;
}

/** A search hit as the notebook server returns it. */
export interface DocHit {
  readonly page: string;
  readonly section: string | null;
  readonly reading?: string;
  /** Plain text, shown as text, never as HTML. */
  readonly snippet: string;
  readonly score: number;
}

/** Where a document is: one place may hold two documents (a section's text and its explainer). */
function placeOf(d: { page: string; section: string | null; reading?: string }): string {
  return d.reading !== undefined ? `reading:${d.reading}` : `section:${d.page}/${d.section ?? ""}`;
}

/**
 * One IndexText per document, for updateIndex. Ids are the document's place, with "#2", "#3"
 * for a second or third document in the same place, so they stay the same while the notebook
 * does. Kind "reading" for a reading, "section" for the rest.
 */
export function docItems(docs: readonly DocLike[]): IndexText[] {
  const count = new Map<string, number>();
  return docs.map((d) => {
    const place = placeOf(d);
    const n = (count.get(place) ?? 0) + 1;
    count.set(place, n);
    return { id: n === 1 ? place : `${place}#${n}`, kind: d.reading !== undefined ? "reading" : "section", text: d.text };
  });
}

const SNIPPET = 160;

function leadSnippet(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= SNIPPET) return flat;
  const space = flat.lastIndexOf(" ", SNIPPET);
  return `${flat.slice(0, space > 40 ? space : SNIPPET)} …`;
}

export interface DocSearchDeps<D extends DocLike, H extends DocHit> {
  /** The index as it is now; undefined while none is built. Read at each search. */
  readonly index: () => VectorIndex | undefined;
  readonly embedder: TextEmbedder;
  /** The reduced size the index was made with, if one was asked for; sent with each query. */
  readonly dimensions?: number;
  /** The existing word search, which gives the word ranking and the snippets of word hits. */
  readonly wordSearch: (docs: readonly D[], query: string, limit: number) => readonly H[];
  /** Called when the vector half fails; the search then answers with the word hits alone. */
  readonly onVectorError?: (error: unknown) => void;
}

/**
 * The hybrid search for the notebook server: the same documents, query and limit as its word
 * search, best first. The query text is sent to the embedder; the documents are not (they were
 * embedded by updateIndex beforehand). With no index, or when the embedder fails, it answers
 * with the word hits alone, so search keeps working offline. Scores are the fused scores.
 */
export function docSearch<D extends DocLike, H extends DocHit>(
  deps: DocSearchDeps<D, H>,
): (docs: readonly D[], query: string, limit: number) => Promise<(H | DocHit)[]> {
  return async (docs, query, limit) => {
    const wordHits = deps.wordSearch(docs, query, limit);
    const index = deps.index();
    let vectorHits: IndexHit[] = [];
    if (index !== undefined && index.items.length > 0) {
      try {
        // Ask for more than the limit: two documents in one place fold into one hit.
        vectorHits = await searchText(index, deps.embedder, query, {
          k: limit * 2,
          kinds: ["section", "reading"],
          ...(deps.dimensions !== undefined ? { dimensions: deps.dimensions } : {}),
        });
      } catch (error) {
        deps.onVectorError?.(error);
      }
    }
    const items = docItems(docs);
    const docOf = new Map(items.map((item, i) => [item.id, docs[i] as D]));
    const wordByPlace = new Map<string, H>();
    for (const h of wordHits) if (!wordByPlace.has(placeOf(h))) wordByPlace.set(placeOf(h), h);
    const vectorPlaces: string[] = [];
    const firstDoc = new Map<string, D>();
    for (const h of vectorHits) {
      const doc = docOf.get(h.id);
      if (doc === undefined) continue; // A vector of a document that is gone.
      const place = placeOf(doc);
      if (!firstDoc.has(place)) {
        firstDoc.set(place, doc);
        vectorPlaces.push(place);
      }
    }
    const fused = hybridRank({ words: [...wordByPlace.keys()], vectors: vectorPlaces, limit });
    return fused.map((f) => {
      const score = Math.round(f.score * 1e6) / 1e6;
      const word = wordByPlace.get(f.id);
      if (word !== undefined) return { ...word, score };
      const doc = firstDoc.get(f.id) as D;
      return {
        page: doc.page,
        section: doc.section,
        ...(doc.reading !== undefined ? { reading: doc.reading } : {}),
        snippet: leadSnippet(doc.text),
        score,
      };
    });
  };
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
