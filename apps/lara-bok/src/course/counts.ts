import { type Graph, readGraph } from "karta";
import { readCalls, recordedAnswers } from "../calls.ts";
import { JOIN_SYSTEM } from "../library-join.ts";
import type { Library } from "../library.ts";
import { hash53 } from "../seen.ts";
import type { StateStore } from "../state.ts";
import { CURRICULUM_LOG_BASE, curriculumLayout, type CurriculumLayout, LEARNER_TRACKS, type TrackSpec } from "./curriculum.ts";
import type { LoadedCourse } from "./course.ts";
import { CANDIDATES_PER_SMALLER_CONCEPT, type JoinCount, partOutputGuess, type SetsCount, type StageDCount } from "./plan.ts";
import { type ProblemSet, SETS_LOG_KEY, tagLayout, type TagLayout } from "./problem-sets.ts";
import { GRAPH_BUILDER_SYSTEM } from "./prompts.ts";
import { graphLogKey } from "./set-aside.ts";

const tok = (chars: number): number => Math.ceil(chars / 4);

/**
 * Stage C's calls estimated from the library's real concept counts, with no candidate search (the
 * search over seven books takes over a minute). For each pair of the course's books: none left
 * when the join has judged pairs between them; otherwise the smaller book's concepts times
 * CANDIDATES_PER_SMALLER_CONCEPT, in batches of six, a book not read yet counted by
 * guessConcepts. Always an estimate, and it says on what it rests.
 */
export function joinCount(library: Library, course: LoadedCourse, guessConcepts: (book: string) => number, changed: ReadonlyMap<string, number> = new Map()): JoinCount {
  const known = new Map(library.books.map((b) => [b.source.id, b.graph.concepts.length]));
  const ids = [...new Set([...library.books.map((b) => b.source.id), ...course.books.map((b) => b.source.id)])];
  const judged = new Set(library.decisions.map((d) => [d.a.book, d.b.book].sort().join("+")));
  const size = (id: string): number => known.get(id) ?? guessConcepts(id);
  let pairs = 0;
  let open = 0;
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      if (judged.has([ids[i]!, ids[j]!].sort().join("+"))) {
        // A pair of books already judged still has the new concepts of a chapter stage B works on again.
        const fresh = (changed.get(ids[i]!) ?? 0) + (changed.get(ids[j]!) ?? 0);
        if (fresh > 0) pairs += CANDIDATES_PER_SMALLER_CONCEPT * Math.min(fresh, Math.max(size(ids[i]!), size(ids[j]!)));
        continue;
      }
      open++;
      pairs += CANDIDATES_PER_SMALLER_CONCEPT * Math.min(size(ids[i]!), size(ids[j]!));
    }
  const unread = course.books.map((b) => b.source.id).filter((id) => !known.has(id));
  const batches = Math.ceil(pairs / 6);
  const all = (ids.length * (ids.length - 1)) / 2;
  return {
    batches, inputTokens: tok(JOIN_SYSTEM.length) + 6 * 120, exact: false,
    basis: "an estimate: " + (all - open) + " of " + all + " pairs of books already judged (" + library.decisions.length + " concept pairs) are taken as done"
      + (changed.size > 0 ? "; the new concepts of " + [...changed.keys()].join(", ") + " (chapters stage B works on again, about " + [...changed.values()].reduce((a, b) => a + b, 0) + " concepts) at " + CANDIDATES_PER_SMALLER_CONCEPT + " candidate pairs each against every other book" : "")
      + (open > 0 ? "; the other " + open + " at " + CANDIDATES_PER_SMALLER_CONCEPT + " candidate pairs per concept of the smaller book, from the real concept counts"
        + (unread.length > 0 ? " (guessed for " + unread.join(", ") + ", not read yet)" : "") : ""),
  };
}

/** The graph a run left in merged.json, or null when there is none or it does not read. */
export async function readMerged(store: StateStore, path: string): Promise<Graph | null> {
  const text = await store.read(path);
  if (text === null) return null;
  try {
    const g = readGraph(JSON.parse(text));
    return g.ok ? g.value : null;
  } catch {
    return null;
  }
}

/** Stage D's parts with the tokens of each call: input at 4 characters a token, output by partOutputGuess. */
export function partTokens(layout: CurriculumLayout): { track: string; part: number; parts: number; concepts: number; inputTokens: number; outputTokens: number; key: string }[] {
  return layout.parts.map((p) => ({
    track: p.track, part: p.part, parts: p.parts, concepts: p.concepts.length, key: p.key,
    inputTokens: tok(GRAPH_BUILDER_SYSTEM.length + p.message.length) + 60, outputTokens: partOutputGuess(p.concepts.length),
  }));
}

/**
 * Stage D's calls counted from the graph: one per part (curriculumLayout), the parts whose answer
 * the call log already holds (accepted, or refused twice and grouped by rule) left out. A log of
 * another graph's sources counts nothing as answered: the run sets it aside.
 */
export async function stageDCount(
  store: StateStore, calls: string, graph: Graph, from: string, o: { tracks?: readonly TrackSpec[]; bookTracks?: ReadonlyMap<string, string> } = {},
): Promise<StageDCount & { layout: CurriculumLayout }> {
  const tracks = o.tracks ?? LEARNER_TRACKS;
  const layout = curriculumLayout(graph, tracks, o.bookTracks ? { bookTracks: o.bookTracks } : {});
  const lines = readCalls(await store.read(calls));
  // The run's graph adds the problem sets' sources to merged.json's, so a log is this graph's when its key names every source here.
  const mine = new Set(graphLogKey(CURRICULUM_LOG_BASE, graph).split("@")[1]!.split("+").filter((s) => s !== ""));
  const ours = lines.every((l) => {
    if (l.type !== "intent" || l.key === CURRICULUM_LOG_BASE) return true;
    const [base, sources] = l.key.split("@");
    const named = new Set((sources ?? "").split("+"));
    return base === CURRICULUM_LOG_BASE && [...mine].every((s) => named.has(s));
  });
  const recorded = ours ? recordedAnswers(lines) : new Map();
  const tokens = partTokens(layout);
  const left = tokens.filter((t) => {
    const w = hash53(t.key);
    return !(recorded.get(w + ":0")?.outcome === "ok" || recorded.has(w + ":1"));
  });
  return {
    layout, parts: tokens.length, answered: tokens.length - left.length, left: left.map(({ key: _, ...rest }) => rest), concepts: graph.concepts.length,
    tracks: layout.byTrack.size, held: layout.held.length, from,
  };
}

/**
 * The sets stage's calls counted from the graph: the batches tagLayout makes, each with its real
 * input tokens, those whose answer the call log holds (accepted, or refused twice and held) left
 * out. A log of an earlier version counts nothing as answered: the run sets it aside.
 */
export async function setsCount(
  store: StateStore, calls: string, graph: Graph, sets: readonly ProblemSet[], from: string, o: { bookTracks?: ReadonlyMap<string, string>; batchSize?: number } = {},
): Promise<SetsCount & { layout: TagLayout }> {
  const layout = tagLayout(graph, sets, o);
  const lines = readCalls(await store.read(calls));
  const ours = lines.every((l) => l.type !== "intent" || l.key === SETS_LOG_KEY);
  const recorded = ours ? recordedAnswers(lines) : new Map();
  const answered = (w: number): boolean => recorded.get(w + ":0")?.outcome === "ok" || recorded.has(w + ":1");
  return {
    layout, from, concepts: graph.concepts.length,
    sets: sets.map((s, i) => {
      const mine = layout.batches.filter((b) => b.set === i);
      const left = mine.filter((b) => !answered(b.window));
      return {
        collection: s.collection, problems: s.items.length, unscored: layout.unscored.filter((u) => u.set === i).length, batches: mine.length,
        answered: mine.length - left.length, all: mine.map((b) => b.inputTokens), left: left.map((b) => b.inputTokens),
      };
    }),
  };
}
