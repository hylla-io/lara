import { conceptText, foldWord, type Graph, hybridRank, searchText, type TextEmbedder, type VectorIndex } from "karta";

/** Words that say nothing about the subject of a question. */
const STOP = new Set(
  "a an and are as at be but by can do does for from how i if in is it its me my of on or so that the this to was what when where which who why will with you your".split(" "),
);

function words(text: string): string[] {
  return [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => foldWord(m[0])).filter((w) => w.length > 1 && !STOP.has(w));
}

/**
 * Concepts a free question names, by words: each content word of the question found in a
 * concept's title, aliases, one line or short text (a whole word counts 2, a prefix 1; a title
 * word counts double). Best first; ties by graph order.
 */
export function conceptsByWords(graph: Graph, question: string): string[] {
  return scoredByWords(graph, question).map((s) => s.id);
}

/**
 * The relevance a concept must reach to be given to the tutor at all: by words, two whole-word hits (or one
 * that is also in its title), so one common word ("solve") is not enough; by meaning, this cosine similarity.
 * Below them the tutor gets no concept rather than a wrong one.
 */
export const MIN_WORD_SCORE = 4;
export const MIN_MEANING_SCORE = 0.35;

function scoredByWords(graph: Graph, question: string): { id: string; score: number }[] {
  const terms = [...new Set(words(question))];
  if (terms.length === 0) return [];
  return graph.concepts
    .map((c, i) => {
      const body = words(conceptText(c));
      const title = new Set(words([c.title, ...(c.aliases ?? [])].join(" ")));
      let score = 0;
      for (const t of terms) {
        if (body.includes(t)) score += 2;
        else if (body.some((w) => w.startsWith(t) || (t.length > 4 && t.startsWith(w) && w.length > 3))) score += 1;
        if (title.has(t)) score += 2;
      }
      return { id: c.id, score, i };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((s) => ({ id: s.id, score: s.score }));
}

export interface MeaningSearch {
  index: VectorIndex;
  embedder: TextEmbedder;
  dimensions?: number;
}

/**
 * What a free question is about: the word match, joined by reciprocal rank fusion with a
 * search by meaning over the concept vectors when an index is given, each held to its bar
 * (MIN_WORD_SCORE, MIN_MEANING_SCORE). When the meaning search fails (offline, a model
 * mismatch), the word match answers alone.
 */
export async function findAbout(graph: Graph, question: string, options: { meaning?: MeaningSearch; k?: number; signal?: AbortSignal } = {}): Promise<string[]> {
  const k = options.k ?? 5;
  const byWords = scoredByWords(graph, question).filter((s) => s.score >= MIN_WORD_SCORE).map((s) => s.id);
  let byMeaning: string[] = [];
  if (options.meaning !== undefined) {
    try {
      const hits = await searchText(options.meaning.index, options.meaning.embedder, question, {
        k, kinds: ["concept"], tag: "tutor-search",
        ...(options.meaning.dimensions !== undefined ? { dimensions: options.meaning.dimensions } : {}),
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
      });
      byMeaning = hits.filter((h) => h.score >= MIN_MEANING_SCORE).map((h) => h.id);
    } catch {
      byMeaning = [];
    }
  }
  const live = new Set(graph.concepts.map((c) => c.id));
  return hybridRank({ words: byWords, vectors: byMeaning.filter((id) => live.has(id)), limit: k }).map((h) => h.id);
}
