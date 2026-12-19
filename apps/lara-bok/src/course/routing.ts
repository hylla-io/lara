import type { Graph } from "karta";
import type { TrackSpec } from "./curriculum.ts";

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

/**
 * Every concept's track, by rule from where the books teach it. A book's track is the one
 * course.json names for it, else the first track whose book words match its title. A chapter
 * goes to another track only when that track takes chapters from the book's track and its words
 * match the chapter's title ("Trigonometric Functions" in a precalculus book goes to
 * trigonometry). A book no track fits sends each chapter by the chapter's own title. A concept
 * taught in several books (a join) goes to the first of their tracks in the track list, the most
 * basic. A concept with no place goes where most of its prerequisite and use links go. A fun
 * track (problem sets) takes no concept.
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
  const track = new Map<string, string>();
  const unplaced: string[] = [];
  const reasons = new Map<string, string>();
  for (const c of graph.concepts) {
    const routes = c.spans.map((s) => ofChapter(s.source, s.chapter ?? null));
    const fits = routes.flatMap((r) => (r.track !== null ? [r.track] : []));
    if (fits.length > 0) track.set(c.id, fits.reduce((a, b) => ((rank.get(b) ?? 0) < (rank.get(a) ?? 0) ? b : a)));
    else {
      unplaced.push(c.id);
      reasons.set(c.id, routes.length === 0 ? "it has no place in any book" : routes.map((r) => r.why).join("; ") + ' (set a "track" for the book in course.json)');
    }
  }
  // The link structure places what the books could not: the track most of its links go to, when one leads.
  const held: Routed["held"] = [];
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
    if (best !== undefined && (ranked[1] === undefined || ranked[1][1] < best[1])) track.set(id, best[0]);
    else held.push({ concept: id, reason: "no track fits: " + reasons.get(id)! });
  }
  const bookRank = new Map(graph.sources.map((s, i) => [s.id, i]));
  const seen = [...chapterRoutes.values()];
  const chapters = seen.map((r, i) => ({ r, i })).sort((a, b) => (bookRank.get(a.r.source) ?? 0) - (bookRank.get(b.r.source) ?? 0) || chapterNumber(a.r.chapter) - chapterNumber(b.r.chapter) || a.i - b.i).map((x) => x.r);
  return { track, chapters, held };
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
