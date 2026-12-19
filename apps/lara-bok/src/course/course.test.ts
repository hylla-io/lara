import { describe, expect, test } from "bun:test";
import { checkGraph, prerequisites } from "karta";
import { fakeModel } from "uttag";
import { JOIN_SYSTEM } from "../library-join.ts";
import { memoryStore } from "../state.ts";
import { ANSWER_NOT_IN_BOOK } from "../answer-check.ts";
import { loadCourse, runCourse } from "./course.ts";
import { NONE_FIT_TWICE } from "./retag.ts";
import { courseFolder, fakeSavant, fakeSonnet, savantCutOn } from "./course.test-support.ts";
import { GRAPH_BUILDER_SYSTEM_LINES } from "./prompts.ts";

async function setUp() {
  const files = courseFolder("c");
  const course = await loadCourse("c", { readText: async (p) => files.get(p) ?? Promise.reject(new Error("no file " + p)) });
  return { course, store: memoryStore() };
}

describe("the course pipeline, end to end with fake Savant and fake Sonnet", () => {
  test("graph, curriculum and games come out, and pass karta's checker and the rules", async () => {
    const { course, store } = await setUp();
    const savant = fakeSavant();
    const sonnet = fakeSonnet();
    const r = await runCourse({ dir: "c", course, savant, sonnet, store });

    expect(checkGraph(r.courseGraph)).toEqual([]);
    expect(r.books.map((b) => [b.id, b.graph.concepts.map((c) => c.title), b.questions])).toEqual([
      ["trig", ["Function", "Radian", "Unit circle", "Pythagorean identity"], 1],
      ["proofs", ["Implication", "Direct proof", "Function", "Mathematical induction"], 0],
    ]);
    // Every concept and problem carries where in the book it is.
    for (const c of r.courseGraph.concepts) expect(c.spans.every((s) => s.chapter !== undefined && s.section !== undefined)).toBe(true);
    for (const p of r.courseGraph.problems) expect(p.span?.section).toBeDefined();
    // Stage C joined the two books' Function into one concept.
    expect(r.courseGraph.concepts.filter((c) => c.title === "Function")).toHaveLength(1);
    expect(r.courseGraph.merges).toHaveLength(1);
    // The olympiad's text may not be copied: only its name and a pointer to his own copy are kept; the puzzles' text is kept.
    const olympiad = r.courseGraph.problems.filter((p) => p.span?.source === "practice-olympiad");
    expect(olympiad.map((p) => p.statement[0])).toContainEqual({ kind: "text", text: "Practice Olympiad 2001, problem 2." });
    expect(olympiad.map((p) => p.local?.key)).toEqual(["2001#1", "2001#2", "2002#1"]);
    expect(olympiad.every((p) => p.local?.set === "practice-olympiad" && p.local.line > 0)).toBe(true);
    for (const text of store.files.values()) expect(text).not.toContain("unit square");
    // Problems neither pass ties (the first shares no telling word with a concept; the second, with the topics, finds none) are listed for a person; they are in the graph with no concept.
    expect(r.untagged).toEqual([
      { source: "practice-olympiad", name: "Practice Olympiad 2001, problem 1", why: NONE_FIT_TWICE },
      { source: "pocket-puzzles", name: "Pocket Puzzles, problem 1", why: NONE_FIT_TWICE },
    ]);
    // No solution is invented for any problem.
    for (const p of r.courseGraph.problems) {
      expect(p.answer).toEqual({ kind: "free", value: "", check: { method: "person" } });
      for (const b of p.solution) expect(b.kind === "text" && b.text.startsWith("The source gives the answer") || b.kind === "text" && b.text.startsWith("The book gives the answer") || b.kind === "text" && b.text === ANSWER_NOT_IN_BOOK).toBe(true);
    }

    const cur = r.curriculum!;
    expect(cur.tracks.map((t) => [t.id, t.units.length])).toEqual([
      ["precalculus", 0], ["trigonometry", 2], ["calculus-1", 0], ["calculus-2", 0], ["calculus-3", 0], ["differential-equations", 0],
      ["proof-writing", 2], ["linear-algebra", 0], ["abstract-algebra", 0], ["real-analysis", 0], ["applied-mathematics", 0], ["puzzles", 1], ["olympiad", 2],
    ]);
    // Every set problem is in exactly one unit of its fun track, tied or not; an olympiad unit is one contest and year.
    const setIds = r.courseGraph.problems.filter((p) => p.local !== undefined).map((p) => p.id).sort();
    expect(cur.tracks.filter((t) => t.group === "fun").flatMap((t) => t.units.flatMap((u) => u.problems)).sort()).toEqual(setIds);
    expect(cur.tracks.find((t) => t.id === "olympiad")!.units.map((u) => [u.title, u.group])).toEqual([["Practice Olympiad 2001", "Practice Olympiad"], ["Practice Olympiad 2002", "Practice Olympiad"]]);
    // No unit before what it needs: every prerequisite of a unit's concept is taught in an earlier unit or earlier in the same unit.
    for (const t of cur.tracks) {
      const taught: string[] = [];
      for (const u of t.units) for (const c of u.concepts) {
        for (const p of prerequisites(r.courseGraph, c)) expect(taught).toContain(p);
        taught.push(c);
      }
    }
    const trig = cur.tracks.find((t) => t.id === "trigonometry")!;
    expect(trig.units[1]!.reviews.length).toBeGreaterThan(0);
    expect(trig.placement).toHaveLength(1);
    expect(r.courseGraph.lessons).toHaveLength(7);

    const forms = new Set(r.games.games.map((g) => g.form));
    expect([...forms].sort()).toEqual(["daily-puzzle", "match-statement-to-name", "olympiad-of-the-week", "spot-the-wrong-step", "what-does-this-need"]);
    expect(r.held).toEqual([]);
  });

  test("Sonnet's invented concept is refused and repaired once; its question is put to Savant", async () => {
    const { course, store } = await setUp();
    const savant = fakeSavant();
    const sonnet = fakeSonnet();
    await runCourse({ dir: "c", course, savant, sonnet, store });
    const retry = sonnet.requests.find((q) => q.messages.length === 3)!;
    const faults = retry.messages[2]!.parts[0]!;
    expect(faults.type === "text" && faults.text).toContain('concept "Strong induction" is not named in the reader\'s notes');
    const asked = savant.requests.map((q) => q.messages[0]!.parts[1]!).filter((p) => p.type === "text" && p.text.startsWith("A question about"));
    expect(asked).toHaveLength(1);
    // Every Savant call sends the same system text and the same whole book first, so the provider can cache it.
    const firsts = new Set(savant.requests.filter((q) => q.messages[0]!.parts[0]!.type === "text").map((q) => JSON.stringify([q.system, q.messages[0]!.parts[0]])));
    expect(firsts.size).toBe(2);
    // Sonnet is told the ten lines, and the library join adds its own instructions to them.
    expect([...new Set(sonnet.requests.map((q) => q.system))].sort()).toEqual([GRAPH_BUILDER_SYSTEM_LINES.join("\n"), JOIN_SYSTEM].sort());
  });

  test("a second run replays every answer from the call logs and pays for nothing", async () => {
    const { course, store } = await setUp();
    const first = await runCourse({ dir: "c", course, savant: fakeSavant(), sonnet: fakeSonnet(), store });
    const none = fakeModel([]);
    const again = await runCourse({ dir: "c", course, savant: none, sonnet: none, store });
    expect(none.requests).toHaveLength(0);
    expect(again.courseGraph).toEqual(first.courseGraph);
    expect(again.curriculum).toEqual(first.curriculum);
    expect(again.games).toEqual(first.games);
  });

  test("the graph builder's system prompt is ten lines", () => {
    expect(GRAPH_BUILDER_SYSTEM_LINES).toHaveLength(10);
  });
  test("a call that cannot reach the endpoint stops only its book: the next book and the later stages still run", async () => {
    const { course, store } = await setUp();
    const stages: string[] = [];
    const r = await runCourse({ dir: "c", course, savant: savantCutOn("Angles and Circles"), sonnet: fakeSonnet(), store, onStage: (l) => stages.push(l) });
    expect(r.stopped).toEqual([{ id: "trig", title: "Angles and Circles", reason: "could not reach https://savant.test/v1/chat/completions" }]);
    expect(r.books.map((b) => b.id)).toEqual(["proofs"]);
    expect(stages).toContain("Stopped Angles and Circles: could not reach https://savant.test/v1/chat/completions. Its finished answers are kept; going on to the next book.");
    expect(stages).toContain("Stage E: the games");
    expect(await store.read("c/books/trig.json")).toBeNull();
    expect(await store.read("c/books/proofs.json")).not.toBeNull();
    expect(await store.read("c/course-graph.json")).not.toBeNull();
    // The outline that was answered is kept in the book's call log, so a later run does not pay for it again.
    expect(await store.read("c/jobs/trig/savant-calls.jsonl")).toContain('"outcome":"ok"');
  });

  test("when every book stops, the run ends saying so", async () => {
    const { course, store } = await setUp();
    const one = { ...course, books: course.books.slice(0, 1) };
    await expect(runCourse({ dir: "c", course: one, savant: savantCutOn("Angles and Circles"), sonnet: fakeSonnet(), store }))
      .rejects.toThrow("every book stopped on a call that could not reach its endpoint (Angles and Circles)");
  });
});
