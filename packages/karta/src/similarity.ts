import { normaliseTitle } from "./ids.ts";
import { canonicalIds } from "./merge.ts";
import type { Concept, ConceptKind, Graph } from "./types.ts";

/** A vector made elsewhere. karta never computes an embedding; it only compares given ones. */
export interface ConceptVector {
  conceptId: string;
  model: string;
  vector: number[];
}

export function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error(`cosine: vectors of length ${a.length} and ${b.length} cannot be compared`);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/**
 * How alike two names are, from 0 to 1, on normalised titles. The largest of:
 * word overlap (Jaccard); 0.8 times the share of the shorter name's words found in the
 * other ("span" in "linear span" gives 0.8); and character-pair overlap (Dice) of the names
 * without spaces, counted only from 0.85 up, which catches spellings like "eigen value".
 * A heuristic for proposals, not a judgement.
 */
export function nameSimilarity(a: string, b: string): number {
  const sa = normaliseTitle(a);
  const sb = normaliseTitle(b);
  if (sa === sb) return 1;
  const wa = new Set(sa.split("-"));
  const wb = new Set(sb.split("-"));
  const spelling = dice(pairs(sa.replace(/-/gu, "")), pairs(sb.replace(/-/gu, "")));
  return Math.max(jaccard(wa, wb), 0.8 * overlap(wa, wb), spelling >= 0.85 ? spelling : 0);
}

export interface SameAsCandidate {
  a: string;
  b: string;
  /** Best name similarity over titles and aliases. */
  titleScore: number;
  /** Cosine of the two concepts' vectors, when both have one of the chosen model. */
  vectorScore?: number;
  /** The larger of the two scores: either alone can show a match. */
  score: number;
}

export interface ProposeOptions {
  vectors?: readonly ConceptVector[];
  /** Needed when the vectors come from more than one model. */
  model?: string;
  /** Default 0.6. */
  minScore?: number;
  limit?: number;
  /** Default true: propose only pairs of the same concept kind. */
  sameKindOnly?: boolean;
}

/**
 * Proposes same-as pairs between concepts of different books: pairs whose span sources do
 * not overlap. A proposal only; a person or an agent asserts the join. Compares every pair,
 * which suits graphs of a few thousand concepts.
 */
export function proposeSameAs(graph: Graph, options: ProposeOptions = {}): SameAsCandidate[] {
  const minScore = options.minScore ?? 0.6;
  const sameKindOnly = options.sameKindOnly ?? true;
  const vectors = vectorIndex(graph, options.vectors ?? [], options.model);
  const concepts = graph.concepts;
  const out: SameAsCandidate[] = [];
  for (let i = 0; i < concepts.length; i++) {
    for (let j = i + 1; j < concepts.length; j++) {
      const a = concepts[i]!;
      const b = concepts[j]!;
      if (sameKindOnly && a.kind !== b.kind) continue;
      if (sharesSource(a, b)) continue;
      const titleScore = bestNameScore(a, b);
      const va = vectors.get(a.id);
      const vb = vectors.get(b.id);
      const candidate: SameAsCandidate = { a: a.id, b: b.id, titleScore, score: titleScore };
      if (va && vb) {
        candidate.vectorScore = cosine(va, vb);
        candidate.score = Math.max(titleScore, candidate.vectorScore);
      }
      if (candidate.score >= minScore) out.push(candidate);
    }
  }
  out.sort((x, y) => y.score - x.score || cmp(x.a, y.a) || cmp(x.b, y.b));
  return options.limit === undefined ? out : out.slice(0, options.limit);
}

export interface VectorSearchOptions {
  query: readonly number[];
  model: string;
  vectors: readonly ConceptVector[];
  /** Keep only concepts with a span in one of these sources. */
  sources?: readonly string[];
  kinds?: readonly ConceptKind[];
  /** Default 10. */
  limit?: number;
}

export interface VectorHit {
  conceptId: string;
  score: number;
}

/**
 * Concepts nearest a query vector by cosine, best first, ties by id. Only vectors of the
 * given model count. A vector of a concept folded by a join counts for its canonical concept.
 */
export function searchByVector(graph: Graph, options: VectorSearchOptions): VectorHit[] {
  const sources = options.sources ? new Set(options.sources) : undefined;
  const kinds = options.kinds ? new Set(options.kinds) : undefined;
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const folded = canonicalIds(graph);
  const best = new Map<string, number>();
  for (const v of options.vectors) {
    if (v.model !== options.model) continue;
    if (v.vector.length !== options.query.length)
      throw new Error(`searchByVector: the vector of "${v.conceptId}" has length ${v.vector.length}, the query has ${options.query.length}`);
    const id = folded.get(v.conceptId) ?? v.conceptId;
    const c = byId.get(id);
    if (!c) continue;
    if (kinds && !kinds.has(c.kind)) continue;
    if (sources && !c.spans.some((s) => sources.has(s.source))) continue;
    const score = cosine(options.query, v.vector);
    best.set(id, Math.max(best.get(id) ?? -Infinity, score));
  }
  return [...best]
    .map(([conceptId, score]) => ({ conceptId, score }))
    .sort((x, y) => y.score - x.score || cmp(x.conceptId, y.conceptId))
    .slice(0, options.limit ?? 10);
}

function vectorIndex(graph: Graph, vectors: readonly ConceptVector[], model: string | undefined): Map<string, number[]> {
  const models = new Set(vectors.map((v) => v.model));
  if (model === undefined && models.size > 1)
    throw new Error(`proposeSameAs: vectors come from ${models.size} models (${[...models].sort().join(", ")}); name one`);
  const folded = canonicalIds(graph);
  const index = new Map<string, number[]>();
  for (const v of vectors) {
    if (model !== undefined && v.model !== model) continue;
    index.set(folded.get(v.conceptId) ?? v.conceptId, v.vector);
  }
  return index;
}

function sharesSource(a: Concept, b: Concept): boolean {
  const sa = new Set(a.spans.map((s) => s.source));
  return b.spans.some((s) => sa.has(s.source));
}

function bestNameScore(a: Concept, b: Concept): number {
  let best = 0;
  for (const x of [a.title, ...(a.aliases ?? [])]) for (const y of [b.title, ...(b.aliases ?? [])]) best = Math.max(best, nameSimilarity(x, y));
  return best;
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  const either = a.size + b.size - both;
  return either === 0 ? 0 : both / either;
}

function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  const smaller = Math.min(a.size, b.size);
  return smaller === 0 ? 0 : both / smaller;
}

function pairs(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < s.length; i++) out.push(s.slice(i, i + 2));
  return out;
}

function dice(a: readonly string[], b: readonly string[]): number {
  if (a.length + b.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const x of a) counts.set(x, (counts.get(x) ?? 0) + 1);
  let both = 0;
  for (const y of b) {
    const n = counts.get(y) ?? 0;
    if (n > 0) {
      both++;
      counts.set(y, n - 1);
    }
  }
  return (2 * both) / (a.length + b.length);
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
