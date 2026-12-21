import { describe, expect, test } from "bun:test";
import { type Graph, type Problem, simpleScheduler, toJson } from "karta";
import { courseFiles } from "lara-bok";
import { API_COURSE_ANSWER, API_COURSE_HINT, courseReader, createCourse, createCourseApi, workableFirst } from "./course.ts";
import { courseGraph, curriculum, games, memoryCourseFiles } from "./course-fixture.ts";
import { memoryTextFile } from "./test-fakes.ts";

// Problems as lara-bok's book-problems pass poses them from a book's items: the book's words, its place, its work.
// Invented text, in the made-up fixture book.
const at = { source: "calc", chapter: "1 Limits", section: "1.2 Limits" };
const worked: Problem = {
  id: "p/book-example", redistributable: true, concepts: ["c/limit"], difficulty: 2, span: at,
  statement: [{ kind: "text", text: "Example 4: Adding Limits. Find the limit of $x+5$ as $x$ goes to $2$." }],
  answer: { kind: "number", value: 7, check: { method: "tolerance", absolute: 1e-9 } },
  hints: [[{ kind: "text", text: "The limit of a sum is the sum of the limits." }], [{ kind: "text", text: "The limit of $x$ is $2$ and of $5$ is $5$, so it is $7$." }]],
  solution: [{ kind: "text", text: "It is 7." }],
  item: { ref: "m1#ex-4", kind: "example", label: "Example 4", where: "section 1.2" },
};
const added: Problem = {
  ...worked, id: "p/book-more", statement: [{ kind: "text", text: "Exercise 12: Find the limit of $3x$ as $x$ goes to $1$." }],
  answer: { kind: "number", value: 3, check: { method: "tolerance", absolute: 1e-9 } }, hints: [[{ kind: "text", text: "The book's answer: $3$" }]],
  item: { ref: "m1#ex-12", kind: "exercise", label: "Exercise 12", where: "section 1.2", added: true },
};
const figured: Problem = {
  ...worked, id: "p/book-figure", statement: [{ kind: "text", text: "Exercise 13: Read the limit at $x=1$ from the graph in Figure 2." }],
  item: { ref: "m1#ex-13", kind: "exercise", label: "Exercise 13", where: "section 1.2", figure: true },
};

function setup() {
  const g: Graph = courseGraph();
  g.problems = [figured, ...g.problems, worked, added];
  const cur = curriculum();
  cur.tracks[0]!.units[0]!.problems = ["p/book-figure", "p/limit-1", "p/book-example"];
  const files = memoryCourseFiles({ "course.json": JSON.stringify({ format: "lara-bok-course", version: 1, problemSets: [], books: [] }), "course-graph.json": toJson(g), "curriculum.json": JSON.stringify(cur), [courseFiles("").games]: JSON.stringify(games()) });
  const course = createCourse({ built: courseReader(files), progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1_000_000, math: null });
  const api = createCourseApi(course);
  const get = async (path: string) => (await (await api.get(path))!.json()) as any;
  const post = async (path: string, body: unknown) => {
    const r = (await api.post(path, JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  return { get, post };
}

describe("a book's problem posed from its items", () => {
  test("checks an answer against the book's, and gives the book's worked steps as hints one at a time", async () => {
    const { post } = setup();
    expect((await post(API_COURSE_ANSWER, { problem: "p/book-example", answer: "6" })).body.verdict).toBe("wrong");
    expect((await post(API_COURSE_ANSWER, { problem: "p/book-example", answer: "7" })).body.verdict).toBe("right");
    const first = await post(API_COURSE_HINT, { problem: "p/book-example", n: 0 });
    expect(first.body).toEqual({ n: 0, hint: [worked.hints[0]![0]], hintCount: 2 });
    const second = await post(API_COURSE_HINT, { problem: "p/book-example", n: 1 });
    expect(second.body.hint).toEqual([worked.hints[1]![0]]);
    expect((await post(API_COURSE_HINT, { problem: "p/book-example", n: 2 })).status).toBe(404);
  });

  test("its page says where it is in the book, whole statement, and whether it needs the book's figure", async () => {
    const { get } = setup();
    const p = (await get("/api/course/problem/" + encodeURIComponent("p/book-example"))).problem;
    expect(p.quoted).toEqual({ where: "section 1.2, Example 4" });
    expect(p.statement).toEqual(worked.statement);
    expect(p.figure).toBeUndefined();
    expect(p.hintCount).toBe(2);
    expect((await get("/api/course/problem/" + encodeURIComponent("p/book-figure"))).problem.figure).toBe(true);
  });

  test("a concept lists the workable first, the figure ones last, and marks the items its course never listed", async () => {
    const { get } = setup();
    const rows = (await get("/api/course/concept/" + encodeURIComponent("c/limit"))).concept.problems as { id: string; extra?: boolean; figure?: boolean }[];
    expect(rows.map((r) => r.id)).toEqual(["p/limit-1", "p/book-example", "p/book-more", "p/book-figure"]);
    expect(rows.find((r) => r.id === "p/book-more")!.extra).toBe(true);
    expect(rows.find((r) => r.id === "p/book-figure")!.figure).toBe(true);
    expect(rows.find((r) => r.id === "p/limit-1")!.extra).toBeUndefined();
  });

  test("a unit's practice picks the workable first", async () => {
    const { get } = setup();
    const unit = (await get("/api/course/unit/calculus-1/" + encodeURIComponent("unit/calculus-1/1"))).unit;
    expect(unit.problems.map((r: { id: string }) => r.id)).toEqual(["p/limit-1", "p/book-example", "p/book-figure"]);
  });

  test("workableFirst keeps the order within each kind", () => {
    const f = (id: string, figure?: boolean) => ({ id, ...(figure ? { item: { ref: id, kind: "exercise" as const, label: id, where: "x", figure: true } } : {}) });
    expect(workableFirst([f("a", true), f("b"), f("c", true), f("d")]).map((x) => x.id)).toEqual(["b", "d", "a", "c"]);
  });
});
