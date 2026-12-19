// Stage D in bounded calls: every concept placed once, in an order that respects its needs, whatever the model answers.
import { describe, expect, test } from "bun:test";
import { checkGraph, emptyGraph, type Graph, type Source } from "karta";
import { fakeModel, ModelError, type Request, type Response } from "uttag";
import { memoryStore } from "../state.ts";
import { answering, json, partConcepts, unitsAnswer } from "./course.test-support.ts";
import { joinCount, stageDCount } from "./counts.ts";
import {
  splitUnrelatedBooks, type Curriculum, curriculumLayout, LEARNER_TRACKS, MAX_UNIT_CONCEPTS, MAX_UNIT_PROBLEMS, placementFaults, planCurriculum, readUnits, repairUnits, setUnits, type TrackSpec, unitTies,
} from "./curriculum.ts";
import { CANDIDATES_PER_SMALLER_CONCEPT, coursePlan } from "./plan.ts";
import { routeConcepts, teachingOrder } from "./routing.ts";

const source = (id: string, title: string): Source => ({ id, title, authors: ["Test Fixture"], licence: "public-domain", redistributable: true });
const concept = (id: string, chapter: string, section = "1.1 A section") => ({
  id, title: "Idea " + id.split("/")[1], kind: "definition" as const, one_line: "A made-up idea for the test.", short: "", deep: [],
  spans: [{ source: id.split("/")[0]!, chapter, section }], evidence: "source" as const,
});
const prereq = (from: string, to: string) => ({ from, to, kind: "prereq" as const, assertedBy: [{ by: "agent" as const, id: "t" }] });
const problem = (id: string, concepts: string[], difficulty = 2) => ({
  id, statement: [{ kind: "text" as const, text: "Show it." }], concepts, difficulty, answer: { kind: "free" as const, value: "", check: { method: "person" as const } }, hints: [], solution: [],
});

/** A small random but repeatable sequence, so the big graph is the same every run. */
function lcg(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

/**
 * Two books of n concepts each in chapters of 20, every concept needing up to two earlier ones
 * of its book, and the second book's concepts sometimes needing the first's; problems on pairs.
 */
function bigGraph(n: number): Graph {
  const rnd = lcg(7);
  const books = [source("pre", "Precalculus Notes"), source("cal", "Calculus Volume 1")];
  const concepts = books.flatMap((b) => Array.from({ length: n }, (_, i) => concept(b.id + "/c" + i, "Chapter " + (Math.floor(i / 20) + 1) + ". Part " + (Math.floor(i / 20) + 1), (Math.floor(i / 20) + 1) + "." + (Math.floor(i / 7) % 3 + 1) + " Section")));
  const edges = [];
  for (const b of books)
    for (let i = 1; i < n; i++) for (let k = 0; k < 2; k++) if (rnd() < 0.6) edges.push(prereq(b.id + "/c" + Math.floor(rnd() * i), b.id + "/c" + i));
  for (let i = 0; i < n; i += 9) edges.push(prereq("pre/c" + Math.floor(rnd() * n), "cal/c" + i));
  const seen = new Set<string>();
  const unique = edges.filter((e) => (seen.has(e.from + ">" + e.to) ? false : (seen.add(e.from + ">" + e.to), true)));
  const problems = Array.from({ length: n }, (_, i) => problem("cal/p" + i, ["cal/c" + i, "pre/c" + Math.floor(rnd() * n)], 1 + (i % 5)));
  return { ...emptyGraph(), sources: books, concepts, edges: unique, problems };
}

function everyConceptOnce(g: Graph, cur: Curriculum): void {
  const placed = cur.tracks.flatMap((t) => t.units.flatMap((u) => u.concepts));
  expect(placed.length + cur.held.length).toBe(g.concepts.length);
  expect(new Set([...placed, ...cur.held.map((h) => h.concept)]).size).toBe(g.concepts.length);
  expect(placementFaults(g, cur)).toEqual([]);
  for (const t of cur.tracks) for (const u of t.units) expect(u.concepts.length).toBeLessThanOrEqual(MAX_UNIT_CONCEPTS);
}

const task = (r: Request): string => {
  const p = r.messages[0]!.parts[0]!;
  return p.type === "text" ? p.text : "";
};

describe("stage D's first pass, by rule", () => {
  const books = [source("pc", "Precalculus 2e"), source("cv", "Calculus Volume 1"), source("ba", "Basic Analysis I"), source("odd", "A Book of Many Things")];
  const g: Graph = {
    ...emptyGraph(), sources: books,
    concepts: [
      concept("pc/f", "Chapter 1. Functions"), concept("pc/sin", "Chapter 5. Trigonometric Functions"), concept("pc/lim", "Chapter 12. Introduction to Calculus"),
      concept("cv/d", "Chapter 3. Derivatives"), concept("ba/sup", "Chapter 1. Real Numbers"), concept("odd/m", "Chapter 2. Linear Algebra Basics"),
      concept("odd/x", "Chapter 1. Miscellany"), { ...concept("odd/y", "Chapter 1. Miscellany"), spans: [] },
      {
        ...concept("cv/f2", "Chapter 1. Functions and Graphs"), mergedFrom: ["cv/f2", "pc/f2"],
        spans: [{ source: "cv", chapter: "Chapter 1. Functions and Graphs", section: "1.1" }, { source: "pc", chapter: "Chapter 1. Functions", section: "1.1" }],
      },
      // Two spans but no same-as join: never pulled across.
      { ...concept("cv/f3", "Chapter 1. Functions and Graphs"), spans: [{ source: "cv", chapter: "Chapter 1. Functions and Graphs", section: "1.2" }, { source: "pc", chapter: "Chapter 1. Functions", section: "1.2" }] },
    ],
    edges: [prereq("cv/d", "odd/y")],
  };

  test("a book's track comes from its title, a chapter moves only to a track that takes it, a joined concept goes to the most basic track", () => {
    const r = routeConcepts(g, LEARNER_TRACKS);
    expect(Object.fromEntries(r.track)).toEqual({
      "pc/f": "precalculus", "pc/sin": "trigonometry", "pc/lim": "calculus-1", "cv/d": "calculus-1", "ba/sup": "real-analysis", "cv/f2": "precalculus", "cv/f3": "calculus-1",
      // A book no title names: a chapter whose title names a track goes there; a concept with no place follows its links.
      "odd/m": "linear-algebra", "odd/y": "calculus-1",
    });
    expect(r.held).toEqual([{ concept: "odd/x", reason: expect.stringContaining('no track fits: no track\'s words match the book\'s title "A Book of Many Things"') }]);
    expect(r.chapters.find((c) => c.chapter === "Chapter 5. Trigonometric Functions")?.why).toBe('the chapter title "Trigonometric Functions" names trigonometry');
    // A concept moved by its join is shown at its place in the book of its new track.
    expect(r.place.get("cv/f2")).toEqual({ source: "pc", chapter: "Chapter 1. Functions", section: "1.1" });
    expect(r.place.get("cv/f3")).toEqual({ source: "cv", chapter: "Chapter 1. Functions and Graphs", section: "1.2" });
  });

  test("a joined concept moves only to a more basic track by the after lists, never by list order: Calculus 3 does not take a differential-equations concept", () => {
    const de = source("dq", "Notes on Diffy Qs");
    const c3 = source("c3", "Calculus Volume 3");
    const c2 = source("c2", "Calculus Volume 2");
    const joined = (id: string, other: string, chapter: string) => ({
      ...concept(id, "Chapter 2. Higher-order linear ODEs"), mergedFrom: [id, other + "/x"],
      spans: [{ source: "dq", chapter: "Chapter 2. Higher-order linear ODEs", section: "2.6" }, { source: other, chapter }],
    });
    const h: Graph = {
      ...emptyGraph(), sources: [de, c3, c2],
      concepts: [
        joined("dq/transient-solution", "c3", "Chapter 7. Second-order differential equations"),
        joined("dq/separable-equation", "c2", "Chapter 4. Introduction to differential equations"),
        { ...joined("c3/harmonic-function", "dq", "Chapter 4. Fourier series"), spans: [{ source: "c3", chapter: "Chapter 6. Vector calculus" }, { source: "dq", chapter: "Chapter 4. Fourier series" }] },
      ],
      edges: [],
    };
    const r = routeConcepts(h, LEARNER_TRACKS);
    expect(Object.fromEntries(r.track)).toEqual({
      // Siblings after Calculus 2: each stays in its own book's track.
      "dq/transient-solution": "differential-equations", "c3/harmonic-function": "calculus-3",
      // Calculus 2 is an earlier track of differential equations, and the join is same-as: it moves.
      "dq/separable-equation": "calculus-2",
    });
    expect(r.place.get("dq/separable-equation")?.source).toBe("c2");
  });

  test("course.json's track for a book wins over its title", () => {
    expect(routeConcepts(g, LEARNER_TRACKS, new Map([["odd", "applied-mathematics"]])).track.get("odd/x")).toBe("applied-mathematics");
  });

  test("the teaching order puts every concept after what it needs, else in the books' order; a cycle is left out", () => {
    const h: Graph = { ...emptyGraph(), sources: [books[0]!], concepts: ["a", "b", "c", "d"].map((x) => concept("pc/" + x, "Chapter 1. Functions")), edges: [prereq("pc/d", "pc/a"), prereq("pc/c", "pc/b")] };
    expect(teachingOrder(h)).toEqual({ order: ["pc/c", "pc/b", "pc/d", "pc/a"], cyclic: [] });
    const loop: Graph = { ...h, edges: [prereq("pc/a", "pc/b"), prereq("pc/b", "pc/a"), prereq("pc/b", "pc/c")] };
    expect(teachingOrder(loop)).toEqual({ order: ["pc/d"], cyclic: ["pc/a", "pc/b", "pc/c"] });
  });

  test("each track is cut into parts of at most the bound, each part's needs pointing back inside it", () => {
    const big = bigGraph(300);
    const layout = curriculumLayout(big, LEARNER_TRACKS, { partConcepts: 100 });
    expect([...layout.byTrack.keys()]).toEqual(["precalculus", "calculus-1"]);
    for (const p of layout.parts) {
      expect(p.concepts.length).toBeLessThanOrEqual(100);
      p.needs.forEach((ns, i) => ns.forEach((k) => expect(k).toBeLessThan(i)));
    }
    expect(layout.parts.reduce((n, p) => n + p.concepts.length, 0)).toBe(600);
    // A cut falls at a change of chapter in a part's last third, so 300 concepts take three or four parts.
    expect(layout.parts.filter((p) => p.track === "precalculus").length).toBeGreaterThanOrEqual(3);
  });
});

describe("a part's answer: checked, and repaired by rule", () => {
  // 1 <- 2 <- 3, and 4 alone: concept i (0-based) needs i-1 for i = 1, 2.
  const part = { concepts: ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], needs: [[], [0], [1], [], [], [], [], [], [], []] };

  test("a dropped number, a duplicate, an unknown number and a concept before its need are repaired: each concept once, in a sound order", () => {
    const answer = [{ title: "First", concepts: [3, 1, 99, 1, 4, 5] }, { title: "Second", concepts: [6, 7, 8, 9, 10] }];
    const read = readUnits({ units: answer }, part);
    // 2 missing, 1 twice, 99 unknown; 3 before 2 is not counted while 2 is missing.
    expect(read).toEqual({ ok: true, value: answer, itemsAtFault: 3 });
    const units = repairUnits(10, part.needs, answer);
    const flat = units.flatMap((u) => u.concepts);
    expect(flat.sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const at = new Map(units.flatMap((u, k) => u.concepts.map((c, p) => [c, k * 100 + p] as const)));
    for (const [i, ns] of part.needs.entries()) for (const k of ns) expect(at.get(k)!).toBeLessThan(at.get(i)!);
    // The dropped concept 2 (number 2) goes just after the one before it in the teaching order.
    expect(units[0]!.concepts.slice(0, 3)).toEqual([0, 1, 2]);
  });

  test("too many faults: refused with every fault, to be asked again", () => {
    const r = readUnits({ units: [{ title: "All", concepts: [1, 1, 1, 1, 1] }] }, part);
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.faults).toContain("10 is missing");
  });

  test("a unit too long is cut in parts, each titled within six words", () => {
    const n = 30;
    const units = repairUnits(n, Array.from({ length: n }, () => []), [{ title: "A very long title for one unit", concepts: Array.from({ length: n }, (_, i) => i + 1) }]);
    expect(units.map((u) => u.concepts.length)).toEqual([10, 10, 10]);
    expect(units.map((u) => u.title)).toEqual(["A very long title (part 1)", "A very long title (part 2)", "A very long title (part 3)"]);
  });
});

describe("planCurriculum over a big graph", () => {
  const g = bigGraph(300);
  const sloppy = () => answering("sloppy-sonnet", (r) => {
    // Drops one number, gives one twice, swaps two, and adds one that is not there: few enough to keep.
    const units = unitsAnswer(task(r), 9).units;
    units[0]!.concepts.splice(0, 2, units[0]!.concepts[1]!, units[0]!.concepts[0]!);
    units[1]!.concepts.pop();
    units[2]!.concepts.push(units[2]!.concepts[0]!, 999);
    return json({ units });
  });

  test("every concept is placed exactly once, no concept before what it needs, one call per part, problems only after their concepts", async () => {
    const store = memoryStore();
    const model = sloppy();
    const r = await planCurriculum({ graph: g, model, store, calls: "j/curriculum.jsonl", setProblems: new Map(), partConcepts: 100 });
    const cur = r.curriculum!;
    everyConceptOnce(g, cur);
    expect(model.requests).toHaveLength(curriculumLayout(g, LEARNER_TRACKS, { partConcepts: 100 }).parts.length);
    expect(checkGraph(r.graph!)).toEqual([]);
    expect(r.held).toEqual([]);
    // Calculus needs precalculus: recorded on the unit, from a track it comes after.
    const cal = cur.tracks.find((t) => t.id === "calculus-1")!;
    expect(cal.units.flatMap((u) => u.needsFrom).every((x) => x.track === "precalculus")).toBe(true);
    expect(cal.units.some((u) => u.needsFrom.length > 0)).toBe(true);
    // A problem is listed only where every concept it names is taught by then, at most MAX_UNIT_PROBLEMS a unit.
    const order = new Map<string, number>();
    cur.tracks.forEach((t, ti) => t.units.forEach((u, ui) => u.concepts.forEach((c) => order.set(c, ti * 10_000 + ui))));
    for (const [ti, t] of cur.tracks.entries())
      for (const [ui, u] of t.units.entries()) {
        expect(u.problems.length).toBeLessThanOrEqual(MAX_UNIT_PROBLEMS);
        for (const pid of u.problems) for (const c of g.problems.find((p) => p.id === pid)!.concepts) expect(order.get(c)!).toBeLessThanOrEqual(ti * 10_000 + ui);
      }
    // Only tracks with content have units.
    expect(cur.tracks.filter((t) => !t.empty).map((t) => t.id)).toEqual(["precalculus", "calculus-1"]);
  });

  test("a part answered badly twice is grouped by rule and noted; every concept is still placed", async () => {
    const model = answering("bad-sonnet", () => json({ units: [{ title: "Nothing", concepts: [1] }] }));
    const r = await planCurriculum({ graph: g, model, store: memoryStore(), calls: "j/c.jsonl", setProblems: new Map(), partConcepts: 100 });
    const parts = curriculumLayout(g, LEARNER_TRACKS, { partConcepts: 100 }).parts.length;
    expect(model.requests).toHaveLength(2 * parts);
    expect(r.held).toHaveLength(parts);
    expect(r.held[0]!.faults[0]).toBe("grouped by section: the answer was refused twice");
    everyConceptOnce(g, r.curriculum!);
  });

  test("a stopped run goes on: answered parts are never asked again, a lost call only with retryLost", async () => {
    const store = memoryStore();
    const parts = curriculumLayout(g, LEARNER_TRACKS, { partConcepts: 100 }).parts.length;
    let n = 0;
    const breaks = answering("breaks", (r) => {
      if (++n === 3) throw new ModelError({ kind: "unreachable", message: "gone" });
      return json(unitsAnswer(task(r), 8));
    });
    await expect(planCurriculum({ graph: g, model: breaks, store, calls: "j/c.jsonl", setProblems: new Map(), partConcepts: 100 })).rejects.toThrow("gone");
    const counted = await stageDCount(store, "j/c.jsonl", g, "the test graph");
    // stageDCount uses the default part size; count with it below too.
    const again = answering("again", (r) => json(unitsAnswer(task(r), 8)));
    const r = await planCurriculum({ graph: g, model: again, store, calls: "j/c.jsonl", setProblems: new Map(), partConcepts: 100 });
    // The two answered parts replay; the lost one is grouped by rule until --retry-lost.
    expect(again.requests).toHaveLength(parts - 3);
    expect(r.held.map((h) => h.faults[0])).toEqual([expect.stringContaining("possibly paid and its answer lost")]);
    everyConceptOnce(g, r.curriculum!);
    const retry = answering("retry", (q) => json(unitsAnswer(task(q), 8)));
    const r2 = await planCurriculum({ graph: g, model: retry, store, calls: "j/c.jsonl", setProblems: new Map(), partConcepts: 100, retryLost: true });
    expect(retry.requests).toHaveLength(1);
    expect(r2.held).toEqual([]);
    const none = fakeModel([]);
    await planCurriculum({ graph: g, model: none, store, calls: "j/c.jsonl", setProblems: new Map(), partConcepts: 100 });
    expect(none.requests).toHaveLength(0);
    expect(counted.parts).toBeGreaterThan(0);
  });
});

describe("the plan counts stage D and stage C from what exists", () => {
  const g = bigGraph(300);

  test("stageDCount counts one call per part from the graph and leaves out parts the log answers", async () => {
    const store = memoryStore();
    const before = await stageDCount(store, "j/c.jsonl", g, "the test graph");
    const parts = curriculumLayout(g, LEARNER_TRACKS).parts.length;
    expect(before.parts).toBe(parts);
    expect(before.left).toHaveLength(parts);
    let n = 0;
    const two = answering("two", (r) => {
      if (++n > 2) throw new Error("stop here");
      return json(unitsAnswer(task(r), 8));
    });
    await expect(planCurriculum({ graph: g, model: two, store, calls: "j/c.jsonl", setProblems: new Map() })).rejects.toThrow("stop here");
    const after = await stageDCount(store, "j/c.jsonl", g, "the test graph");
    expect(after.answered).toBe(2);
    expect(after.left).toHaveLength(parts - 2);
    const plan = coursePlan({ books: [], sets: [] }, { stageD: after });
    const d = plan.find((c) => c.stage === "D")!;
    expect(d.calls).toBe(parts - 2);
    expect(d.worstCalls).toBe(2 * (parts - 2));
    expect(d.guess).toBeUndefined();
    expect(d.what).toContain("counted from the test graph: 600 concepts in 2 tracks; 2 answered in the call log");
  });

  test("without the graph the curriculum and the join are guesses, and say so", () => {
    const plan = coursePlan({ books: [{ source: source("pre", "Precalculus"), text: "# Chapter 1\n\nText.\n\n# Chapter 2\n\nMore." }, { source: source("cal", "Calculus"), text: "# Chapter 1\n\nText." }], sets: [] });
    expect(plan.find((c) => c.stage === "D")!.guess).toContain("a guess of");
    expect(plan.find((c) => c.stage === "C")!.what).toContain("a guess");
  });

  test("joinCount estimates from the library's real concept counts: pairs of books judged are done, the rest at the ratio, an unread book guessed", () => {
    const books = [source("a", "Book A"), source("b", "Book B"), source("c", "Book C")];
    const bookGraph = (s: Source, n: number): Graph => ({ ...emptyGraph(), sources: [s], concepts: Array.from({ length: n }, (_, i) => concept(s.id + "/x" + i, "Chapter 1. One")) });
    const decision = { id: "d", a: { book: "a", concept: "a/x0" }, b: { book: "b", concept: "b/x0" } };
    const library = { books: [{ source: books[0]!, graph: bookGraph(books[0]!, 300) }, { source: books[1]!, graph: bookGraph(books[1]!, 120) }], decisions: [] as unknown[] };
    const course = (n: number) => ({ books: books.slice(0, n).map((s) => ({ source: s, text: "" })), sets: [] });
    const fresh = joinCount(library as never, course(2), () => 0);
    expect(fresh.batches).toBe(Math.ceil((CANDIDATES_PER_SMALLER_CONCEPT * 120) / 6));
    expect(fresh.exact).toBe(false);
    expect(fresh.basis).toContain("an estimate: 0 of 1 pairs of books already judged");
    const judged = joinCount({ ...library, decisions: [decision] } as never, course(2), () => 0);
    expect(judged.batches).toBe(0);
    const grown = joinCount({ ...library, decisions: [decision] } as never, course(3), () => 50);
    expect(grown.batches).toBe(Math.ceil((CANDIDATES_PER_SMALLER_CONCEPT * 50 * 2) / 6));
    expect(grown.basis).toContain("(guessed for c, not read yet)");
  });
});

describe("fun tracks and tracks with no content", () => {
  test("set problems fill a fun track by rule with no call of their own; a track with no content is marked empty", async () => {
    const tracks: TrackSpec[] = LEARNER_TRACKS.filter((t) => t.id === "proof-writing" || t.id === "linear-algebra" || t.id === "puzzles");
    const g: Graph = {
      ...emptyGraph(), sources: [source("pf", "First Proofs"), source("pz", "Pocket Puzzles")], concepts: [concept("pf/a", "Chapter 1. Logic")],
      problems: Array.from({ length: 10 }, (_, i) => ({ ...problem("pz/" + i, ["pf/a"]), span: { source: "pz" } })),
    };
    const model = answering("sonnet", (r) => json(unitsAnswer(task(r), 8)));
    const r = await planCurriculum({ graph: g, model, store: memoryStore(), calls: "j/c.jsonl", tracks, setProblems: new Map(g.problems.map((p) => [p.id, "puzzle" as const])) });
    expect(model.requests).toHaveLength(1);
    expect(r.held).toEqual([]);
    expect(r.curriculum!.tracks.map((t) => [t.id, t.empty, t.units.map((u) => u.problems.length)])).toEqual([["proof-writing", false, [0]], ["linear-algebra", true, []], ["puzzles", false, [10]]]);
    // All ten share one tied concept: one topic unit named by it, in its book's group, the concept listed as its tie, none taught.
    expect(r.curriculum!.tracks[2]!.units[0]).toMatchObject({ title: "Idea a", group: "Pocket Puzzles", ties: ["pf/a"], concepts: [] });
  });
});

describe("fun units by rule (setUnits)", () => {
  type P = Graph["problems"][number];
  const setP = (src: string, chapter: string, n: number, concepts: string[] = [], heading?: string): P => ({
    ...problem(src + "/" + chapter.replace(/\s+/gu, "-") + "-" + n, ["x"]), concepts,
    span: { source: src, chapter, section: "Problem " + n }, local: { set: src, key: n + "", file: src + ".md", line: n, ...(heading !== undefined ? { heading } : {}) },
  });
  const g = (problems: P[], concepts = ["c/a", "c/b", "c/c"]): Graph => ({
    ...emptyGraph(), sources: [source("imo", "IMO problems"), source("put", "Putnam problems"), source("bk", "A Puzzle Book")], concepts: concepts.map((c) => concept(c, "Chapter 1")), problems,
  });

  test("olympiad: one unit per contest and year, contests in the course's order, years ascending, grouped by contest; untied problems too", () => {
    const ps = [setP("imo", "IMO 1977", 1, ["c/a"]), setP("imo", "IMO 1976", 1), setP("imo", "IMO 1976", 2, ["c/a", "c/b"]), setP("put", "Putnam 1990", 1, ["c/b"]), setP("put", "Putnam 1985", 3)];
    const units = setUnits(g(ps), ps, "olympiad");
    expect(units.map((u) => [u.group, u.title, u.problems.length, u.ties])).toEqual([
      ["IMO", "IMO 1976", 2, ["c/a", "c/b"]], ["IMO", "IMO 1977", 1, ["c/a"]], ["Putnam", "Putnam 1985", 1, []], ["Putnam", "Putnam 1990", 1, ["c/b"]],
    ]);
    expect(units.flatMap((u) => u.problems).sort()).toEqual(ps.map((p) => p.id).sort());
  });

  test("puzzles: by the book's own headings, cut into runs of ten", () => {
    const ps = [...Array.from({ length: 12 }, (_, i) => setP("bk", "A Puzzle Book", i + 1, [], "Money puzzles")), setP("bk", "A Puzzle Book", 13, ["c/a"], "Clock puzzles")];
    expect(setUnits(g(ps), ps, "puzzle").map((u) => [u.title, u.problems.length])).toEqual([["Money puzzles (1)", 10], ["Money puzzles (2)", 2], ["Clock puzzles", 1]]);
  });

  test("puzzles without headings: a topic of three or more is a unit named by its concept; the rest in runs of at most ten in the book's order", () => {
    const tied = [2, 5, 9].map((n) => setP("bk", "A Puzzle Book", n, ["c/b", "c/a"]));
    const untied = [1, 3, 4, 6, 7, 8, 10, 11, 12, 13, 14, 15].map((n) => setP("bk", "A Puzzle Book", n));
    const lone = setP("bk", "A Puzzle Book", 16, ["c/c"]);
    const ps = [...tied, ...untied, lone].sort((a, b) => a.local!.line - b.local!.line);
    const units = setUnits(g(ps, ["c/a", "c/b", "c/c"]), ps, "puzzle");
    // Units follow the place of their first problem; a lone topic goes with the runs.
    expect(units.map((u) => [u.title, u.problems.length, u.ties])).toEqual([
      ["Problems 1–13", 10, []], ["Idea b", 3, ["c/b", "c/a"]], ["Problems 14–16", 3, ["c/c"]],
    ]);
    // Every problem placed once: the sum of the units is the set.
    expect(units.reduce((n, u) => n + u.problems.length, 0)).toBe(ps.length);
    expect(new Set(units.flatMap((u) => u.problems)).size).toBe(ps.length);
  });

  test("a unit's ties: most often first, at most six", () => {
    const ps = Array.from({ length: 8 }, (_, i) => setP("bk", "A Puzzle Book", i + 1, ["c/" + i, ...(i < 3 ? ["c/z"] : [])]));
    expect(unitTies(ps)).toEqual(["c/z", "c/0", "c/1", "c/2", "c/3", "c/4"]);
  });
});

describe("the fake model's part messages", () => {
  test("list every concept once with what it needs by number", () => {
    const g = bigGraph(40);
    const p = curriculumLayout(g, LEARNER_TRACKS).parts[0]!;
    expect(partConcepts(p.message).map((c) => c.n)).toEqual(p.concepts.map((_, i) => i + 1));
    const r: Response = json(unitsAnswer(p.message, 5));
    expect(readUnits(r.json, p).ok).toBe(true);
  });
});


describe("units never mix unrelated books under one title", () => {
  const books = [source("c3", "Calculus Volume 3"), source("dq", "Notes on Diffy Qs")];
  const g: Graph = {
    ...emptyGraph(), sources: books,
    concepts: [
      concept("c3/parametric", "Chapter 1. Parametric Equations", "1.1 Parametric Equations"), concept("c3/arc", "Chapter 1. Parametric Equations", "1.2 Calculus of Parametric Curves"),
      concept("c3/eliminate", "Chapter 1. Parametric Equations", "1.1 Parametric Equations"),
      concept("dq/transient", "Chapter 2. Higher-order linear ODEs", "2.6.2 Damped forced motion"), concept("dq/linked", "Chapter 2. Higher-order linear ODEs", "2.1 Second order linear ODEs"),
    ],
    edges: [prereq("c3/parametric", "c3/arc"), { from: "dq/linked", to: "c3/arc", kind: "uses" as const, assertedBy: [{ by: "agent" as const, id: "t" }] }],
  };
  const part = { concepts: ["dq/transient", "c3/parametric", "c3/arc", "dq/linked", "c3/eliminate"] };

  test("a concept of another book with no link to the unit's main book goes to a unit of its own, titled by its section", () => {
    const out = splitUnrelatedBooks(g, part, [{ title: "Parametric curves and solution types", concepts: [0, 1, 2, 3, 4] }]);
    expect(out).toEqual([
      // Calculus 3 is the main book (three of five); dq/linked is used by c3/arc, so it stays; dq/transient has no link to the unit.
      { title: "Parametric curves and solution types", concepts: [1, 2, 3, 4] },
      { title: "Damped forced motion", concepts: [0] },
    ]);
  });

  test("a unit of one book, or whose other book is linked, is left as it is", () => {
    const one = [{ title: "Parametric curves", concepts: [1, 2] }];
    expect(splitUnrelatedBooks(g, part, one)).toEqual(one);
    const linked = [{ title: "Curves", concepts: [1, 2, 3] }];
    expect(splitUnrelatedBooks(g, part, linked)).toEqual(linked);
  });
});
