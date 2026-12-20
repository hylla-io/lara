import { describe, expect, test } from "bun:test";
import { emptyGraph, type Graph, type Problem, type Source } from "karta";
import type { Held } from "../course/pieces.ts";
import { loadCourse, readCourseFile } from "../course/course.ts";
import { fixtureBook } from "./openstax.test-support.ts";
import { ITEMS_FORMAT, licenceOfUrl, openstaxAttribution, readItemsFile, type SourceItemsFile } from "./source-items.ts";
import { applySourceStatements, MIN_AGREEMENT, resolveProblem, statementsFromSource } from "./statements-from-source.ts";

const record = (title: string) => ({
  title, slug: "fixture", publisher: "OpenStax, Rice University", repository: "https://example.org/repo", commit: "abc", collection: "collections/x.collection.xml",
  licenceName: "Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International", licenceUrl: "http://creativecommons.org/licenses/by-nc-sa/4.0/", licence: "cc-by-nc-sa" as const,
  attribution: openstaxAttribution(title, "fixture", "CC BY-NC-SA 4.0", "http://creativecommons.org/licenses/by-nc-sa/4.0/"), changes: "converted", retrieved: "2026-12-19",
});
const algebra: SourceItemsFile = { format: ITEMS_FORMAT, version: 1, style: "precalculus", source: record("Fixture Algebra"), items: fixtureBook("algebra", "precalculus").items };
const calculus: SourceItemsFile = { format: ITEMS_FORMAT, version: 1, style: "calculus", source: record("Fixture Calculus"), items: fixtureBook("calculus", "calculus").items };
const shared: Source = { id: "alg", title: "Fixture Algebra", authors: ["OpenStax"], licence: "cc-by-nc-sa", redistributable: true };

let n = 0;
const problem = (source: string, text: string, chapter: string, section?: string): Problem => ({
  id: source + "/problem-" + ++n, statement: [{ kind: "text", text }], concepts: [], difficulty: 2, answer: { kind: "free", value: "", check: { method: "person" } }, hints: [], solution: [],
  span: { source, chapter, ...(section !== undefined ? { section } : {}) },
});
const graphOf = (source: Source, problems: Problem[]): Graph => ({ ...emptyGraph(), sources: [source], problems });
const textOf = (p: Problem | undefined): string => (p?.statement ?? []).map((b) => (b.kind === "text" ? b.text : "")).join(" | ");

describe("resolveProblem: the book's item a label names", () => {
  const cases: [string, string, string | undefined, string[]][] = [
    ["an exercise of a section", "Exercise 2: Find the slope of the line through two points.", "1.1 Section Exercises", ["2"]],
    ["an example of a section", "Exercise Example 1: Write an equation of a line.", "1.2 Equations of Lines", ["Example 1"]],
    ["a Try It", "Exercise Try It #1: Write a line through the origin.", "1.2 Equations of Lines", ["Try It #1"]],
    ["a review exercise", "Exercise 2: Write the line of a figure.", "Chapter 1 Review Exercises", ["2"]],
    ["a practice test exercise", "Exercise 1: The slope of a vertical line.", "Chapter 1 Practice Test", ["1"]],
    ["a range", "Exercise 1–2: Write horizontal and vertical lines.", "1.2 Section Exercises", ["1", "2"]],
  ];
  for (const [name, text, section, want] of cases)
    test(name, () => {
      const r = resolveProblem(problem("alg", text, "Chapter 1. Lines", section), algebra);
      expect(r.ok ? r.items.map((i) => i.label) : r.why).toEqual(want);
    });
  test("calculus: an exercise by its chapter, a bare chapter.n chosen by its words", () => {
    const ex = resolveProblem(problem("calc", "Exercise 4: Is every polynomial continuous?", "Chapter 1. LIMITS"), calculus);
    expect(ex.ok && ex.items[0]!.part).toBe("review-exercises");
    const cp = resolveProblem(problem("calc", "Exercise 1.2: Decide whether g is continuous at a point.", "Chapter 1. LIMITS"), calculus);
    expect(cp.ok && cp.items.map((i) => i.label)).toEqual(["Checkpoint 1.2"]);
  });
  test("a bare chapter.n whose words fit both is not guessed", () => {
    const r = resolveProblem(problem("calc", "Exercise 1.1: Evaluate.", "Chapter 1. LIMITS"), calculus);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.why).toContain("none is told apart by its words");
  });
  test("a number the book does not print, and a label it never uses", () => {
    expect(resolveProblem(problem("alg", "Exercise 9: Slope.", "Chapter 1. Lines", "1.1 Section Exercises"), algebra).ok).toBe(false);
    expect(resolveProblem(problem("alg", "Exercise Project 2: Slope.", "Chapter 1. Lines", "1.1 Section Exercises"), algebra).ok).toBe(false);
  });
});

describe("statementsFromSource: thin problems posed in the book's words", () => {
  const thin = problem("alg", "Exercise 2: Find the slope through the points.", "Chapter 1. Lines", "1.1 Section Exercises");
  const posed = problem("alg", "Exercise 3: Find the slope of the line through $(0,3)$ and $(4,3)$.", "Chapter 1. Lines", "1.1 Section Exercises");
  const disagree = problem("alg", "Exercise 1: Factor a cubic polynomial.", "Chapter 2. Powers", "2.1 Section Exercises");
  const r = statementsFromSource(graphOf(shared, [thin, posed, disagree]), shared, algebra);
  test("a thin statement takes the group's instruction and the book's statement, with the attribution", () => {
    const p = r.graph.problems.find((x) => x.id === thin.id)!;
    expect(p.statement[0]).toEqual({ kind: "text", text: "Exercise 2: For the following exercises, find the slope of the line through the points. $(1,1)$ and $(2,5)$" });
    expect(textOf(p)).toContain("From Fixture Algebra, section 1.1, exercise 2: \u201cFixture Algebra\u201d by OpenStax (Rice University)");
    expect(textOf(p)).toContain("Access for free at openstax.org.");
    expect(p.redistributable).toBe(true);
    expect(p.id).toBe(thin.id);
  });
  test("a statement that already poses its exercise is left as it is", () => {
    expect(r.graph.problems.find((x) => x.id === posed.id)).toEqual(posed);
  });
  test("a number whose book text shares no word with the old statement is held, not used", () => {
    expect(r.graph.problems.find((x) => x.id === disagree.id)).toEqual(disagree);
    expect(r.unresolved.map((u) => u.id)).toEqual([disagree.id]);
    expect(r.unresolved[0]!.why).toContain("shares no word");
    expect(MIN_AGREEMENT).toBe(1);
  });
  test("counts", () => {
    expect([r.thin, r.sourced.length, r.unresolved.length]).toEqual([2, 1, 1]);
  });
  test("a book that may not be shared is refused: its words may only be paraphrased", () => {
    const closed: Source = { ...shared, redistributable: false };
    expect(() => statementsFromSource(graphOf(closed, [thin]), closed, algebra)).toThrow("may not be shared");
  });
});

describe("applySourceStatements: the held list follows", () => {
  const thin = problem("alg", "Exercise 2: Find the slope through the points.", "Chapter 1. Lines", "1.1 Section Exercises");
  const lost = problem("alg", "Exercise 9: Find a slope.", "Chapter 1. Lines", "1.1 Section Exercises");
  const heldOf = (p: Problem, label: string): Held => ({ stage: "B", what: "x", faults: ["not recovered"], grain: "item", reason: "thin-statement", book: "alg", chapter: p.span!.chapter!, item: "problem", title: "Exercise " + label, sections: [p.span!.section!] });
  const other: Held = { stage: "C", what: "join decision d1", faults: ["held"] };
  const r = applySourceStatements(graphOf(shared, [thin, lost]), shared, algebra, [heldOf(thin, "2"), heldOf(lost, "9"), other]);
  test("the posed problem's entry goes; the one still thin keeps it with why", () => {
    expect(r.held).toHaveLength(2);
    expect(r.held[0]!.title).toBe("Exercise 9");
    expect(r.held[0]!.faults.at(-1)).toContain("from the book's source: the book prints no exercise 9");
    expect(r.held[1]).toEqual(other);
  });
  test("a thin problem with no entry gets one", () => {
    const s = applySourceStatements(graphOf(shared, [lost]), shared, algebra, []);
    expect(s.held.map((h) => [h.reason, h.title, h.sections])).toEqual([["thin-statement", "Exercise 9", ["1.1 Section Exercises"]]]);
  });
});

describe("the items file and course.json", () => {
  test("readItemsFile reads what the converter writes and names faults", () => {
    expect(readItemsFile(JSON.stringify(algebra)).items.length).toBe(algebra.items.length);
    expect(() => readItemsFile(JSON.stringify({ ...algebra, style: "novel" }))).toThrow("style must be one of");
    expect(() => readItemsFile("{")).toThrow("is not JSON");
  });
  test("licenceOfUrl reads Creative Commons URLs", () => {
    expect(licenceOfUrl("http://creativecommons.org/licenses/by-nc-sa/4.0/")).toBe("cc-by-nc-sa");
    expect(licenceOfUrl("https://creativecommons.org/licenses/by/4.0/")).toBe("cc-by");
    expect(licenceOfUrl("https://example.org/")).toBe("unknown");
  });
  test("course.json's statementsFrom is read by loadCourse, and must be a path", async () => {
    const course = { format: "lara-bok-course", version: 1, books: [{ file: "a.md", source: shared, statementsFrom: "a.items.json" }], problemSets: [] };
    const files = new Map([["/c/course.json", JSON.stringify(course)], ["/c/a.md", "# One\n"], ["/c/a.items.json", JSON.stringify(algebra)]]);
    const loaded = await loadCourse("/c", { readText: async (p) => files.get(p) ?? "" });
    expect(loaded.sourceItems?.get("alg")?.items.length).toBe(algebra.items.length);
    expect(() => readCourseFile(JSON.stringify({ ...course, books: [{ ...course.books[0], statementsFrom: 3 }] }))).toThrow("statementsFrom must be a path");
  });
});
