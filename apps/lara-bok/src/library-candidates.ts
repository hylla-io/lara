import { type Concept, nameSimilarity, shortHash } from "karta";
import { words } from "./quote.ts";
import type { ConceptRef, Library } from "./library.ts";

/**
 * How alike two definitions are, from 0 to 1. Injected, so an embedding model or any other
 * measure can stand in; the default is word overlap.
 */
export type DefinitionScorer = (a: string, b: string) => number;

/** Words too common to say two definitions are about the same thing. */
const STOP = new Set(
  "a an and any are as at be by each every for from g has in into is it its of on one or so some that the their them then there these this to two we when where which with without".split(" "),
);

/** Jaccard overlap of the content words of two definitions. A heuristic for proposals, not a judgement. */
export const wordOverlapScorer: DefinitionScorer = (a, b) => {
  const wa = new Set(words(a).filter((w) => !STOP.has(w) && w.length > 1));
  const wb = new Set(words(b).filter((w) => !STOP.has(w) && w.length > 1));
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  const either = wa.size + wb.size - both;
  return either === 0 ? 0 : both / either;
};

/**
 * Words that say nothing about which concept a definition is of: they run through definitions
 * in every field of mathematics. Kept out of the evidence for a join, beside the words the
 * library itself shows to be frequent.
 */
const COMMON = new Set(
  ("about after also all always another be been being both but called can case cases does elements element equal equals exactly finite given has have "
    + "if in is least lie lies map maps more most must no not number numbers often only other our over point points same set sets "
    + "space spaces such than thing things under us value values whose will written"
  ).split(" "),
);

/** The content words of a definition, a plural folded to its singular, with the stop and common words left out. */
export function contentWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of words(text)) {
    const w = raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw;
    if (w.length < 2 || STOP.has(w) || STOP.has(raw) || COMMON.has(w) || COMMON.has(raw)) continue;
    out.add(w);
  }
  return out;
}

/**
 * Each content word's weight in a library: ln(N / df), with N the library's concepts and df
 * those whose definition holds the word. A word in every definition weighs nothing, so words a
 * library's own field uses everywhere ("group", "open") count for little, while a word in one
 * definition ("subcover") counts for most.
 */
export function libraryWordWeights(library: Library): Map<string, number> {
  const df = new Map<string, number>();
  let n = 0;
  for (const b of library.books)
    for (const c of b.graph.concepts) {
      n++;
      for (const w of contentWords(definitionOf(c))) df.set(w, (df.get(w) ?? 0) + 1);
    }
  const out = new Map<string, number>();
  for (const [w, k] of df) out.set(w, Math.log(n / k));
  return out;
}

/**
 * How far two definitions agree, from 0 to 1, as evidence for a "same" verdict: the weight of
 * the content words both hold over the weight of those either holds. Common words and words
 * frequent across the library count for little, so two definitions that share only "set" or
 * "space" score near 0. A word missing from the weights (a text outside the library) weighs 1.
 */
export function definitionAgreement(a: string, b: string, weights: ReadonlyMap<string, number>): number {
  const wa = contentWords(a);
  const wb = contentWords(b);
  let both = 0;
  let either = 0;
  for (const w of new Set([...wa, ...wb])) {
    const weight = weights.get(w) ?? 1;
    either += weight;
    if (wa.has(w) && wb.has(w)) both += weight;
  }
  return either === 0 ? 0 : both / either;
}

export interface JoinCandidate {
  a: ConceptRef;
  b: ConceptRef;
  name: number;
  definition: number;
  /** definitionAgreement of the two definitions, weighted by the library: the evidence a "same" verdict needs. */
  agreement: number;
  /** A hash of both definitions as they are now. */
  basis: string;
}

export interface CandidateOptions {
  scorer?: DefinitionScorer;
  /** A pair is proposed when its best name similarity reaches this. Default 0.6. */
  minName?: number;
  /** Or when its definitions score at least this. Default 0.35. */
  minDefinition?: number;
}

/** The text of a concept that the scorer and the model judge: its one line and its short text. */
export function definitionOf(c: Concept): string {
  return [c.one_line, c.short].filter((x) => x.trim() !== "").join(" ");
}

/** The id of the decision about a pair, the same whichever way round the pair is given. */
export function decisionId(a: ConceptRef, b: ConceptRef): string {
  const [x, y] = [refKey(a), refKey(b)].sort();
  return `d-${shortHash(`${x}|${y}`)}`;
}

export function refKey(r: ConceptRef): string {
  return `${r.book}:${r.concept}`;
}

export function basisOf(a: Concept, b: Concept): string {
  return shortHash(JSON.stringify([a.title, a.aliases ?? [], definitionOf(a), b.title, b.aliases ?? [], definitionOf(b)]));
}

/**
 * Pairs of concepts from two different books that may be one concept: by name (titles and
 * aliases, karta's nameSimilarity) or by definition (the scorer). A proposal only; the model
 * judges each pair from both definitions, so no pair is merged on its name. Pairs already
 * decided on the same definitions are left out. Sorted by the larger score, best first.
 */
export function joinCandidates(library: Library, o: CandidateOptions = {}): JoinCandidate[] {
  const scorer = o.scorer ?? wordOverlapScorer;
  const minName = o.minName ?? 0.6;
  const minDefinition = o.minDefinition ?? 0.35;
  const decided = new Map(library.decisions.map((d) => [d.id, d.basis]));
  const weights = libraryWordWeights(library);
  const out: JoinCandidate[] = [];
  const books = library.books;
  for (let i = 0; i < books.length; i++)
    for (let j = i + 1; j < books.length; j++)
      for (const ca of books[i]!.graph.concepts)
        for (const cb of books[j]!.graph.concepts) {
          const a = { book: books[i]!.source.id, concept: ca.id };
          const b = { book: books[j]!.source.id, concept: cb.id };
          const basis = basisOf(ca, cb);
          if (decided.get(decisionId(a, b)) === basis) continue;
          let name = 0;
          for (const x of [ca.title, ...(ca.aliases ?? [])]) for (const y of [cb.title, ...(cb.aliases ?? [])]) name = Math.max(name, nameSimilarity(x, y));
          const definition = clamp(scorer(definitionOf(ca), definitionOf(cb)));
          if (name >= minName || definition >= minDefinition)
            out.push({ a, b, name, definition, agreement: definitionAgreement(definitionOf(ca), definitionOf(cb), weights), basis });
        }
  return out.sort((x, y) => Math.max(y.name, y.definition) - Math.max(x.name, x.definition) || cmp(refKey(x.a), refKey(y.a)) || cmp(refKey(x.b), refKey(y.b)));
}

function clamp(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
