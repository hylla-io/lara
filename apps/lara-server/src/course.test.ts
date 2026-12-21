import { describe, expect, test } from "bun:test";
import { type Problem, simpleScheduler, toJson } from "karta";
import { COURSE_NO_PLAN, COURSE_NOT_BUILT } from "lara-delat";
import { API_COURSE, API_COURSE_ANSWER, API_COURSE_HINT, API_COURSE_LEAN, type Course, courseReader, createCourse, createCourseApi, cutTitle, itemTitle, problemTitle, tellApart } from "./course.ts";
import { builtCourse, courseGraph, courseJson, curriculum, memoryCourseFiles } from "./course-fixture.ts";
import { courseFiles } from "lara-bok";
import { memoryTextFile } from "./test-fakes.ts";

const DAY = 86_400_000;
/** The fixture book's credit, as the page reads it. */
const calcCredit = {
  book: "calc", title: "A Calculus Book", authors: ["A. Author"], publisher: "Made-up Press", licence: "cc-by-sa",
  licenceName: "Creative Commons Attribution-ShareAlike 4.0 International", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  url: "https://example.org/a-calculus-book", changes: "Made up for Lära's tests; nothing in it is taken from a real book.",
};

function setup(files = builtCourse(), progress = memoryTextFile()) {
  let clock = 1_000_000;
  const course = createCourse({ built: courseReader(files), progressFile: progress, scheduler: simpleScheduler(), now: () => clock, math: null });
  const api = createCourseApi(course);
  const get = async (path: string) => {
    const r = (await api.get(path))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  const post = async (path: string, body: unknown) => {
    const r = (await api.post(path, typeof body === "string" ? body : JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as any };
  };
  return { course, api, get, post, files, progress, later: (ms: number) => (clock += ms) };
}

describe("a course not built yet", () => {
  test("every GET answers the empty shape with the plain reason, never invented content", async () => {
    const { get } = setup(memoryCourseFiles());
    const head = { v: 1, ready: false, reason: COURSE_NOT_BUILT };
    expect((await get(API_COURSE)).body).toEqual({ ...head, books: [], tracks: [], waiting: 0, today: { next: null, reviews: [] }, games: [] });
    expect((await get("/api/course/graph")).body).toEqual({ ...head, nodes: [], edges: [] });
    expect((await get("/api/course/track/calculus-1")).body).toEqual({ ...head, track: null });
    expect((await get("/api/course/concept/c%2Flimit")).body).toEqual({ ...head, concept: null });
    expect((await get("/api/course/problem/p%2Flimit-1")).body).toEqual({ ...head, problem: null });
    expect((await get("/api/course/game/x")).body).toEqual({ ...head, game: null, next: null });
  });

  test("one half-built book is listed as built, and the course is still not ready", async () => {
    const files = memoryCourseFiles({ "course.json": courseJson(["calc", "algebra"]), "books/calc.json": "{}" });
    const { get } = setup(files);
    const r = (await get(API_COURSE)).body;
    expect(r.ready).toBe(false);
    expect(r.reason).toBe(COURSE_NOT_BUILT);
    expect(r.books).toEqual([{ id: "calc", title: "Book calc", built: true }, { id: "algebra", title: "Book algebra", built: false }]);
  });

  test("a graph that does not check counts as not built", async () => {
    const g = courseGraph();
    g.edges.push({ from: "c/limit", to: "c/nowhere", kind: "prereq", assertedBy: [{ by: "source", id: "calc" }] });
    const { get } = setup(memoryCourseFiles({ "course-graph.json": toJson(g) }));
    expect((await get(API_COURSE)).body.ready).toBe(false);
  });

  test("a write is refused as not ready", async () => {
    const { post } = setup(memoryCourseFiles());
    expect(await post(API_COURSE_ANSWER, { problem: "p/limit-1", answer: 6 })).toEqual({ status: 409, body: { error: "not-ready", message: COURSE_NOT_BUILT } });
  });
});

describe("a graph without its plan", () => {
  test("is ready with no tracks, says the plan is still being made, and offers the first concept of the frontier", async () => {
    const { get } = setup(memoryCourseFiles({ "course-graph.json": toJson(courseGraph()) }));
    const r = (await get(API_COURSE)).body;
    expect(r).toMatchObject({ ready: true, reason: COURSE_NO_PLAN, tracks: [] });
    expect(r.today.next).toEqual({ kind: "concept", id: "c/function", title: "Function", track: null, unit: null, why: "Next in the course" });
    expect((await get("/api/course/concept/c%2Flimit")).body.concept.track).toBeNull();
  });
});

describe("the course", () => {
  test("lists tracks with progress, the one next thing and the games; an empty track and an unknown id are left out", async () => {
    const r = (await setup().get(API_COURSE)).body;
    expect(r).toMatchObject({ v: 1, ready: true, reason: null });
    expect(r.tracks).toEqual([
      { id: "calculus-1", group: "relearn", name: "Calculus 1", units: 2, concepts: 3, mastered: 0, progress: 0 },
      { id: "puzzles", group: "fun", name: "Puzzles", units: 1, concepts: 0, mastered: 0, progress: 0 },
    ]);
    expect(r.today).toEqual({ next: { kind: "concept", id: "c/function", title: "Function", track: "calculus-1", unit: "unit/calculus-1/1", why: "Next in Calculus 1" }, reviews: [] });
    // The wrong-step game is left out: its wrong step never reaches the server, so nothing can check it.
    // One entry a kind of game, with its count and first game, never the games themselves.
    expect(r.games).toEqual([
      { form: "what-does-this-need", count: 1, first: "game/need/c/limit" }, { form: "match-statement-to-name", count: 1, first: "game/match/1" },
      { form: "daily-puzzle", count: 1, first: "game/daily/1" }, { form: "olympiad-of-the-week", count: 1, first: "game/olympiad/1" },
    ]);
    expect(r.waiting).toBe(1);
  });

  test("a track gives its units with concept gists, problems and readings as book references", async () => {
    const r = (await setup().get("/api/course/track/calculus-1")).body;
    const unit = r.track.units[0];
    expect(unit.concepts[1]).toEqual({ id: "c/limit", title: "Limit", gist: "The value a function approaches near a point.", mastery: { state: "new", strength: 0, due: null } });
    expect(unit.problems).toEqual([{ id: "p/limit-1", title: "Find the limit of 2x as x goes to 3.", done: false }]);
    expect(unit.readings).toEqual([{ book: "calc", section: "1 Limits / 1.2 Limits", title: "A Calculus Book" }]);
    expect(r.track.units[1].concepts.map((c: { id: string }) => c.id)).toEqual(["c/derivative"]);
  });

  test("a concept named only by its book's number is marked numbered in its track and on the map; a named one is not", async () => {
    const g = courseGraph();
    const graph = { ...g, concepts: g.concepts.map((c) => (c.id === "c/limit" ? { ...c, title: "Definition 1.2", label: "Definition 1.2", numbered: true } : c)) };
    const files = memoryCourseFiles({ ...Object.fromEntries(builtCourse().files), "course-graph.json": toJson(graph) });
    const s = setup(files);
    const unit = (await s.get("/api/course/track/calculus-1")).body.track.units[0];
    expect(unit.concepts.map((c: { id: string; numbered?: boolean }) => [c.id, c.numbered ?? false])).toEqual([["c/function", false], ["c/limit", true]]);
    const nodes = (await s.get("/api/course/graph")).body.nodes as { id: string; numbered?: boolean }[];
    expect(nodes.filter((n) => n.numbered === true).map((n) => n.id)).toEqual(["c/limit"]);
  });

  test("a concept gives gist, summary, deep parts, books, what it needs and opens, and its problems", async () => {
    const c = (await setup().get("/api/course/concept/" + encodeURIComponent("c/limit"))).body.concept;
    expect(c).toMatchObject({
      id: "c/limit", title: "Limit", gist: "The value a function approaches near a point.",
      summary: "The value a function approaches near a point. It is the first idea of its section.",
      books: [{ book: "calc", section: "1 Limits / 1.2 Limits", title: "A Calculus Book", credit: calcCredit }],
      needs: [{ id: "c/function", title: "Function" }], opens: [{ id: "c/derivative", title: "Derivative" }],
      problems: [{ id: "p/limit-1", title: "Find the limit of 2x as x goes to 3.", done: false }],
      track: { id: "calculus-1", unit: "unit/calculus-1/1" },
    });
    expect(c.deep.map((b: { kind: string }) => b.kind)).toEqual(["text", "math"]);
  });

  test("a book that asks for credit is credited where its text is shown: a concept, a problem, a track, the books", async () => {
    const { get } = setup();
    // In the book's own words: the attribution block goes, the page's credit line says it with its place.
    const p = (await get("/api/course/problem/" + encodeURIComponent("p/limit-1"))).body.problem;
    expect(p.statement).toEqual([{ kind: "text", text: "Find the limit of 2x as x goes to 3." }, { kind: "text", text: "[image: The line y = 2x, rising through the origin.]" }]);
    expect(p.quoted).toEqual({ where: "section 1.2, exercise 1" });
    expect(p.book).toEqual({ book: "calc", section: "1 Limits / 1.2 Limits", title: "A Calculus Book", credit: calcCredit });
    // A problem with no book has none; the track names its books once; the course lists each book's credit.
    expect((await get("/api/course/problem/" + encodeURIComponent("p/deriv-1"))).body.problem.book).toBeNull();
    expect((await get("/api/course/track/calculus-1")).body.track.credits).toEqual([calcCredit]);
    expect((await get(API_COURSE)).body.books.map((b: { credit?: unknown }) => b.credit)).toEqual([calcCredit]);
    // A unit's readings stay small: no credit on each.
    expect((await get("/api/course/track/calculus-1")).body.track.units[0].readings[0].credit).toBeUndefined();
  });

  test("a problem's name leaves out a figure placeholder", () => {
    expect(problemTitle([{ kind: "text", text: "Use the graph. [image: A parabola opening up.] Find its lowest point." }])).toBe("Use the graph. Find its lowest point.");
    expect(problemTitle([{ kind: "text", text: "[Figure 2.3: Two circles.] Which is larger?" }])).toBe("Which is larger?");
  });

  test("the map has every concept and the edges of the kinds a map draws", async () => {
    const r = (await setup().get("/api/course/graph")).body;
    expect(r.nodes.map((n: { id: string }) => n.id)).toEqual(["c/function", "c/limit", "c/derivative"]);
    expect(r.nodes[0]).toEqual({ id: "c/function", title: "Function", gist: "A rule giving one output for each input.", state: "new", track: "calculus-1" });
    expect(r.edges).toContainEqual({ from: "c/derivative", to: "c/limit", kind: "uses" });
    expect(r.edges).toHaveLength(3);
  });

  test("a problem carries no answer value, hint or solution", async () => {
    const { get } = setup();
    const r = (await get("/api/course/problem/" + encodeURIComponent("p/deriv-1"))).body;
    expect(r.problem).toMatchObject({ id: "p/deriv-1", hintCount: 0, done: false, tries: 0, book: null, concepts: [{ id: "c/derivative", title: "Derivative" }] });
    expect(r.problem.answer).toEqual({ kind: "choice", options: [{ id: "a", blocks: [{ kind: "math", latex: "x" }] }, { id: "b", blocks: [{ kind: "math", latex: "2x" }] }] });
    const text = JSON.stringify(r);
    expect(text).not.toContain("Bring the power down");
    expect(text).not.toContain('"value"');
    const one = JSON.stringify((await get("/api/course/problem/p%2Flimit-1")).body);
    expect(one).not.toContain("Put x = 3");
    expect(one).not.toContain("It is six");
  });

  test("unknown ids are 404", async () => {
    const { get } = setup();
    for (const p of ["/api/course/track/none", "/api/course/concept/none", "/api/course/problem/none", "/api/course/game/none", "/api/course/concept/%E0", "/api/course/track/a/b"])
      expect((await get(p)).status).toBe(404);
  });

  test("a changed file is read again; an unchanged one is not", async () => {
    const { get, files } = setup();
    await get(API_COURSE);
    const reads = files.reads;
    await get(API_COURSE);
    expect(files.reads).toBe(reads);
    const c = curriculum();
    c.tracks = c.tracks.filter((t) => t.id !== "puzzles");
    files.set("curriculum.json", JSON.stringify(c));
    expect((await get(API_COURSE)).body.tracks.map((t: { id: string }) => t.id)).toEqual(["calculus-1"]);
  });
});

describe("answers and progress", () => {
  test("a right answer is kept, marks the problem done, masters its concepts and moves the next thing", async () => {
    const { post, get, progress } = setup();
    const r = await post(API_COURSE_ANSWER, { problem: "p/limit-1", answer: 6 });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ verdict: "right", done: true, mastery: { "c/limit": { state: "mastered", strength: 1 } } });
    expect(JSON.parse(progress.text!)).toMatchObject({ v: 1, attempts: [{ problem: "p/limit-1", right: true }] });
    expect((await get("/api/course/problem/p%2Flimit-1")).body.problem).toMatchObject({ done: true, tries: 1 });
    expect((await get(API_COURSE)).body.tracks[0].mastered).toBe(1);
  });

  test("a wrong answer is kept as a try and is not done", async () => {
    const { post } = setup();
    const r = await post(API_COURSE_ANSWER, { problem: "p/deriv-1", answer: ["a"] });
    expect(r.body).toMatchObject({ verdict: "wrong", done: false, mastery: { "c/derivative": { state: "learning" } } });
  });

  test("an answer only a person can check is not kept", async () => {
    const { post, progress } = setup();
    const r = await post(API_COURSE_ANSWER, { problem: "p/puzzle-1", answer: "eight" });
    expect(r.body).toMatchObject({ verdict: "cannot-check", why: "this kind of answer is checked by a person", done: false });
    expect(progress.text).toBeNull();
  });

  test("a review is kept; once due it is the next thing and listed among today's reviews", async () => {
    const { post, get, later } = setup();
    const r = await post(API_COURSE_ANSWER, { concept: "c/function", grade: "good" });
    expect(r.body.verdict).toBe("right");
    expect(r.body.mastery["c/function"].state).toBe("mastered");
    expect(r.body.next).toMatchObject({ kind: "concept", id: "c/limit" });
    later(30 * DAY);
    const t = (await get(API_COURSE)).body.today;
    expect(t.next).toMatchObject({ kind: "review", id: "c/function", track: "calculus-1", why: "Due for review" });
    expect(t.reviews.map((x: { id: string }) => x.id)).toEqual(["c/function"]);
  });

  test("bad bodies are 400, unknown ids 404", async () => {
    const { post } = setup();
    expect((await post(API_COURSE_ANSWER, "not json")).status).toBe(400);
    expect((await post(API_COURSE_ANSWER, { answer: 1 })).status).toBe(400);
    expect((await post(API_COURSE_ANSWER, { problem: "p/limit-1", concept: "c/limit", answer: 1 })).status).toBe(400);
    expect((await post(API_COURSE_ANSWER, { problem: "p/limit-1" })).status).toBe(400);
    expect((await post(API_COURSE_ANSWER, { concept: "c/limit", grade: "great" })).status).toBe(400);
    expect((await post(API_COURSE_ANSWER, { problem: "p/limit-1", answer: "x".repeat(2001) })).status).toBe(400);
    expect((await post(API_COURSE_ANSWER, { problem: "none", answer: 1 })).status).toBe(404);
    expect((await post(API_COURSE_ANSWER, { concept: "none", grade: "good" })).status).toBe(404);
  });

  test("a progress file that does not read is 500 store and left as it is", async () => {
    const progress = memoryTextFile("{ nope");
    const { get } = setup(builtCourse(), progress);
    expect((await get(API_COURSE)).body.error).toBe("store");
    expect(progress.text).toBe("{ nope");
  });

  test("a progress file past its cap is 507 full", async () => {
    const files = builtCourse();
    const course = createCourse({ built: courseReader(files), progressFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 1, maxProgressBytes: 50 });
    const r = (await createCourseApi(course).post(API_COURSE_ANSWER, JSON.stringify({ problem: "p/limit-1", answer: 6 })))!;
    expect(r.status).toBe(507);
  });
});

describe("hints", () => {
  test("come one at a time, and n past the last is 404", async () => {
    const { post, progress } = setup();
    expect((await post(API_COURSE_HINT, { problem: "p/limit-1", n: 0 })).body).toEqual({ n: 0, hint: [{ kind: "text", text: "Put x = 3 in." }], hintCount: 2 });
    expect(JSON.parse(progress.text!).hints).toEqual({ "p/limit-1": 1 });
    expect((await post(API_COURSE_HINT, { problem: "p/limit-1", n: 2 })).status).toBe(404);
    expect((await post(API_COURSE_HINT, { problem: "p/limit-1", n: -1 })).status).toBe(400);
    expect((await post(API_COURSE_HINT, { concept: "c/limit", n: 0 })).status).toBe(400);
  });

  test("an olympiad game gives its hints one at a time", async () => {
    const { post } = setup();
    expect((await post(API_COURSE_HINT, { game: "game/olympiad/1", n: 1 })).body).toEqual({ n: 1, hint: [{ kind: "text", text: "Bring the power down." }], hintCount: 3 });
    expect((await post(API_COURSE_HINT, { game: "game/need/c/limit", n: 0 })).status).toBe(400);
  });
});

describe("games", () => {
  test("a game is sent without its answer; one naming a problem not in the graph is left out", async () => {
    const { get } = setup();
    const need = (await get("/api/course/game/" + encodeURIComponent("game/need/c/limit"))).body.game;
    expect(need).toEqual({ form: "what-does-this-need", id: "game/need/c/limit", concept: { id: "c/limit", title: "Limit" }, options: [{ id: "c/derivative", title: "Derivative" }, { id: "c/function", title: "Function" }] });
    expect((await get("/api/course/game/" + encodeURIComponent("game/wrong/c/limit"))).status).toBe(404);
    const oly = (await get("/api/course/game/" + encodeURIComponent("game/olympiad/1"))).body.game;
    expect(oly).toEqual({ form: "olympiad-of-the-week", id: "game/olympiad/1", week: 1, problem: { id: "p/deriv-1", title: "Which is the derivative of x squared?", done: false }, hintCount: 3 });
    expect((await get("/api/course/game/" + encodeURIComponent("game/daily/2"))).status).toBe(404);
    // The only game of its kind leads to no other.
    expect((await get("/api/course/game/" + encodeURIComponent("game/olympiad/1"))).body.next).toBeNull();
  });

  test("a course of thousands of games keeps its home small: kinds with counts, and each game names the next of its kind", async () => {
    const many = { format: "lara-bok-games", version: 1, games: Array.from({ length: 3000 }, (_, i) => ({ form: "daily-puzzle", id: "game/daily/" + (i + 1), day: i + 1, problem: "p/puzzle-1", check: "person" })) };
    const files = builtCourse();
    files.set(courseFiles("").games, JSON.stringify(many));
    const { get } = setup(files);
    const home = await get(API_COURSE);
    expect(home.body.games).toEqual([{ form: "daily-puzzle", count: 3000, first: "game/daily/1" }]);
    expect(JSON.stringify(home.body).length).toBeLessThan(4000);
    expect((await get("/api/course/game/" + encodeURIComponent("game/daily/1"))).body.next).toBe("game/daily/2");
    expect((await get("/api/course/game/" + encodeURIComponent("game/daily/3000"))).body.next).toBe("game/daily/1");
  });

  test("what does this need is graded by rule", async () => {
    const { post } = setup();
    expect((await post(API_COURSE_ANSWER, { game: "game/need/c/limit", answer: ["c/function"] })).body).toMatchObject({ verdict: "right", checked: "rule" });
    expect((await post(API_COURSE_ANSWER, { game: "game/need/c/limit", answer: ["c/derivative"] })).body).toMatchObject({ verdict: "wrong" });
    expect((await post(API_COURSE_ANSWER, { game: "game/need/c/limit", answer: "c/function" })).status).toBe(400);
  });

  test("a match is graded against the shuffled lists the page was sent", async () => {
    const { get, post } = setup();
    const g = (await get("/api/course/game/" + encodeURIComponent("game/match/1"))).body.game;
    const nameOf: Record<string, string> = {
      "A rule giving one output for each input.": "Function",
      "The value a function approaches near a point.": "Limit",
      "The rate of change of a function at a point.": "Derivative",
    };
    const right = g.statements.map((s: string, i: number) => [i, g.names.indexOf(nameOf[s])]);
    expect((await post(API_COURSE_ANSWER, { game: "game/match/1", answer: right })).body.verdict).toBe("right");
    const swapped = right.map(([s, n]: number[]) => [s, (n! + 1) % 3]);
    expect((await post(API_COURSE_ANSWER, { game: "game/match/1", answer: swapped })).body.verdict).toBe("wrong");
    expect((await post(API_COURSE_ANSWER, { game: "game/match/1", answer: [[0, 9]] })).status).toBe(400);
  });

  test("a wrong-step game cannot be answered: its wrong step is never read here", async () => {
    const { post } = setup();
    expect((await post(API_COURSE_ANSWER, { game: "game/wrong/c/limit", answer: 1 })).status).toBe(404);
  });

  test("no stored answer is used: what a concept needs comes from the graph", async () => {
    const lying = { format: "lara-bok-games", version: 1, games: [{ form: "what-does-this-need", id: "g/n", concept: "c/limit", options: ["c/derivative", "c/function"], answer: ["c/derivative"], check: "rule" }] };
    const files = builtCourse();
    files.set(courseFiles("").games, JSON.stringify(lying));
    const { post } = setup(files);
    expect((await post(API_COURSE_ANSWER, { game: "g/n", answer: ["c/function"] })).body.verdict).toBe("right");
    expect((await post(API_COURSE_ANSWER, { game: "g/n", answer: ["c/derivative"] })).body.verdict).toBe("wrong");
  });

  test("a puzzle game is answered through its problem", async () => {
    const { post } = setup();
    expect((await post(API_COURSE_ANSWER, { game: "game/daily/1", answer: "x" })).status).toBe(400);
  });
});

describe("the real course's shape", () => {
  // A slice shaped as data/course is: course.json names three books by file, one is read;
  // the plan names every track, most of them empty with no units.
  const realShaped = () => {
    const files = builtCourse();
    files.set("course.json", JSON.stringify({
      format: "lara-bok-course", version: 1, problemSets: [],
      books: ["calc", "pre", "ode"].map((id) => ({ file: "../books/" + id + ".txt", format: "text", source: { id, title: "Book " + id, authors: ["A"], licence: "cc-by", redistributable: false } })),
    }));
    const plan = curriculum();
    plan.tracks.push(
      { id: "trigonometry", group: "relearn", name: "Trigonometry", placement: [], empty: true, units: [] },
      { id: "olympiad", group: "fun", name: "Olympiad problems", placement: [], empty: true, units: [] },
    );
    files.set("curriculum.json", JSON.stringify(plan));
    return files;
  };

  test("counts the tracks still waiting for their books, and says which books are read", async () => {
    const r = (await setup(realShaped()).get(API_COURSE)).body;
    expect(r.tracks.map((t: { id: string }) => t.id)).toEqual(["calculus-1", "puzzles"]);
    expect(r.waiting).toBe(3);
    expect(r.books.map((b: { id: string; built: boolean }) => [b.id, b.built])).toEqual([["calc", true], ["pre", false], ["ode", false]]);
  });

  test("a match whose statements and names come from the graph is graded from the graph", async () => {
    const { get, post } = setup(realShaped());
    const g = (await get("/api/course/game/" + encodeURIComponent("game/match/1"))).body.game;
    const pairs = g.statements.map((s: string, i: number) => [i, g.names.indexOf(courseGraph().concepts.find((c) => c.one_line === s)!.title)]);
    expect((await post(API_COURSE_ANSWER, { game: "game/match/1", answer: pairs })).body.verdict).toBe("right");
    // One name given twice is wrong, even where each statement's own name is among them.
    expect((await post(API_COURSE_ANSWER, { game: "game/match/1", answer: pairs.map(([s]: number[]) => [s, pairs[0][1]]) })).body.verdict).toBe("wrong");
  });
});

describe("titles of a book's problems", () => {
  const item = { ref: "m#7", kind: "exercise" as const, label: "Exercise 7", where: "section 1.2" };
  const group = { kind: "text" as const, text: "For the following exercises, graph each invented curve and shade the region." };
  test("a title is cut never inside a formula: a formula that opens the words runs on whole, a later one goes whole", () => {
    // A formula past the cut that would not fit whole goes whole, and an unclosed formula never opens one.
    expect(cutTitle("Exercise 7: " + "word ".repeat(12) + "$" + "x+".repeat(40) + "1$")).toBe("Exercise 7: " + "word ".repeat(11) + "word…");
    const late = cutTitle("Find the slope of the invented line through the origin and the point $(" + "1,".repeat(20) + "2)$ please");
    expect(late).toBe("Find the slope of the invented line through the origin and the point…");
    expect((late.match(/\$/gu) ?? []).length % 2).toBe(0);
    const opening = cutTitle("Exercise 7: $y=\\frac{" + "x".repeat(70) + "}{2}$ and some words after it");
    expect(opening.endsWith("}{2}$…")).toBe(true);
  });
  test("a book item's title is its label and its own words, not the group's instruction", () => {
    expect(itemTitle({ item, statement: [group, { kind: "text", text: "Exercise 7: $y=x^{2}$" }] })).toBe("Exercise 7: $y=x^{2}$");
    expect(itemTitle({ statement: [group] })).toBeNull();
  });
  test("rows of one list that would read the same are told apart by where they are", () => {
    const problems = new Map([["a", { item } as Problem], ["b", { item: { ...item, where: "section 1.3" } } as Problem], ["c", {} as Problem]]);
    expect(tellApart([{ id: "a", title: "Exercise 7: $y=x$" }, { id: "b", title: "Exercise 7: $y=x$" }, { id: "c", title: "Exercise 8" }], problems).map((r) => r.title))
      .toEqual(["Exercise 7: $y=x$ · section 1.2", "Exercise 7: $y=x$ · section 1.3", "Exercise 8"]);
  });
});

describe("problemTitle", () => {
  test("is the statement's text on one line, cut at 80 characters", () => {
    expect(problemTitle([{ kind: "text", text: "Find\n  the  limit" }, { kind: "math", latex: "x" }])).toBe("Find the limit x");
    const long = problemTitle([{ kind: "text", text: "word ".repeat(40) }]);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("proof practice: Check with Lean", () => {
  const course = (kind: string) => ({ problem: async (id: string) => (id === "p/proof" ? { problem: { answer: { kind } } } : null) }) as unknown as Course;
  const post = async (api: ReturnType<typeof createCourseApi>, body: unknown) => {
    const r = (await api.post(API_COURSE_LEAN, JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as any };
  };

  test("a proof problem's typed claim goes to the checker, and its verdict comes back as a section keeps it", async () => {
    const asked: string[] = [];
    const api = createCourseApi(course("proof"), { checkClaim: async (text) => (asked.push(text), { ok: true, latex: "x", lean: { statement: "theorem t : True", checked: "yes", truth: { verdict: "proved" } } }) });
    const r = await post(api, { problem: "p/proof", statement: "It is true." });
    expect(r).toEqual({ status: 200, body: { latex: "x", lean: { statement: "theorem t : True", checked: "yes", truth: { verdict: "proved" } } } });
    expect(asked).toEqual(["It is true."]);
  });

  test("refused plainly: not a proof, no such problem, an empty or long claim, no math service, a claim not read", async () => {
    const never = async () => ({ ok: false as const, error: "never asked" });
    expect((await post(createCourseApi(course("number"), { checkClaim: never }), { problem: "p/proof", statement: "x" })).status).toBe(409);
    expect((await post(createCourseApi(course("proof"), { checkClaim: never }), { problem: "p/none", statement: "x" })).status).toBe(404);
    expect((await post(createCourseApi(course("proof"), { checkClaim: never }), { problem: "p/proof", statement: " " })).status).toBe(400);
    expect((await post(createCourseApi(course("proof"), { checkClaim: never }), { problem: "p/proof", statement: "x".repeat(2001) })).status).toBe(400);
    expect((await post(createCourseApi(course("proof"), { checkClaim: never }), { problem: "p/proof", statement: "x", more: 1 })).status).toBe(400);
    expect((await post(createCourseApi(course("proof")), { problem: "p/proof", statement: "x" })).status).toBe(503);
    const notRead = await post(createCourseApi(course("proof"), { checkClaim: async () => ({ ok: false, error: "the reader could not read this; convert again" }) }), { problem: "p/proof", statement: "x" });
    expect([notRead.status, notRead.body.error]).toEqual([422, "not-read"]);
  });
});
