// The course's rule for held joins: the families come from the tracks, and course.json turns it on.
import { describe, expect, test } from "bun:test";
import { readCourseFile } from "./course.ts";
import { LEARNER_TRACKS } from "./curriculum.ts";
import { bookTrackOf, heldJoinRule } from "./held-joins.ts";

const titles = new Map([
  ["pre", "Precalculus 2e"], ["cal", "Calculus Volume 2"], ["ana", "Basic Analysis I"], ["prf", "Book of Proof"], ["alg", "Abstract Algebra: Theory and Applications"],
  ["ode", "Notes on Diffy Qs"], ["odd", "A Book of Puzzles"],
]);

describe("held joins by rule in a course", () => {
  test("each book's track: course.json's word first, else the title", () => {
    const of = bookTrackOf(LEARNER_TRACKS, titles, new Map([["odd", "abstract-algebra"]]));
    expect(["pre", "cal", "ana", "prf", "alg", "ode", "odd"].map(of)).toEqual(["precalculus", "calculus-2", "real-analysis", "proof-writing", "abstract-algebra", "differential-equations", "abstract-algebra"]);
    expect(bookTrackOf(LEARNER_TRACKS, titles)("odd")).toBeUndefined();
  });

  test("one family: the calculus line with analysis and equations; proofs with the algebras; nothing across", () => {
    const { acceptHeld } = heldJoinRule(LEARNER_TRACKS, titles);
    const c = (book: string, title: string, one_line: string) => ({ book, concept: { id: book + "/x", title, kind: "definition" as const, one_line, short: "", deep: [], spans: [], evidence: "source" as const } });
    const d = undefined as never;
    // No shared term, so only the family decides.
    expect(acceptHeld(d, c("pre", "The number e", "About 2.718."), c("ana", "The number e", "Its natural logarithm is 1."))).toContain("one family");
    expect(acceptHeld(d, c("prf", "Union", "Things in A or in B."), c("alg", "Union", "Elements lying in A or B."))).toBeDefined();
    expect(acceptHeld(d, c("prf", "Relation", "A subset of A × B."), c("pre", "Relation", "Any set of ordered pairs."))).toBeUndefined();
    expect(acceptHeld(d, c("odd", "Order", "How many elements."), c("ode", "Order", "The highest derivative."))).toBeUndefined();
  });

  test("course.json's joinHeldByRule is true or false, and off when not given", () => {
    const base = { format: "lara-bok-course", version: 1, books: [], problemSets: [] };
    expect(readCourseFile(JSON.stringify(base)).joinHeldByRule).toBeUndefined();
    expect(readCourseFile(JSON.stringify({ ...base, joinHeldByRule: true })).joinHeldByRule).toBe(true);
    expect(() => readCourseFile(JSON.stringify({ ...base, joinHeldByRule: "yes" }))).toThrow("joinHeldByRule must be true or false");
  });
});
