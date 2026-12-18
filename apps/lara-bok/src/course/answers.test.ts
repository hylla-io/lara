import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, emptyGraph, type Graph } from "karta";
import { ANSWER_NOT_IN_BOOK } from "../answer-check.ts";
import { SeenGrams } from "../seen.ts";
import { fixtureFiles, proofSource } from "./course.test-support.ts";
import { LEARNER_TRACKS, readCurriculum } from "./curriculum.ts";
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

describe("curriculum: a unit's problem needs all its concepts taught by then", () => {
  const g: Graph = {
    ...emptyGraph(),
    sources: [proofSource],
    concepts: ["a", "b"].map((x) => ({ id: "proofs/" + x, title: x, kind: "definition" as const, one_line: x, short: "", deep: [], spans: [{ source: "proofs", chapter: "C", section: "S" }], evidence: "source" as const })),
    problems: [{
      id: "proofs/p", statement: [{ kind: "text", text: "p" }], concepts: ["proofs/a", "proofs/b"], difficulty: 1,
      answer: { kind: "free", value: "", check: { method: "person" } }, hints: [], solution: [],
    }],
  };
  const tracks = LEARNER_TRACKS.filter((t) => t.id === "proof-writing" || t.id === "linear-algebra");
  const unit = (concepts: string[], problems: string[]) => ({ title: "U", concepts, readings: [{ source: "proofs", chapter: "C", section: "S" }], problems });

  test("one of two concepts taught is not enough", () => {
    const r = readCurriculum({ tracks: [{ id: "proof-writing", units: [unit(["proofs/a"], ["proofs/p"]), unit(["proofs/b"], [])] }, { id: "linear-algebra", units: [] }] }, g, tracks, new Map());
    expect(r.ok ? [] : r.faults).toEqual(["proof-writing unit 1: proofs/p needs proofs/b, not taught by now"]);
  });

  test("both taught by then: allowed", () => {
    const r = readCurriculum({ tracks: [{ id: "proof-writing", units: [unit(["proofs/a"], []), unit(["proofs/b"], ["proofs/p"])] }, { id: "linear-algebra", units: [] }] }, g, tracks, new Map());
    expect(r.ok).toBe(true);
  });
});
