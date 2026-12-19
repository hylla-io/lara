import type { Graph, Span } from "karta";
import type { TrackSpec } from "./curriculum.ts";
import { isTopicNode } from "./topics.ts";

/** Why a topic node is in no track: the fun tracks reach it through their topics, and no unit teaches it. */
export const TOPIC_HELD_REASON = "a topic of the problem sets: the Olympiad and Puzzles tracks reach it by topic, and no unit teaches it";

/** Where one chapter of one book goes, and why: the first pass of stage D, by rule, no call. */
export interface ChapterRoute {
  source: string;
  chapter: string | null;
  /** null when no track fits: its concepts are held. */
  track: string | null;
  why: string;
}

export interface Routed {
  /** Each placed concept's track. */
  track: Map<string, string>;
  /**
   * Each placed concept's place in its track: the first of its spans whose chapter goes to that
   * track (for a concept moved by a join, its place in the other book), else its first span. The
   * part messages, chapter cuts and unit readings use it, so a concept is never shown under a
   * book of another track.
   */
  place: Map<string, Span>;
  chapters: ChapterRoute[];
  /** Concepts no track fits, each with the reason. */
  held: { concept: string; reason: string }[];
}

/** A chapter's title without its number: "Chapter 5. Trigonometric Functions" is "Trigonometric Functions". */
export function bareChapter(chapter: string): string {
  return chapter.replace(/^(?:chapter|part|unit|lecture)\s+[\w.]+\s*[.:—-]?\s*/iu, "").trim();
}

/** The chapter's number, for the order of a list; a chapter without one sorts last. */
const chapterNumber = (chapter: string | null): number => {
  const m = chapter === null ? null : /^(?:chapter|part|unit|lecture)\s+(\d+)/iu.exec(chapter);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

const words = (pattern: string | undefined, text: string): boolean => pattern !== undefined && new RegExp(pattern, "iu").test(text);

/** Each track's earlier tracks, all the way down its after lists: a track in it is more basic. */
export function earlierTracks(tracks: readonly TrackSpec[]): Map<string, Set<string>> {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const out = new Map<string, Set<string>>();
  const walk = (id: string, seen: Set<string>): Set<string> => {
    for (const a of byId.get(id)?.after ?? []) if (!seen.has(a)) (seen.add(a), walk(a, seen));
    return seen;
  };
  for (const t of tracks) out.set(t.id, walk(t.id, new Set()));
  return out;
}

/** The sources of the books a concept was joined with by a same-as verdict: its mergedFrom members other than its own book. */
function joinedSources(graph: Graph, c: Graph["concepts"][number]): Set<string> {
  const out = new Set<string>();
  if (c.mergedFrom === undefined || c.mergedFrom.length === 0) return out;
  const own = c.spans[0]?.source;
  const members = new Map<string, Graph["concepts"][number]>();
  for (const m of graph.merges ?? []) if (m.canonical === c.id) for (const x of m.members) members.set(x.id, x);
  for (const id of c.mergedFrom) {
    const member = members.get(id);
    for (const s of member?.spans ?? []) if (s.source !== own) out.add(s.source);
    // Without its merge record, the member's id names its book ("book/slug").
    if (member === undefined) {
      const book = id.split("/")[0];
      if (book !== undefined && book !== own) out.add(book);
    }
  }
  return out;
}

/**
 * Every concept's track, by rule from where the books teach it. A book's track is the one
 * course.json names for it, else the first track whose book words match its title. A chapter
 * goes to another track only when that track takes chapters from the book's track and its words
 * match the chapter's title ("Trigonometric Functions" in a precalculus book goes to
 * trigonometry). A book no track fits sends each chapter by the chapter's own title.
 *
 * A concept stays in the track of its own place (its first span, the canonical's own book). It
 * goes to another track only when a same-as join (mergedFrom) put a span of another book on it
 * and that span's track is more basic: one of its own track's earlier tracks (the after lists).
 * The list order of the tracks never makes one more basic: Calculus 3 and Differential equations
 * both follow Calculus 2, so a concept the two books share stays in its own book's track. A
 * concept whose own place fits no track takes the most basic track of its other spans. A concept
 * with no place goes where most of its prerequisite and use links go. A fun track (problem sets)
 * takes no concept.
 */
export function routeConcepts(graph: Graph, tracks: readonly TrackSpec[], bookTracks: ReadonlyMap<string, string> = new Map()): Routed {
  const teaching = tracks.filter((t) => t.sets === undefined);
  const rank = new Map(tracks.map((t, i) => [t.id, i]));
  const titles = new Map(graph.sources.map((s) => [s.id, s.title]));
  const bookTrack = new Map<string, { track: string | null; why: string }>();
  const ofBook = (source: string): { track: string | null; why: string } => {
    let b = bookTrack.get(source);
    if (b === undefined) {
      const named = bookTracks.get(source);
      const title = titles.get(source) ?? source;
      const byTitle = teaching.find((t) => words(t.books, title));
      b = named !== undefined && teaching.some((t) => t.id === named) ? { track: named, why: "course.json names the track of the book" }
        : byTitle !== undefined ? { track: byTitle.id, why: 'the book\'s title "' + title + '" names ' + byTitle.name.toLowerCase() }
        : { track: null, why: 'no track\'s words match the book\'s title "' + title + '"' };
      bookTrack.set(source, b);
    }
    return b;
  };
  const chapterRoutes = new Map<string, ChapterRoute>();
  const ofChapter = (source: string, chapter: string | null): ChapterRoute => {
    const k = JSON.stringify([source, chapter]);
    let r = chapterRoutes.get(k);
    if (r === undefined) {
      const book = ofBook(source);
      const title = chapter === null ? "" : bareChapter(chapter);
      if (book.track !== null) {
        const from = book.track;
        const taker = title === "" ? undefined : teaching.find((t) => t.chapters !== undefined && t.chapters.from.includes(from) && words(t.chapters.words, title));
        r = taker !== undefined
          ? { source, chapter, track: taker.id, why: 'the chapter title "' + title + '" names ' + taker.name.toLowerCase() }
          : { source, chapter, track: from, why: book.why };
      } else {
        const t = title === "" ? undefined : teaching.find((x) => words(x.books, title) || words(x.chapters?.words, title));
        r = t !== undefined ? { source, chapter, track: t.id, why: 'the chapter title "' + title + '" names ' + t.name.toLowerCase() } : { source, chapter, track: null, why: book.why + ", nor its chapter title" };
      }
      chapterRoutes.set(k, r);
    }
    return r;
  };
  const earlier = earlierTracks(tracks);
  // The most basic of some tracks: one every other is after; else the first in the list.
  const mostBasic = (ts: readonly string[]): string =>
    ts.find((t) => ts.every((u) => u === t || earlier.get(u)?.has(t) === true)) ?? [...ts].sort((a, b) => (rank.get(a) ?? 0) - (rank.get(b) ?? 0))[0]!;
  const track = new Map<string, string>();
  const place = new Map<string, Span>();
  const unplaced: string[] = [];
  const reasons = new Map<string, string>();
  const topics: Routed["held"] = [];
  for (const c of graph.concepts) {
    // A topic node has no book: the link votes below would put it in a teaching track and change that track's units.
    if (isTopicNode(c)) {
      topics.push({ concept: c.id, reason: TOPIC_HELD_REASON });
      continue;
    }
    const routes = c.spans.map((s) => ofChapter(s.source, s.chapter ?? null));
    const own = routes[0]?.track ?? null;
    const joined = joinedSources(graph, c);
    let chosen: string | null = null;
    if (own !== null) {
      // Only a span of a book joined by a same-as verdict may move it, and only to a more basic track.
      const basic = routes.flatMap((r) => (r.track !== null && r.track !== own && joined.has(r.source) && earlier.get(own)?.has(r.track) === true ? [r.track] : []));
      chosen = basic.length > 0 ? mostBasic([...new Set(basic)]) : own;
    } else {
      const fits = routes.flatMap((r) => (r.track !== null && joined.has(r.source) ? [r.track] : []));
      if (fits.length > 0) chosen = mostBasic([...new Set(fits)]);
    }
    if (chosen !== null) {
      track.set(c.id, chosen);
      const at = routes.findIndex((r) => r.track === chosen);
      place.set(c.id, c.spans[at >= 0 ? at : 0]!);
    } else {
      unplaced.push(c.id);
      reasons.set(c.id, routes.length === 0 ? "it has no place in any book" : routes.map((r) => r.why).join("; ") + ' (set a "track" for the book in course.json)');
    }
  }
  // The link structure places what the books could not: the track most of its links go to, when one leads.
  const held: Routed["held"] = [...topics];
  for (const id of unplaced) {
    const votes = new Map<string, number>();
    for (const e of graph.edges) {
      if (e.kind !== "prereq" && e.kind !== "uses") continue;
      const other = e.from === id ? e.to : e.to === id ? e.from : null;
      const t = other === null ? undefined : track.get(other);
      if (t !== undefined) votes.set(t, (votes.get(t) ?? 0) + 1);
    }
    const ranked = [...votes].sort((a, b) => b[1] - a[1] || (rank.get(a[0]) ?? 0) - (rank.get(b[0]) ?? 0));
    const best = ranked[0];
    if (best !== undefined && (ranked[1] === undefined || ranked[1][1] < best[1])) {
      track.set(id, best[0]);
      const span = graph.concepts.find((c) => c.id === id)?.spans[0];
      if (span !== undefined) place.set(id, span);
    }
    else held.push({ concept: id, reason: "no track fits: " + reasons.get(id)! });
  }
  const bookRank = new Map(graph.sources.map((s, i) => [s.id, i]));
  const seen = [...chapterRoutes.values()];
  const chapters = seen.map((r, i) => ({ r, i })).sort((a, b) => (bookRank.get(a.r.source) ?? 0) - (bookRank.get(b.r.source) ?? 0) || chapterNumber(a.r.chapter) - chapterNumber(b.r.chapter) || a.i - b.i).map((x) => x.r);
  return { track, place, chapters, held };
}

/** A small binary heap of numbers, smallest first. */
class MinHeap {
  private readonly a: number[] = [];
  get size(): number {
    return this.a.length;
  }
  push(x: number): void {
    const a = this.a;
    a.push(x);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p]! <= a[i]!) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): number {
    const a = this.a;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]! < a[m]!) m = l;
        if (r < a.length && a[r]! < a[m]!) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

/**
 * One teaching order of the whole graph: every concept after each concept it needs (karta's
 * prereq links), and otherwise in the order the books give them. Over every concept, so a need
 * that passes through another track still orders the concepts of one track. Concepts in a
 * prerequisite cycle (karta's checker refuses one, so this is a guard) and those after them are
 * left out and listed.
 */
export function teachingOrder(graph: Graph): { order: string[]; cyclic: string[] } {
  const index = new Map(graph.concepts.map((c, i) => [c.id, i]));
  const needs = new Map<number, number>();
  const opens = new Map<number, number[]>();
  for (const e of graph.edges) {
    if (e.kind !== "prereq") continue;
    const from = index.get(e.from);
    const to = index.get(e.to);
    if (from === undefined || to === undefined || from === to) continue;
    needs.set(to, (needs.get(to) ?? 0) + 1);
    const list = opens.get(from);
    if (list === undefined) opens.set(from, [to]);
    else list.push(to);
  }
  const heap = new MinHeap();
  graph.concepts.forEach((_, i) => {
    if ((needs.get(i) ?? 0) === 0) heap.push(i);
  });
  const order: string[] = [];
  while (heap.size > 0) {
    const i = heap.pop();
    order.push(graph.concepts[i]!.id);
    for (const j of opens.get(i) ?? []) {
      const left = needs.get(j)! - 1;
      needs.set(j, left);
      if (left === 0) heap.push(j);
    }
  }
  const done = new Set(order);
  return { order, cyclic: graph.concepts.map((c) => c.id).filter((id) => !done.has(id)) };
}
