// Problem sets' text read from his own copy at view time: the pointer, shareable, local-only, a file missing or changed. Written for this repository.
import { describe, expect, test } from "bun:test";
import { type Graph, simpleScheduler, type Source, toJson } from "karta";
import { courseFiles, parseProblemSet, type ProblemSet, setProblem, setUnits } from "lara-bok";
import { courseReader, createCourse, createCourseApi } from "./course.ts";
import { courseGraph, curriculum, memoryCourseFiles } from "./course-fixture.ts";
import { readSetEntries, setTextReader, shownFile, shownSetName, statementBlocks, withLocalStatements } from "./set-text.ts";
import { memoryTextFile } from "./test-fakes.ts";

const OLYMP_FILE = "../sets/olymp.md";
const PUZZLE_FILE = "../sets/pz.md";
const OLYMP_TEXT = [
  "# Practice Olympiad", "", "## 2001", "", "Problem 1", "", "Show that the square of an odd integer leaves remainder one on division by eight.", "",
  "Problem 2", "", "Find every prime p for which p squared plus two is prime.", "", "It is a short problem.", "", "## 2002", "", "Problem 1", "", "A frog jumps along a row of lily pads.", "",
].join("\n");
const PUZZLE_TEXT = ["# Pocket Puzzles", "", "1.--THE TWO CLOCKS.", "", "Two clocks start together at noon; one gains a minute an hour.", "", "2.--A QUEER COIN.", "", "A coin is tossed until it shows heads twice.", ""].join("\n");

const olympSource: Source = { id: "olymp", title: "Practice Olympiad problems", authors: ["Test"], licence: "unknown", redistributable: false };
const puzzleSource: Source = { id: "pz", title: "Pocket Puzzles", authors: ["Test"], licence: "public-domain", redistributable: true };
const olymp: ProblemSet = { source: olympSource, collection: "Practice Olympiad", kind: "olympiad", link: "https://example.org/olympiad", file: OLYMP_FILE, items: parseProblemSet(OLYMP_TEXT) };
const puzzles: ProblemSet = { source: puzzleSource, collection: "Pocket Puzzles", kind: "puzzle", link: "https://example.org/pz", file: PUZZLE_FILE, items: parseProblemSet(PUZZLE_TEXT) };

/** The fixture course with two sets, as lara-bok's pipeline writes it: problems from setProblem, fun units from setUnits. */
function setCourse(): { files: ReturnType<typeof memoryCourseFiles>; graph: Graph; ids: { o1: string; o2: string; o3: string; z1: string; z2: string } } {
  const base = courseGraph();
  const tie = (set: ProblemSet, i: number, concepts: string[]) => setProblem(set, set.items[i]!, concepts, 3);
  const o1 = tie(olymp, 0, []);
  const o2 = tie(olymp, 1, ["c/limit"]);
  const o3 = tie(olymp, 2, ["c/limit", "c/function"]);
  const z1 = tie(puzzles, 0, ["c/limit"]);
  const z2 = tie(puzzles, 1, []);
  const graph: Graph = { ...base, sources: [...base.sources, olympSource, puzzleSource], problems: [...base.problems, o1, o2, o3, z1, z2] };
  const fun = (id: string, name: string, kind: "olympiad" | "puzzle") => ({
    id, group: "fun", name, placement: [], empty: false,
    units: setUnits(graph, graph.problems.filter((p) => p.local?.set === (kind === "olympiad" ? "olymp" : "pz")), kind).map((u, n) => ({ id: "unit/" + id + "/" + (n + 1), title: u.title, concepts: [], readings: [], problems: u.problems, reviews: [], needsFrom: [], group: u.group, ties: u.ties })),
  });
  const plan = curriculum();
  plan.tracks = [...plan.tracks.filter((t: { group: string }) => t.group !== "fun"), fun("puzzles", "Puzzles", "puzzle"), fun("olympiad", "Olympiad problems", "olympiad")];
  const entry = (s: ProblemSet) => ({ file: s.file, format: "markdown", source: s.source, collection: s.collection, kind: s.kind, link: s.link });
  const games = {
    format: "lara-bok-games", version: 1,
    games: [
      { form: "daily-puzzle", id: "game/daily/1", day: 1, problem: z1.id, check: "rule" },
      { form: "olympiad-of-the-week", id: "game/olympiad/1", week: 1, problem: o2.id, hints: ["Think small.", "Try p equal to three.", "Look at remainders on division by three."], check: "person" },
    ],
  };
  const files = memoryCourseFiles({
    "course.json": JSON.stringify({ format: "lara-bok-course", version: 1, books: [{ file: "calc.md", source: base.sources[0] }], problemSets: [entry(olymp), entry(puzzles)] }),
    "books/calc.json": "{}",
    "course-graph.json": toJson(graph),
    "curriculum.json": JSON.stringify(plan),
    [courseFiles("").games]: JSON.stringify(games),
    [OLYMP_FILE]: OLYMP_TEXT,
    [PUZZLE_FILE]: PUZZLE_TEXT,
  });
  return { files, graph, ids: { o1: o1.id, o2: o2.id, o3: o3.id, z1: z1.id, z2: z2.id } };
}

function setup(files: ReturnType<typeof memoryCourseFiles>) {
  const course = createCourse({ built: courseReader(files), progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1_000_000, math: null });
  const api = createCourseApi(course);
  const get = async (path: string) => {
    const r = (await api.get(path))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  return { course, get };
}
const problemPath = (id: string) => "/api/course/problem/" + encodeURIComponent(id);

describe("the pointer", () => {
  test("a protected source's problem keeps its name and a pointer, never its text; a shareable one keeps its text and a pointer too", () => {
    const { graph, ids } = setCourse();
    const o2 = graph.problems.find((p) => p.id === ids.o2)!;
    expect(o2.statement).toEqual([{ kind: "text", text: "Practice Olympiad 2001, problem 2." }]);
    expect(o2.local).toEqual({ set: "olymp", key: "2001#2", file: OLYMP_FILE, line: 9 });
    expect(OLYMP_TEXT.split("\n")[o2.local!.line - 1]).toBe("Problem 2");
    expect(toJson(graph)).not.toContain("p squared plus two");
    const z1 = graph.problems.find((p) => p.id === ids.z1)!;
    expect(z1.local).toEqual({ set: "pz", key: "#1", file: PUZZLE_FILE, line: 3 });
    expect(JSON.stringify(z1.statement)).toContain("Two clocks start together");
  });

  test("course.json's sets are read with whether their text may be shared", () => {
    const entries = readSetEntries(JSON.parse(setCourse().files.files.get("course.json")!));
    expect([...entries.values()].map((e) => [e.id, e.kind, e.mayShare, e.file])).toEqual([["olymp", "olympiad", false, OLYMP_FILE], ["pz", "puzzle", true, PUZZLE_FILE]]);
    expect(shownFile(OLYMP_FILE)).toBe("sets/olymp.md");
  });
});

describe("the local lookup", () => {
  test("local-only: the statement is read from his copy, with where it came from; the row's title is its place", async () => {
    const { files, ids } = setCourse();
    const { get } = setup(files);
    const p = (await get(problemPath(ids.o2))).body.problem;
    expect(p.title).toBe("Practice Olympiad 2001 · Problem 2");
    expect(p.statement).toEqual([{ kind: "text", text: "Find every prime p for which p squared plus two is prime." }, { kind: "text", text: "It is a short problem." }]);
    expect(p.from).toEqual({ title: "Practice Olympiad problems", link: "https://example.org/olympiad", copy: "own", file: "sets/olymp.md" });
    // Nothing of it was written back into the course folder.
    for (const [name, text] of files.files) if (name !== OLYMP_FILE) expect(text).not.toContain("p squared plus two");
  });

  test("shareable: the text is the source's, marked shared; a puzzle's printed title follows its place", async () => {
    const { files, ids } = setCourse();
    const { get } = setup(files);
    const p = (await get(problemPath(ids.z1))).body.problem;
    expect(p.title).toBe("Pocket Puzzles · Problem 1: The two clocks");
    expect(p.statement).toEqual([{ kind: "text", text: "Two clocks start together at noon; one gains a minute an hour." }]);
    expect(p.from.copy).toBe("shared");
  });

  test("the file missing: no statement, and the file named; a shareable set falls back to the graph's text", async () => {
    const { files, ids } = setCourse();
    files.set(OLYMP_FILE, null);
    files.set(PUZZLE_FILE, null);
    const { get } = setup(files);
    const p = (await get(problemPath(ids.o2))).body.problem;
    expect(p.statement).toEqual([]);
    expect(p.from).toEqual({ title: "Practice Olympiad problems", link: "https://example.org/olympiad", copy: "missing", file: "sets/olymp.md" });
    expect(p.title).toBe("Practice Olympiad 2001 · Problem 2");
    const z = (await get(problemPath(ids.z1))).body.problem;
    expect(z.from.copy).toBe("shared");
    expect(JSON.stringify(z.statement)).toContain("Two clocks start together");
  });

  test("the file changed so it no longer holds the problem: said so, no statement", async () => {
    const { files, ids } = setCourse();
    files.set(OLYMP_FILE, OLYMP_TEXT.replace("Problem 2", "Problem 7"));
    const p = (await setup(files).get(problemPath(ids.o2))).body.problem;
    expect([p.from.copy, p.statement]).toEqual(["changed", []]);
  });

  test("each file is parsed once and again only when its stamp changes", async () => {
    const files = memoryCourseFiles({ [OLYMP_FILE]: OLYMP_TEXT });
    const read = setTextReader(files);
    const sets = readSetEntries(JSON.parse(setCourse().files.files.get("course.json")!));
    const first = await read(sets);
    expect(first.get("olymp")?.get("2001#2")?.statement).toContain("p squared plus two");
    expect(first.get("pz")).toBeNull();
    const reads = files.reads;
    await read(sets);
    expect(files.reads).toBe(reads);
    files.set(OLYMP_FILE, OLYMP_TEXT.replace("p squared plus two", "p cubed plus two"));
    expect((await read(sets)).get("olymp")?.get("2001#2")?.statement).toContain("p cubed plus two");
    expect(files.reads).toBe(reads + 1);
  });

  test("a set file outside plain text, or a path that is not a set file, is not read", async () => {
    const files = memoryCourseFiles({ "../sets/x.pdf": "binary", "/etc/passwd": "root" });
    const read = setTextReader(files);
    const entry = { id: "a", title: "A", collection: "A", kind: "olympiad" as const, link: null, mayShare: false };
    const out = await read(new Map([["a", { ...entry, file: "../sets/x.pdf", format: "pdf" }], ["b", { ...entry, id: "b", file: "/etc/passwd", format: "markdown" }]]));
    expect([out.get("a"), out.get("b"), files.reads]).toEqual([null, null, 0]);
  });

  test("statements keep their paragraphs", () => {
    expect(statementBlocks("One line\nwrapped.\n\n  Two.  ")).toEqual([{ kind: "text", text: "One line wrapped." }, { kind: "text", text: "Two." }]);
  });

  test("the tutor's graph in memory holds his copy's statements; the course folder's does not", async () => {
    const { files, graph, ids } = setCourse();
    const b = await courseReader(files)();
    const filled = withLocalStatements(b.graph!, b.sets, b.setTexts);
    expect(JSON.stringify(filled.problems.find((p) => p.id === ids.o2)!.statement)).toContain("p squared plus two");
    expect(filled.problems.find((p) => p.id === ids.z1)).toEqual(graph.problems.find((p) => p.id === ids.z1)!);
    expect(filled.problems.find((p) => p.id === "p/limit-1")).toEqual(graph.problems.find((p) => p.id === "p/limit-1")!);
    expect(files.files.get("course-graph.json")).not.toContain("p squared plus two");
  });
});

describe("set problems in the course's views", () => {
  test("the olympiad track: one unit per contest and year, grouped by contest, every problem in it, ties named", async () => {
    const { files, ids } = setCourse();
    const t = (await setup(files).get("/api/course/track/olympiad")).body.track;
    expect(t.units.map((u: any) => [u.title, u.group, u.problems.map((p: any) => p.title), (u.ties ?? []).map((c: any) => c.title)])).toEqual([
      ["Practice Olympiad 2001", "Practice Olympiad", ["Practice Olympiad 2001 · Problem 1", "Practice Olympiad 2001 · Problem 2"], ["Limit"]],
      ["Practice Olympiad 2002", "Practice Olympiad", ["Practice Olympiad 2002 · Problem 1"], ["Limit", "Function"]],
    ]);
    expect(t.units.flatMap((u: any) => u.problems.map((p: any) => p.id)).sort()).toEqual([ids.o1, ids.o2, ids.o3].sort());
    expect(t.units[0].problems[0].set).toBe("olympiad");
  });

  test("a concept lists the problems that use it, a set problem marked with its kind", async () => {
    const { files, ids } = setCourse();
    const c = (await setup(files).get("/api/course/concept/c%2Flimit")).body.concept;
    expect(c.problems.map((p: any) => [p.id, p.set ?? null])).toEqual([["p/limit-1", null], [ids.o2, "olympiad"], [ids.o3, "olympiad"], [ids.z1, "puzzle"]]);
  });

  test("the daily puzzle and the olympiad of the week show the real statement by the same lookup", async () => {
    const { files } = setCourse();
    const { get } = setup(files);
    const daily = (await get("/api/course/game/" + encodeURIComponent("game/daily/1"))).body.game;
    expect(daily.statement).toEqual([{ kind: "text", text: "Two clocks start together at noon; one gains a minute an hour." }]);
    expect(daily.from.copy).toBe("shared");
    const week = (await get("/api/course/game/" + encodeURIComponent("game/olympiad/1"))).body.game;
    expect(week.problem.title).toBe("Practice Olympiad 2001 · Problem 2");
    expect(week.statement[0].text).toBe("Find every prime p for which p squared plus two is prime.");
    expect(week.from).toMatchObject({ copy: "own", file: "sets/olymp.md" });
  });
});

test("a set is shown by its collection's name: no year range, credit or note from its title", () => {
  const cases: [string, string][] = [
    ["International Mathematical Olympiad problems, 1976-2026 (1997-2026 from LaTeX notes)", "International Mathematical Olympiad"],
    ["William Lowell Putnam Mathematical Competition problems, 1985-2026 (Kedlaya archive LaTeX)", "William Lowell Putnam Mathematical Competition"],
    ["Miklós Schweitzer Memorial Competition problems (English), 2000-2022", "Miklós Schweitzer Memorial Competition"],
    ["IMO Shortlist problems, 2006-2025 (official booklets; damaged years left out)", "IMO Shortlist"],
    ["CEMC Problem of the Week 2025-26, Problems A-E", "CEMC Problem of the Week"],
    ["Symbolic Logic (Book VIII, Sec. 9: soriteses)", "Symbolic Logic"],
    ["The Canterbury Puzzles, and Other Curious Problems", "The Canterbury Puzzles, and Other Curious Problems"],
    ["A Tangled Tale", "A Tangled Tale"],
    ["(only a note)", "(only a note)"],
  ];
  for (const [title, shown] of cases) expect([title, shownSetName(title)]).toEqual([title, shown]);
  for (const [, shown] of cases) expect(shown).not.toMatch(/\b(19|20)\d\d\b/u);
});
