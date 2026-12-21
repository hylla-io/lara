import { describe, expect, test } from "bun:test";
import { emptyGraph, type Graph, type Problem } from "karta";
import type { Curriculum } from "./curriculum.ts";
import type { Games } from "./games.ts";
import { formatUnits, gamesInGraph, refreshUnits, UNIT_PROBLEMS, workable } from "./units.ts";

// An invented course: two teaching units of one track, a fun unit, and the book problems of three concepts.
const span = (chapter = "Chapter 1. Sums") => ({ source: "book", chapter });
const concept = (id: string, title: string) => ({ id, title, kind: "definition" as const, one_line: title + ".", short: title + ".", deep: [], spans: [span()], evidence: "source" as const });
const free = { kind: "free" as const, value: "", check: { method: "person" as const } };
const p = (id: string, concepts: string[], o: Partial<Problem> = {}): Problem => ({ id, statement: [{ kind: "text", text: id }], concepts, difficulty: 2, answer: free, hints: [], solution: [], span: span(), ...o });
const worked = { answer: { kind: "number" as const, value: 1, check: { method: "tolerance" as const } } };

function graph(): Graph {
  const g = emptyGraph();
  g.sources = [{ id: "book", title: "Invented Sums", authors: ["A"], licence: "cc-by", redistributable: true }, { id: "set", title: "Invented Puzzles", authors: ["B"], licence: "cc-by", redistributable: true }];
  g.concepts = [concept("c/sum", "Telescoping sum"), concept("c/product", "Rearranged product"), concept("c/lone", "Lone idea")];
  g.problems = [
    p("p/figure", ["c/sum"], { ...worked, item: { ref: "m#1", kind: "exercise", label: "Exercise 1", where: "section 1.1", figure: true } }),
    p("p/bare", ["c/sum"]),
    ...Array.from({ length: 10 }, (_, i) => p("p/sum-" + i, ["c/sum"], worked)),
    p("p/both", ["c/sum", "c/product"], worked),
    p("p/puzzle", ["c/product"], { span: { source: "set" } }),
  ];
  g.lessons = [{ id: "unit/t/1", title: "Sums", one_line: "T, unit 1", steps: [] }];
  return g;
}
const curriculum = (): Curriculum => ({
  format: "lara-bok-curriculum", version: 1, reviews: { scheduler: "simple", daysPerUnit: 2 }, held: [],
  tracks: [
    { id: "t", group: "relearn", name: "T", placement: [], empty: false, units: [
      { id: "unit/t/1", title: "Sums", concepts: ["c/sum"], readings: [], problems: [], reviews: [], needsFrom: [] },
      { id: "unit/t/2", title: "Products", concepts: ["c/product"], readings: [], problems: [], reviews: [], needsFrom: [] },
      { id: "unit/t/3", title: "Alone", concepts: ["c/lone"], readings: [], problems: ["p/old"], reviews: [], needsFrom: [] },
    ] },
    { id: "fun", group: "fun", name: "Fun", placement: [], empty: false, units: [{ id: "unit/fun/1", title: "Puzzles", concepts: [], readings: [], problems: ["p/puzzle"], reviews: [], needsFrom: [] }] },
  ],
});
const tracks = [{ id: "t", group: "relearn" as const, name: "T", about: "", after: [] }, { id: "fun", group: "fun" as const, name: "Fun", about: "", after: [], sets: ["puzzle" as const] }];

describe("refreshUnits: each teaching unit lists its concepts' problems again, by rule", () => {
  const r = refreshUnits(graph(), curriculum(), { books: new Set(["book"]), tracks });
  const units = r.curriculum.tracks[0]!.units;
  test("a problem goes to the unit of the last of its concepts; workable first, in the book's order, at most UNIT_PROBLEMS", () => {
    expect(units[0]!.problems).toEqual(Array.from({ length: UNIT_PROBLEMS }, (_, i) => "p/sum-" + i));
    expect(units[1]!.problems).toEqual(["p/both"]);
  });
  test("one figure the course does not hold, or nothing to check or read after, is worked last", () => {
    expect(workable(graph().problems[0]!)).toBe(false);
    expect(workable(graph().problems[1]!)).toBe(false);
    expect(workable(graph().problems[2]!)).toBe(true);
  });
  test("a unit none of whose concepts has a problem lists none, and the report names it; a fun track is as it was", () => {
    expect(units[2]!.problems).toEqual([]);
    expect(r.report.empty).toEqual(["unit/t/3"]);
    expect(r.curriculum.tracks[1]).toEqual(curriculum().tracks[1]!);
    expect(formatUnits(r.report, [])).toEqual([
      "Units of T: 2 of 3 list problems (before: 1), 9 problems listed.",
      "1 teaching units list none, as no problem is tied to their concepts or posed from a section that names them: unit/t/3.",
      "Games: every game's ids are in the graph.",
    ]);
  });
  test("the placement checks and the graph's lesson of each unit follow its problems", () => {
    expect(r.curriculum.tracks[0]!.placement).toEqual(["p/sum-0", "p/both"]);
    expect(r.graph.lessons[0]!.steps).toEqual([{ kind: "concept", concept: "c/sum" }, ...units[0]!.problems.map((problem) => ({ kind: "problem" as const, problem }))]);
  });
  test("run again on its own output, it changes nothing", () => {
    const again = refreshUnits(r.graph, r.curriculum, { books: new Set(["book"]), tracks });
    expect(again.changed).toBe(false);
    expect(again.curriculum).toBe(r.curriculum);
  });
  test("a unit with no problem of its own takes those of a book section that names its concepts", () => {
    const g = graph();
    g.problems.push(p("p/lone-section", ["c/sum"], { ...worked, item: { ref: "m#9", kind: "exercise", label: "Exercise 9", where: "section 1.4" } }));
    const out = refreshUnits(g, curriculum(), {
      books: new Set(["book"]), tracks,
      sections: { ofConcept: new Map([["c/lone", new Set(["book#1.4"])]]), ofProblem: (x) => (x.item?.where === "section 1.4" ? "book#1.4" : undefined), inChapter: new Map() },
    });
    expect(out.curriculum.tracks[0]!.units[2]!.problems).toEqual(["p/lone-section"]);
    expect(out.report.empty).toEqual([]);
  });
});

describe("gamesInGraph: the games keep only what the graph holds", () => {
  test("a game whose problem is gone is left out and named", () => {
    const games: Games = { format: "lara-bok-games", version: 1, games: [
      { form: "daily-puzzle", id: "g/1", day: 1, problem: "p/puzzle", check: "rule" },
      { form: "daily-puzzle", id: "g/2", day: 2, problem: "p/gone", check: "rule" },
    ] };
    const r = gamesInGraph(games, graph());
    expect(r.dropped).toEqual(["g/2"]);
    expect(r.games.games.map((g) => g.id)).toEqual(["g/1"]);
    expect(gamesInGraph({ ...games, games: games.games.slice(0, 1) }, graph()).dropped).toEqual([]);
  });
});
