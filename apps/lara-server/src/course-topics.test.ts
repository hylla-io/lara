// A fun track's problems by topic: read with only the ids the graph holds, sent whole or as counts, a group read on open; a topic concept's page; a set problem's statement in the tutor's and the explainers' prompts. Written for this repository.
import { describe, expect, test } from "bun:test";
import { type Graph, simpleScheduler, type Source, toJson } from "karta";
import { courseFiles, parseProblemSet, type ProblemSet, setProblem, setUnits, topicLayout, withTopics } from "lara-bok";
import { fakeModel, type Request } from "uttag";
import { courseReader, createCourse, createCourseApi, readTopics } from "./course.ts";
import { courseGraph, curriculum, memoryCourseFiles } from "./course-fixture.ts";
import { createExplainersRoute, API_EXPLAINERS_MAKE } from "./explainers.ts";
import { localStatementsGraph } from "./set-text.ts";
import { memoryTextFile } from "./test-fakes.ts";
import { API_TUTOR_ASK, createTutorRoute, larareTutorMaker } from "./tutor-route.ts";

const OLYMP_FILE = "../sets/olymp.md";
const OLYMP_TEXT = [
  "# Practice Olympiad", "", "## 2001", "", "Problem 1", "", "Show that the square of an odd integer leaves remainder one on division by eight.", "",
  "Problem 2", "", "Find every prime p for which p squared plus two is prime.", "", "## 2002", "", "Problem 1", "", "A frog jumps along a row of lily pads.", "",
].join("\n");
const olympSource: Source = { id: "olymp", title: "Practice Olympiad problems", authors: ["Test"], licence: "unknown", redistributable: false };
const olymp: ProblemSet = { source: olympSource, collection: "Practice Olympiad", kind: "olympiad", link: "https://example.org/olymp", file: OLYMP_FILE, items: parseProblemSet(OLYMP_TEXT) };
const PARITY = "lara-topics/parity-argument";

/** The fixture course with a protected olympiad set, a topic node of lara-topics and the Olympiad track's topics as lara-bok writes them, with stale ids in them. */
function topicCourse(topics: unknown[] | null = null) {
  const base = courseGraph();
  const layout = topicLayout(base, [{
    slug: "parity-argument", title: "Parity argument", kind: "technique", gist: "Odd and even numbers decide many questions at once.",
    short: "Count the odd terms: a sum of an odd number of odd numbers is odd.", needs: [/^function$/iu],
  }]);
  const withTopic = withTopics(base, layout);
  const o1 = setProblem(olymp, olymp.items[0]!, [PARITY], 3);
  const o2 = setProblem(olymp, olymp.items[1]!, ["c/limit", PARITY], 3);
  const o3 = setProblem(olymp, olymp.items[2]!, [], 3);
  const graph: Graph = { ...withTopic, sources: [...withTopic.sources, olympSource], problems: [...withTopic.problems, o1, o2, o3] };
  const plan = curriculum();
  const units = setUnits(graph, [o1, o2, o3], "olympiad").map((u, n) => ({ id: "unit/olympiad/" + (n + 1), title: u.title, concepts: [], readings: [], problems: u.problems, reviews: [], needsFrom: [], group: u.group, ties: u.ties }));
  plan.tracks = [...plan.tracks, {
    id: "olympiad", group: "fun", name: "Olympiad problems", placement: [], empty: false, units,
    topics: topics ?? [
      { concept: "c/limit", problems: [o2.id], topic: false },
      { concept: PARITY, problems: [o1.id, "p/gone", o2.id], topic: true },
      { concept: "c/gone", problems: [o3.id], topic: true },
      { concept: "c/derivative", problems: ["p/gone"], topic: false },
    ],
    topicless: ["p/gone"],
  } as never];
  const files = memoryCourseFiles({
    "course.json": JSON.stringify({ format: "lara-bok-course", version: 1, books: [{ file: "calc.md", source: base.sources[0] }], problemSets: [{ file: OLYMP_FILE, format: "markdown", source: olympSource, collection: olymp.collection, kind: "olympiad", link: olymp.link }] }),
    "books/calc.json": "{}",
    "course-graph.json": toJson(graph),
    "curriculum.json": JSON.stringify(plan),
    [courseFiles("").games]: JSON.stringify({ format: "lara-bok-games", version: 1, games: [] }),
    [OLYMP_FILE]: OLYMP_TEXT,
  });
  return { files, graph, ids: { o1: o1.id, o2: o2.id, o3: o3.id } };
}

function setup(files: ReturnType<typeof memoryCourseFiles>, topicsInlineBytes?: number) {
  const built = courseReader(files);
  const course = createCourse({ built, progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1_000_000, math: null, ...(topicsInlineBytes !== undefined ? { topicsInlineBytes } : {}) });
  const api = createCourseApi(course);
  const get = async (path: string) => {
    const r = (await api.get(path))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  return { built, course, get };
}

describe("reading a fun track's topics", () => {
  test("only ids the graph holds: a stale problem goes, a group of an unknown concept goes and its problems join the topicless, an empty group goes; most problems first", () => {
    const concepts = new Set(["a", "b", "c"]);
    const problems = new Set(["p1", "p2", "p3", "p4"]);
    const read = readTopics(
      [
        { concept: "a", problems: ["p1"], topic: true },
        { concept: "b", problems: ["p1", "px", "p2", "p2"], topic: false },
        { concept: "gone", problems: ["p3", "p2"], topic: true },
        { concept: "c", problems: ["px"], topic: true },
        { concept: 7, problems: ["p1"] },
        "nonsense",
      ],
      ["p4", "px", "p1"],
      concepts, problems,
    );
    expect(read.topics).toEqual([
      { concept: "b", problems: ["p1", "p2"], topic: false },
      { concept: "a", problems: ["p1"], topic: true },
    ]);
    // p3 was only in the unknown group; p1 is grouped already, so it is not topicless twice.
    expect(read.topicless).toEqual(["p4", "p3"]);
    expect(readTopics(undefined, undefined, concepts, problems)).toEqual({ topics: [], topicless: [] });
  });

  test("the track answer carries the topics beside its units, each a named concept with its problems by place; a teaching track has none", async () => {
    const { files, ids } = topicCourse();
    const { get } = setup(files);
    const t = (await get("/api/course/track/olympiad")).body.track;
    expect(t.units.length).toBeGreaterThan(0);
    expect(t.topics).toEqual([
      { concept: { id: PARITY, title: "Parity argument" }, topic: true, count: 2, done: 0, problems: [
        { id: ids.o1, title: "Practice Olympiad 2001 · Problem 1", done: false, set: "olympiad" },
        { id: ids.o2, title: "Practice Olympiad 2001 · Problem 2", done: false, set: "olympiad" },
      ] },
      { concept: { id: "c/limit", title: "Limit" }, topic: false, count: 1, done: 0, problems: [{ id: ids.o2, title: "Practice Olympiad 2001 · Problem 2", done: false, set: "olympiad" }] },
    ]);
    expect(t.topicless).toEqual({ count: 1, done: 0, problems: [{ id: ids.o3, title: "Practice Olympiad 2002 · Problem 1", done: false, set: "olympiad" }] });
    const teaching = (await get("/api/course/track/calculus-1")).body.track;
    expect("topics" in teaching).toBe(false);
    expect("topicless" in teaching).toBe(false);
  });

  test("past the size limit the topics come as counts only, and a group's problems are read when it opens", async () => {
    const { files, ids } = topicCourse();
    const { get } = setup(files, 10);
    const t = (await get("/api/course/track/olympiad")).body.track;
    expect(t.topics.map((g: any) => [g.concept.id, g.count, "problems" in g])).toEqual([[PARITY, 2, false], ["c/limit", 1, false]]);
    expect(t.topicless).toEqual({ count: 1, done: 0 });
    const group = await get("/api/course/topic/olympiad/" + encodeURIComponent(PARITY));
    expect(group.status).toBe(200);
    expect(group.body).toEqual({ v: 1, ready: true, reason: null, problems: [
      { id: ids.o1, title: "Practice Olympiad 2001 · Problem 1", done: false, set: "olympiad" },
      { id: ids.o2, title: "Practice Olympiad 2001 · Problem 2", done: false, set: "olympiad" },
    ] });
    expect((await get("/api/course/topic/olympiad")).body.problems.map((p: any) => p.id)).toEqual([ids.o3]);
    for (const [path, why] of [
      ["/api/course/topic/olympiad/" + encodeURIComponent("c/gone"), "a group the graph dropped"],
      ["/api/course/topic/olympiad/c%2Fderivative", "a concept with no group"],
      ["/api/course/topic/calculus-1/c%2Flimit", "a teaching track"],
      ["/api/course/topic/nowhere", "an unknown track"],
      ["/api/course/topic/olympiad/a/b", "a nested path"],
      ["/api/course/topic/olympiad/%E0%A4%A", "an id that does not decode"],
      ["/api/course/topic/", "no track"],
    ] as const) expect([why, (await get(path)).status]).toEqual([why, 404]);
  });

  test("the real size: 62 topics over 4,134 problems are sent as counts, a few kilobytes, and each group reads alone", async () => {
    // Shaped as the real course: two fun tracks of 2,390 and 1,744 problems named by their place, 62 topics, a problem in one or two.
    const base = courseGraph();
    const topics = Array.from({ length: 62 }, (_, i) => ({ id: "lara-topics/topic-" + i, title: "Topic number " + i }));
    const graph: Graph = {
      ...base,
      concepts: [...base.concepts, ...topics.map((t) => ({ ...base.concepts[0]!, id: t.id, title: t.title }))],
      problems: [...base.problems, ...Array.from({ length: 4134 }, (_, i) => ({ ...base.problems[2]!, id: "p/set-" + i, concepts: [topics[i % 62]!.id], statement: [{ kind: "text" as const, text: "Big Olympiad " + (1950 + (i % 70)) + ", problem " + i + " of the set." }] }))],
    } as Graph;
    const plan = curriculum();
    const fun = (id: string, from: number, n: number) => {
      const ps = Array.from({ length: n }, (_, i) => "p/set-" + (from + i));
      return {
        id, group: "fun", name: id, placement: [], empty: false,
        units: Array.from({ length: Math.ceil(n / 8) }, (_, u) => ({ id: "unit/" + id + "/" + u, title: "Year " + u, concepts: [], readings: [], problems: ps.slice(u * 8, u * 8 + 8), reviews: [] })),
        topics: topics.map((t, k) => ({ concept: t.id, problems: ps.filter((_, i) => i % 62 === k || i % 97 === k), topic: true })),
        topicless: [],
      };
    };
    plan.tracks = [...plan.tracks, fun("puzzles-big", 0, 2390), fun("olympiad-big", 2390, 1744)] as never;
    const files = memoryCourseFiles({ "course.json": JSON.stringify({ format: "lara-bok-course", version: 1, books: [], problemSets: [] }), "course-graph.json": toJson(graph), "curriculum.json": JSON.stringify(plan) });
    const { get } = setup(files);
    for (const id of ["puzzles-big", "olympiad-big"]) {
      const t = (await get("/api/course/track/" + id)).body.track;
      const part = JSON.stringify({ topics: t.topics, topicless: t.topicless }).length;
      expect(t.topics.length).toBe(62);
      expect(t.topics.every((g: any) => !("problems" in g) && g.count > 0)).toBe(true);
      expect(part).toBeLessThan(10_000);
      const one = await get("/api/course/topic/" + id + "/" + encodeURIComponent(t.topics[0].concept.id));
      expect(one.body.problems.length).toBe(t.topics[0].count);
    }
  });
});

describe("a topic concept's page", () => {
  test("its gist and what it needs; the topics' own list is not one of his books; its problems are the olympiad's only", async () => {
    const { files, ids } = topicCourse();
    const c = (await setup(files).get("/api/course/concept/" + encodeURIComponent(PARITY))).body.concept;
    expect(c.gist).toBe("Odd and even numbers decide many questions at once.");
    expect(c.needs).toEqual([{ id: "c/function", title: "Function" }]);
    expect(c.books).toEqual([]);
    expect(c.problems.map((p: any) => [p.id, p.set])).toEqual([[ids.o1, "olympiad"], [ids.o2, "olympiad"]]);
  });
});

describe("a set problem in the tutor's and the explainers' prompts", () => {
  const text = (r: Request): string => r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");

  test("asking the tutor about an olympiad problem puts its statement from his own copy into the prompt, not only its name", async () => {
    const { files, ids } = topicCourse();
    const { built } = setup(files);
    const local = localStatementsGraph();
    const prompts: string[] = [];
    const model = fakeModel([(r: Request) => {
      prompts.push(text(r));
      return { text: "", json: { blocks: [{ kind: "text", text: "Try small primes." }] }, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
    }]);
    const route = createTutorRoute({
      make: larareTutorMaker({ model, dataDir: "/nonexistent-lara-topics-test", now: () => 1 }),
      graph: async () => local(await built()), strengths: async () => ({}), sessionFile: memoryTextFile(), log: () => undefined,
    });
    const res = (await route.post(API_TUTOR_ASK, JSON.stringify({ question: "Where do I start?", problem: ids.o2 })))!;
    expect(res.status).toBe(200);
    expect(prompts[0]).toContain("Find every prime p for which p squared plus two is prime.");
    expect(prompts[0]).not.toContain("Practice Olympiad 2001, problem 2.");
  });

  test("Explain this to me on an olympiad problem makes the explainer from its statement in his own copy", async () => {
    const { files, ids } = topicCourse();
    const { built } = setup(files);
    const local = localStatementsGraph();
    const prompts: string[] = [];
    const model = fakeModel([(r: Request) => {
      prompts.push(text(r));
      return { text: "{}", json: {}, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
    }, (r: Request) => {
      prompts.push(text(r));
      return { text: "{}", json: {}, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
    }]);
    const route = createExplainersRoute({
      files: { ids: async () => [], read: async () => null, write: async () => undefined, remove: async () => false },
      model, graph: async () => local(await built()), now: () => 1, newId: () => "x1", changed: () => undefined, log: () => undefined,
    });
    await route.post(API_EXPLAINERS_MAKE, JSON.stringify({ problem: ids.o2 }));
    expect(prompts[0]).toContain("do not solve it: Find every prime p for which p squared plus two is prime.");
  });

  test("the graph with his statements is the same object while nothing under it changed, so the tutor is not started afresh on every question", async () => {
    const { files } = topicCourse();
    const { built } = setup(files);
    const local = localStatementsGraph();
    const a = local(await built());
    expect(local(await built())).toBe(a);
    files.set(OLYMP_FILE, OLYMP_TEXT.replace("lily pads", "stepping stones"));
    const b = local(await built());
    expect(b).not.toBe(a);
    expect(JSON.stringify(b)).toContain("stepping stones");
  });
});
