/**
 * The units' problems made fresh from the graph as it is now, by rule, with no model and no call.
 * The curriculum (stage D) chose each unit's problems from the graph of its day; a later pass that
 * poses or adds problems (openstax-problems) leaves the units listing the old ones. This keeps every
 * unit, its title, concepts, readings and reviews as stage D made them, and gives each teaching unit
 * the problems of its concepts again:
 *
 * - a book problem belongs to the unit where the last of its concepts is taught, in the track whose
 *   earlier tracks teach the rest (as stage D places it);
 * - a unit lists at most UNIT_PROBLEMS: the workable first (the book's answer or solution or a hint,
 *   and no figure the course does not hold), then in the book's order; every other problem stays on
 *   its concepts' pages;
 * - a unit no problem belongs to takes those tied to any of its concepts, in the same order; with
 *   none, the problems posed from the book's sections whose titles name one of its concepts
 *   (sections, from the course pass: "Antiderivatives" for the concept Antiderivative); with none,
 *   those of the one section of its concepts' chapters whose title shares the most words with the
 *   unit's title and its concepts' names (the book's first of equals, one word at least); with
 *   none, the problems of its concepts' chapters whose own words name one of its concepts in full;
 * - the placement checks, and the graph's lessons (one a unit), follow the units.
 *
 * A fun track (puzzles, olympiad problems) is left as it is. Run again, it changes nothing.
 */
import type { Graph, Lesson, Problem } from "karta";
import { type Curriculum, LEARNER_TRACKS, placementProbes, type TrackSpec } from "./curriculum.ts";
import type { Games } from "./games.ts";
import { linkWords, titleWords } from "../openstax/book-problems.ts";

/** Problems a unit lists at most. */
export const UNIT_PROBLEMS = 8;

export interface UnitsOptions {
  /** The sources whose problems are book problems (not a problem set's). */
  books: ReadonlySet<string>;
  /** A problem's place in its book, smaller first: the item's index in its items file. */
  bookOrder?: ReadonlyMap<string, number>;
  tracks?: readonly TrackSpec[];
  cap?: number;
  /** The book sections that name a concept ("<source>#<section>"), and the section a problem was posed from. */
  /** The sections of a book's chapter ("<source>#<chapter number>"), for a unit that finds no other problem. */
  sections?: { ofConcept: ReadonlyMap<string, ReadonlySet<string>>; ofProblem: (p: Problem) => string | undefined; inChapter: ReadonlyMap<string, readonly { key: string; title: string }[]> };
}

export interface UnitsReport {
  /** By track: units, those listing problems now, and those listing problems before. */
  tracks: { id: string; name: string; units: number; withProblems: number; before: number; problems: number; byConcepts: number; bySections: number }[];
  /** Units of a teaching track that still list no problem: none of their concepts has one. */
  empty: string[];
}

/** Whether a learner can work a problem here: the book's answer, solution or a hint, and no figure the course does not hold. */
export const workable = (p: Problem): boolean =>
  p.item?.figure !== true && (p.answer.kind === "number" || p.answer.kind === "expr" || p.answer.kind === "choice" || p.solution.length > 0 || p.hints.length > 0 || (p.answer.kind === "free" && p.answer.value !== ""));

export function refreshUnits(graph: Graph, curriculum: Curriculum, o: UnitsOptions): { curriculum: Curriculum; graph: Graph; report: UnitsReport; changed: boolean } {
  const specs = o.tracks ?? LEARNER_TRACKS;
  const cap = o.cap ?? UNIT_PROBLEMS;
  const teaching = curriculum.tracks.filter((t) => specs.find((s) => s.id === t.id)?.sets === undefined);
  const trackOf = new Map<string, string>();
  const unitOf = new Map<string, number>();
  for (const t of teaching) t.units.forEach((u, k) => u.concepts.forEach((c) => (trackOf.set(c, t.id), unitOf.set(c, k))));
  const before = (id: string, seen = new Set<string>()): Set<string> => {
    for (const a of specs.find((t) => t.id === id)?.after ?? []) if (!seen.has(a)) (seen.add(a), before(a, seen));
    return seen;
  };
  const sourceRank = new Map(graph.sources.map((s, i) => [s.id, i]));
  const graphAt = new Map(graph.problems.map((p, i) => [p.id, i]));
  const order = (a: Problem, b: Problem): number =>
    Number(!workable(a)) - Number(!workable(b))
    || (sourceRank.get(a.span?.source ?? "") ?? 1e9) - (sourceRank.get(b.span?.source ?? "") ?? 1e9)
    || (o.bookOrder?.get(a.id) ?? 1e9) - (o.bookOrder?.get(b.id) ?? 1e9)
    || graphAt.get(a.id)! - graphAt.get(b.id)!;
  const book = graph.problems.filter((p) => o.books.has(p.span?.source ?? "") && p.concepts.length > 0);
  const at = new Map<string, Problem[]>();
  const byConcept = new Map<string, Problem[]>();
  const bySection = new Map<string, Problem[]>();
  for (const p of graph.problems) {
    const s = o.sections?.ofProblem(p);
    if (s !== undefined && o.books.has(p.span?.source ?? "")) bySection.set(s, [...(bySection.get(s) ?? []), p]);
  }
  for (const p of book) {
    for (const c of new Set(p.concepts)) byConcept.set(c, [...(byConcept.get(c) ?? []), p]);
    const ts = p.concepts.map((c) => trackOf.get(c) ?? null);
    if (ts.some((t) => t === null)) continue;
    const home = [...new Set(ts as string[])].find((t) => ts.every((x) => x === t || before(t).has(x!)));
    if (home === undefined) continue;
    const k = Math.max(...p.concepts.filter((_, i) => ts[i] === home).map((c) => unitOf.get(c) ?? 0));
    const key = home + "#" + k;
    at.set(key, [...(at.get(key) ?? []), p]);
  }
  /**
   * The section of the unit's concepts' chapters, among those with problems, whose title shares the most words with
   * the unit's title (each worth ten) and its concepts' names (each worth one); the book's first of equals.
   */
  const conceptOf = new Map(graph.concepts.map((c) => [c.id, c]));
  const nearestSection = (title: string, concepts: readonly string[], inChapter: ReadonlyMap<string, readonly { key: string; title: string }[]>): string | undefined => {
    const chapters = new Set(concepts.flatMap((c) => (conceptOf.get(c)?.spans ?? []).flatMap((s) => {
      const m = /Chapter\s+(\d+)/iu.exec(s.chapter ?? "");
      return m !== null && o.books.has(s.source) ? [s.source + "#" + m[1]] : [];
    })));
    const own = linkWords(title);
    const names = linkWords(concepts.map((c) => conceptOf.get(c)?.title ?? "").join(" "));
    const scored = [...chapters].flatMap((k) => inChapter.get(k) ?? []).filter((s) => (bySection.get(s.key)?.length ?? 0) > 0)
      .map((s, i) => ({ key: s.key, i, n: [...linkWords(s.title)].reduce((n, w) => n + (own.has(w) ? 10 : 0) + (names.has(w) ? 1 : 0), 0) }))
      .sort((a, b) => b.n - a.n || a.i - b.i);
    return scored[0] !== undefined && scored[0].n > 0 ? scored[0].key : undefined;
  };
  /** The book problems of the concepts' chapters whose own words name one of the concepts in full ("level curve"). */
  const chapterKey = (source: string, chapter: string | undefined): string | undefined => {
    const m = /Chapter\s+(\d+)/iu.exec(chapter ?? "");
    return m !== null ? source + "#" + m[1] : undefined;
  };
  const naming = (concepts: readonly string[]): Problem[] => {
    const chapters = new Set(concepts.flatMap((c) => (conceptOf.get(c)?.spans ?? []).flatMap((s) => (o.books.has(s.source) ? [chapterKey(s.source, s.chapter) ?? ""] : []))));
    const names = concepts.map((c) => conceptOf.get(c)?.title ?? "").filter((t) => linkWords(t).size > 0).map(titleWords);
    return graph.problems.filter((p) => {
      if (p.span === undefined || !chapters.has(chapterKey(p.span.source, p.span.chapter) ?? "")) return false;
      const words = titleWords(p.statement.map((b) => (b.kind === "text" ? b.text : "")).join(" "));
      return names.some((n) => [...n].every((w) => words.has(w)));
    });
  };
  const report: UnitsReport = { tracks: [], empty: [] };
  const tracks = curriculum.tracks.map((t) => {
    if (!teaching.includes(t)) return t;
    let byConcepts = 0;
    let bySections = 0;
    const units = t.units.map((u, k) => {
      let mine = at.get(t.id + "#" + k) ?? [];
      if (mine.length === 0 && u.concepts.length > 0) {
        const seen = new Set<string>();
        mine = u.concepts.flatMap((c) => byConcept.get(c) ?? []).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
        if (mine.length > 0) byConcepts++;
      }
      if (mine.length === 0 && u.concepts.length > 0 && o.sections !== undefined) {
        const secs = [...new Set(u.concepts.flatMap((c) => [...(o.sections!.ofConcept.get(c) ?? [])]))];
        mine = secs.flatMap((s) => bySection.get(s) ?? []);
        if (mine.length === 0) {
          const near = nearestSection(u.title, u.concepts, o.sections.inChapter);
          if (near !== undefined) mine = bySection.get(near) ?? [];
        }
        if (mine.length === 0) mine = naming(u.concepts);
        if (mine.length > 0) bySections++;
      }
      const problems = [...mine].sort(order).slice(0, cap).map((p) => p.id);
      if (problems.length === 0 && u.concepts.length > 0) report.empty.push(u.id);
      return { ...u, problems };
    });
    report.tracks.push({
      id: t.id, name: t.name, units: units.length, withProblems: units.filter((u) => u.problems.length > 0).length, before: t.units.filter((u) => u.problems.length > 0).length,
      problems: units.reduce((n, u) => n + u.problems.length, 0), byConcepts, bySections,
    });
    return { ...t, units, placement: placementProbes(graph, units) };
  });
  const next: Curriculum = { ...curriculum, tracks };
  const unitIds = new Map(tracks.flatMap((t) => t.units.map((u) => [u.id, u] as const)));
  const lessons: Lesson[] = graph.lessons.map((l) => {
    const u = unitIds.get(l.id);
    if (u === undefined) return l;
    return { ...l, steps: [...u.concepts.map((c) => ({ kind: "concept" as const, concept: c })), ...u.problems.map((p) => ({ kind: "problem" as const, problem: p }))] };
  });
  const changedCurriculum = JSON.stringify(next) !== JSON.stringify(curriculum);
  const changedLessons = JSON.stringify(lessons) !== JSON.stringify(graph.lessons);
  return { curriculum: changedCurriculum ? next : curriculum, graph: changedLessons ? { ...graph, lessons } : graph, report, changed: changedCurriculum || changedLessons };
}

/** The games whose every problem and concept the graph still holds, and the ids of those that do not. */
export function gamesInGraph(games: Games, graph: Graph): { games: Games; dropped: string[] } {
  const concepts = new Set(graph.concepts.map((c) => c.id));
  const problems = new Set(graph.problems.map((p) => p.id));
  const holds = (g: Games["games"][number]): boolean => {
    switch (g.form) {
      case "what-does-this-need": return concepts.has(g.concept) && g.options.every((c) => concepts.has(c)) && g.answer.every((c) => concepts.has(c));
      case "spot-the-wrong-step": return concepts.has(g.concept);
      case "match-statement-to-name": return g.pairs.every((p) => concepts.has(p.concept));
      case "daily-puzzle": case "olympiad-of-the-week": return problems.has(g.problem);
    }
  };
  const kept = games.games.filter(holds);
  return { games: kept.length === games.games.length ? games : { ...games, games: kept }, dropped: games.games.filter((g) => !holds(g)).map((g) => g.id) };
}

/** The report in lines. */
export function formatUnits(r: UnitsReport, dropped: readonly string[]): string[] {
  const lines = r.tracks.map((t) => "Units of " + t.name + ": " + t.withProblems + " of " + t.units + " list problems (before: " + t.before + "), " + t.problems + " problems listed"
    + (t.byConcepts > 0 ? "; " + t.byConcepts + " take their concepts' problems as none is theirs alone" : "")
    + (t.bySections > 0 ? "; " + t.bySections + " take the problems of the book's section that names their concepts, as none is tied to them" : "") + ".");
  lines.push(r.empty.length === 0 ? "Every teaching unit lists problems." : r.empty.length + " teaching units list none, as no problem is tied to their concepts or posed from a section that names them: " + r.empty.slice(0, 12).join(", ") + (r.empty.length > 12 ? ", …" : "") + ".");
  lines.push(dropped.length === 0 ? "Games: every game's ids are in the graph." : "Games: " + dropped.length + " left out, their ids gone from the graph: " + dropped.slice(0, 8).join(", ") + ".");
  return lines;
}
