import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Graph, type Problem, simpleScheduler, toJson } from "karta";
import { courseFiles } from "lara-bok";
import { API_COURSE_FIGURE, FIGURE_CACHE, figureResponse, type FigureShelf, figureSrc, nodeFigureShelf } from "./course-figures.ts";
import { API_COURSE_HINT, courseReader, createCourse, createCourseApi } from "./course.ts";
import { courseGraph, curriculum, games, memoryCourseFiles } from "./course-fixture.ts";
import { memoryTextFile } from "./test-fakes.ts";
import { removeTempDirs, tempDirSync } from "./test-tmp.ts";

afterAll(removeTempDirs);

// Made-up bytes that start as a PNG does: the route checks the first bytes, the size and the sha256, never draws them.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const entry = (b: Uint8Array, type = "image/png") => ({ sha256: sha(b), bytes: b.length, type });
const manifest = (files: Record<string, unknown>) => JSON.stringify({ format: "lara-bok-openstax-media", version: 1, slug: "made-up", repository: "r", commit: "c", files });

/** data/course with course.json naming the book's items file, and data/books/openstax-made-up/media with the manifest. */
function folder() {
  const data = tempDirSync("lara-fig-");
  const course = join(data, "course");
  const media = join(data, "books", "openstax-made-up", "media");
  mkdirSync(course, { recursive: true });
  mkdirSync(media, { recursive: true });
  writeFileSync(join(course, "course.json"), JSON.stringify({ books: [{ source: { id: "calc" }, statementsFrom: "../books/openstax-made-up/web/made-up.items.json" }, { source: { id: "abs" }, statementsFrom: "/etc/x/web/y.items.json" }] }));
  writeFileSync(join(media, "Graph_2.png"), PNG);
  const changed = new Uint8Array([...PNG, 9]);
  writeFileSync(join(media, "Changed_3.png"), changed);
  writeFileSync(join(media, "Page_4.png"), new TextEncoder().encode("<html>"));
  writeFileSync(join(media, "manifest.json"), manifest({ "Graph_2.png": entry(PNG), "Changed_3.png": entry(PNG), "Page_4.png": entry(new TextEncoder().encode("<html>")), "Gone_5.png": entry(PNG) }));
  // Beside the media folder: never served.
  writeFileSync(join(data, "books", "openstax-made-up", "Secret.png"), PNG);
  return { shelf: nodeFigureShelf(course) };
}

describe("GET /api/course/figure/<book>/<sha>/<file>", () => {
  const { shelf } = folder();
  const path = API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Graph_2.png";
  test("serves the picture from the book's media folder: its type, a year's cache under its sha, nothing in it may run", async () => {
    const r = (await figureResponse(shelf, path))!;
    expect(r.status).toBe(200);
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(PNG);
    expect([r.headers.get("content-type"), r.headers.get("cache-control"), r.headers.get("x-content-type-options")]).toEqual(["image/png", FIGURE_CACHE, "nosniff"]);
    expect(r.headers.get("content-security-policy")).toContain("sandbox");
    expect(figureSrc("calc", "Graph_2.png", entry(PNG) as never)).toBe(path);
  });
  test("is not a figure path: left to the other routes", async () => {
    expect(await figureResponse(shelf, "/api/course/problem/x")).toBeNull();
  });
  const cases: [string, string][] = [
    ["another sha", API_COURSE_FIGURE + "calc/0000000000000000/Graph_2.png"],
    ["a file the manifest does not name", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Secret.png"],
    ["a climb out of the folder", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/..%2FSecret.png"],
    ["a climb spelled with slashes", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/../Secret.png"],
    ["an escaped name", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Graph%5F2.png"],
    ["a name that is no picture's", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/manifest.json"],
    ["a book the course does not have", API_COURSE_FIGURE + "nobook/" + sha(PNG).slice(0, 16) + "/Graph_2.png"],
    ["a book whose items file is named by an absolute path", API_COURSE_FIGURE + "abs/" + sha(PNG).slice(0, 16) + "/Graph_2.png"],
    ["a book id that is no id", API_COURSE_FIGURE + "..%2Fcalc/" + sha(PNG).slice(0, 16) + "/Graph_2.png"],
    ["a file changed since the manifest", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Changed_3.png"],
    ["a file that is no picture", API_COURSE_FIGURE + "calc/" + sha(new TextEncoder().encode("<html>")).slice(0, 16) + "/Page_4.png"],
    ["a file the manifest names but the folder lacks", API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Gone_5.png"],
    ["too few parts", API_COURSE_FIGURE + "calc/Graph_2.png"],
  ];
  for (const [what, p] of cases)
    test("404 for " + what, async () => {
      const r = (await figureResponse(shelf, p))!;
      expect(r.status).toBe(404);
      expect(r.headers.get("content-type")).toBe("application/json");
    });
  test("404 when the server has no shelf", async () => {
    expect((await figureResponse(undefined, path))!.status).toBe(404);
  });
});

describe("a problem's figures as the page reads them", () => {
  const at = { source: "calc", chapter: "1 Limits", section: "1.2 Limits" };
  const p: Problem = {
    id: "p/book-figure", redistributable: true, concepts: ["c/limit"], difficulty: 2, span: at,
    statement: [{ kind: "text", text: "Exercise 13: Read the limit from Figure 2." }, { kind: "figure", file: "Graph_2.png", alt: "A curve with a hole.", caption: "The graph of $f$.", number: "2" }, { kind: "figure", file: "Gone_5.png", alt: "A second curve." }],
    answer: { kind: "number", value: 1, check: { method: "tolerance", absolute: 1e-9 } },
    hints: [[{ kind: "text", text: "Look at the hole." }, { kind: "figure", file: "Graph_2.png", alt: "A curve with a hole." }]], solution: [],
    item: { ref: "m1#ex-13", kind: "exercise", label: "Exercise 13", where: "section 1.2", figure: true },
  };
  const shelf: FigureShelf = { book: async (s) => (s === "calc" ? new Map([["Graph_2.png", entry(PNG) as never]]) : null), read: async () => PNG };
  const setup = () => {
    const g: Graph = courseGraph();
    g.problems = [p, ...g.problems];
    const cur = curriculum();
    cur.tracks[0]!.units[0]!.problems = ["p/book-figure", "p/limit-1"];
    const files = memoryCourseFiles({ "course.json": JSON.stringify({ format: "lara-bok-course", version: 1, problemSets: [], books: [] }), "course-graph.json": toJson(g), "curriculum.json": JSON.stringify(cur), [courseFiles("").games]: JSON.stringify(games()) });
    const course = createCourse({ built: courseReader(files), progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1_000_000, math: null, figures: shelf });
    return createCourseApi(course, { figures: shelf });
  };
  test("a figure here is sent with its address; one not here with src null; the problem's name leaves figures out", async () => {
    const api = setup();
    const body = (await (await api.get("/api/course/problem/" + encodeURIComponent("p/book-figure")))!.json()) as any;
    expect(body.problem.statement.slice(1)).toEqual([
      { kind: "figure", src: API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Graph_2.png", alt: "A curve with a hole.", caption: "The graph of $f$.", number: "2" },
      { kind: "figure", src: null, alt: "A second curve." },
    ]);
    expect(body.problem.title).not.toContain("Graph_2");
    const served = (await api.get(body.problem.statement[1].src))!;
    expect([served.status, served.headers.get("content-type")]).toEqual([200, "image/png"]);
  });
  test("a hint's figure too", async () => {
    const api = setup();
    const r = (await api.post(API_COURSE_HINT, JSON.stringify({ problem: "p/book-figure", n: 0 })))!;
    expect(((await r.json()) as any).hint[1].src).toBe(API_COURSE_FIGURE + "calc/" + sha(PNG).slice(0, 16) + "/Graph_2.png");
  });
});
