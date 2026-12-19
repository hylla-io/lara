import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, emptyGraph, type Graph } from "karta";
import { ANSWER_NOT_IN_BOOK } from "../answer-check.ts";
import { SeenGrams } from "../seen.ts";
import { fixtureFiles, proofSource } from "./course.test-support.ts";
import { checkPieces, type PiecesContext } from "./pieces.ts";
import { savantPlan } from "./savant.ts";

const proofBook = { source: proofSource, text: fixtureFiles["first-proofs.md"]! };
const plan = savantPlan(proofBook);
const start: Graph = { ...emptyGraph(), sources: [proofSource] };
const ctx = (notes: string, placeNotes: string): PiecesContext => {
  const seen = new SeenGrams(8, 1000);
  seen.add(proofBook.text);
  return {
    source: proofSource, plan, chapter: "Chapter 1. Statements", notes, placeNotes, round: 0, maxRounds: 2,
    maxQuestions: 3, maxQuotedWords: 8, limits: DEFAULT_LIMITS, seen, index: 0,
  };
};
const problem = (answer: string | null, answer_where: string | null) => ({
  kind: "pieces", questions: [], concepts: [{ title: "Implication", kind: "definition", one_line: "If P then Q.", short: "", section: "1.1 Implication" }], links: [],
  problems: [{ number: "1.4", statement: "Solve for x.", concepts: ["Implication"], difficulty: 1, answer, answer_where, section: null }],
});
const stored = (json: unknown, c: PiecesContext) => {
  const r = checkPieces(start, json, c);
  if (!r.ok || r.value.kind !== "pieces") throw new Error(r.ok ? "questions" : r.faults.join("; "));
  const p = r.value.graph.problems[0]!;
  return { value: p.answer.kind === "free" ? p.answer.value : null, solution: p.solution };
};

describe("stage B: Sonnet's answer enters the graph only when the book's notes give it", () => {
  const notes = "Implication (1.1). Exercise 1.4. The book's answer to 1.4: $x = \\tfrac{1}{2}$.";

  test("an answer tied to a place and found in that place's notes is kept", () => {
    expect(stored(problem("x=\\frac{1}{2}", "right after the exercise"), ctx(notes, notes))).toEqual({
      value: "x=\\frac{1}{2}", solution: [{ kind: "text", text: "The book gives the answer: right after the exercise." }],
    });
  });

  test("an answer the notes never give is stored empty and marked", () => {
    expect(stored(problem("x = 3", "right after the exercise"), ctx(notes, notes))).toEqual({ value: "", solution: [{ kind: "text", text: ANSWER_NOT_IN_BOOK }] });
  });

  test("an answer with no place in the book is not kept, even when the notes hold it", () => {
    expect(stored(problem("x=\\frac{1}{2}", null), ctx(notes, notes)).value).toBe("");
  });

  test("an answer only in the book's outline, not in the notes for this chapter, is not kept", () => {
    const placeNotes = "Implication (1.1). Exercise 1.4 asks for x.";
    expect(stored(problem("x=\\frac{1}{2}", "right after the exercise"), ctx(placeNotes + " Outline: x = 1/2 somewhere; " + notes, placeNotes)).value).toBe("");
  });
});
