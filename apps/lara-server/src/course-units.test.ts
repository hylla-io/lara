// Units sent closed and read on open, a contest year's note when his copy misses problems, and a statement his copy likely damaged: flagged on the page and cautioned in the tutor's graph. Written for this repository.
import { describe, expect, test } from "bun:test";
import { type Graph, simpleScheduler, type Source, toJson } from "karta";
import { courseFiles, parseProblemSet, type ProblemSet, setProblem, setUnits } from "lara-bok";
import { courseReader, createCourse, createCourseApi } from "./course.ts";
import { courseGraph, curriculum, memoryCourseFiles } from "./course-fixture.ts";
import { damagedCaution, localStatementsGraph } from "./set-text.ts";
import { memoryTextFile } from "./test-fakes.ts";

const FILE = "../sets/made-up.md";
// A made-up olympiad: 2001 is whole (six problems); 2002 holds only problems 2 and 6, and problem 6 lost its exponents.
const TEXT = [
  "# Made-up Olympiad", "", "## 2001",
  ...[1, 2, 3, 4, 5, 6].flatMap((n) => ["", "Problem " + n, "", "Show that statement number " + n + " of the first year holds."]),
  "", "## 2002", "", "Problem 2", "", "Find every whole number that is its own double.", "",
  "Problem 6", "", "Show that the numbers 12 , 22 , 32 , . . . , 502 can be split into two groups with equal sums.", "",
].join("\n");
const source: Source = { id: "made-up", title: "Made-up Olympiad problems", authors: ["Test"], licence: "unknown", redistributable: false };
const set: ProblemSet = { source, collection: "Made-up Olympiad", kind: "olympiad", link: "https://example.org/made-up", file: FILE, items: parseProblemSet(TEXT) };

function setCourse() {
  const base = courseGraph();
  const problems = set.items.map((it) => setProblem(set, it, [], 3));
  const graph: Graph = { ...base, sources: [...base.sources, source], problems: [...base.problems, ...problems] };
  const plan = curriculum();
  const units = setUnits(graph, problems, "olympiad").map((u, n) => ({ id: "unit/olympiad/" + (n + 1), title: u.title, concepts: [], readings: [], problems: u.problems, reviews: [], needsFrom: [], group: u.group, ties: u.ties }));
  plan.tracks = [...plan.tracks, { id: "olympiad", group: "fun", name: "Olympiad problems", placement: [], empty: false, units } as never];
  const files = memoryCourseFiles({
    "course.json": JSON.stringify({ format: "lara-bok-course", version: 1, books: [{ file: "calc.md", source: base.sources[0] }], problemSets: [{ file: FILE, format: "markdown", source, collection: set.collection, kind: "olympiad", link: set.link }] }),
    "books/calc.json": "{}",
    "course-graph.json": toJson(graph),
    "curriculum.json": JSON.stringify(plan),
    [courseFiles("").games]: JSON.stringify({ format: "lara-bok-games", version: 1, games: [] }),
    [FILE]: TEXT,
  });
  return { files, problems, units };
}

function setup(files: ReturnType<typeof memoryCourseFiles>, unitsInlineBytes?: number) {
  const built = courseReader(files);
  const course = createCourse({ built, progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1_000_000, math: null, ...(unitsInlineBytes !== undefined ? { unitsInlineBytes } : {}) });
  const api = createCourseApi(course);
  const get = async (path: string) => {
    const r = (await api.get(path))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  return { built, course, get };
}

describe("units sent closed", () => {
  test("a small track sends its units whole, with counts, the Continue target and its kind of grouping", async () => {
    const { files, problems } = setCourse();
    const { get } = setup(files);
    const t = (await get("/api/course/track/olympiad")).body.track;
    expect(t.units.map((u: any) => [u.title, u.count, u.done, u.problems.length])).toEqual([["Made-up Olympiad 2001", 6, 0, 6], ["Made-up Olympiad 2002", 2, 0, 2]]);
    expect(t.totals).toEqual({ concepts: 0, mastered: 0, problems: 8, done: 0 });
    expect(t.next).toEqual({ kind: "problem", id: problems[0]!.id, title: "Made-up Olympiad 2001 · Problem 1" });
    expect(t.contest).toBe(true);
    const teaching = (await get("/api/course/track/calculus-1")).body.track;
    expect(teaching.next.kind).toBe("concept");
    expect("contest" in teaching).toBe(false);
  });

  test("past the size limit every unit is closed (no rows), and a unit's rows are read on open; an unknown unit is not found", async () => {
    const { files, units } = setCourse();
    const { get } = setup(files, 10);
    const t = (await get("/api/course/track/olympiad")).body.track;
    for (const u of t.units) {
      expect(Object.keys(u).sort()).toEqual(["concepts", "count", "done", "group", "id", "title"]);
    }
    expect(t.next.title).toBe("Made-up Olympiad 2001 · Problem 1");
    const open = await get("/api/course/unit/olympiad/" + encodeURIComponent(units[1]!.id));
    expect(open.status).toBe(200);
    expect(open.body.unit.problems.map((p: any) => p.title)).toEqual(["Made-up Olympiad 2002 · Problem 2", "Made-up Olympiad 2002 · Problem 6"]);
    expect(open.body.unit.readings).toEqual([]);
    expect((await get("/api/course/unit/olympiad/unit%2Fnone")).status).toBe(404);
    expect((await get("/api/course/unit/nowhere/" + encodeURIComponent(units[0]!.id))).status).toBe(404);
    expect((await get("/api/course/unit/olympiad")).status).toBe(404);
  });
});

describe("his copy: missing problems and damaged statements", () => {
  test("a year missing problems says how many of the usual are in his copy; a whole year says nothing", async () => {
    const { files, units } = setCourse();
    const { get } = setup(files);
    const t = (await get("/api/course/track/olympiad")).body.track;
    expect(t.units[0].copyNote).toBeUndefined();
    expect(t.units[1].copyNote).toBe("2 of 6 problems are in your copy.");
    const closed = setup(files, 10);
    expect((await closed.get("/api/course/unit/olympiad/" + encodeURIComponent(units[1]!.id))).body.unit.copyNote).toBe("2 of 6 problems are in your copy.");
    expect("copyNote" in (await closed.get("/api/course/unit/olympiad/" + encodeURIComponent(units[0]!.id))).body.unit).toBe(false);
  });

  test("a statement that lost its exponents is flagged for the page; a clean one is not", async () => {
    const { files, problems } = setCourse();
    const { get } = setup(files);
    const damaged = (await get("/api/course/problem/" + encodeURIComponent(problems[7]!.id))).body.problem;
    expect(damaged.from).toMatchObject({ copy: "own", damaged: true, link: "https://example.org/made-up" });
    const clean = (await get("/api/course/problem/" + encodeURIComponent(problems[6]!.id))).body.problem;
    expect("damaged" in clean.from).toBe(false);
    // Its place, for the trail: the track and the contest-year unit that hold it.
    expect(damaged.place).toEqual({ track: "olympiad", trackName: "Olympiad problems", unit: 1, unitTitle: "Made-up Olympiad 2002" });
  });

  test("the tutor's graph carries the caution after a damaged statement, so it does not teach from wrong numbers", async () => {
    const { files, problems } = setCourse();
    const { built } = setup(files);
    const graph = localStatementsGraph()(await built())!;
    const text = (id: string) => graph.problems.find((p) => p.id === id)!.statement.map((b) => (b as { text: string }).text);
    expect(text(problems[7]!.id).at(-1)).toBe(damagedCaution("https://example.org/made-up"));
    expect(text(problems[7]!.id)[0]).toContain("12 , 22 , 32");
    expect(text(problems[6]!.id).some((t) => t.startsWith("Caution"))).toBe(false);
    expect(damagedCaution(null)).not.toContain("http");
  });
});
