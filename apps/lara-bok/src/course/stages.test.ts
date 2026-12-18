import { describe, expect, test } from "bun:test";
import { DEFAULT_LIMITS, emptyGraph, type Graph, simpleScheduler } from "karta";
import { readCurriculum, reviewPoints, LEARNER_TRACKS } from "./curriculum.ts";
import { fixtureFiles, proofSource } from "./course.test-support.ts";
import { gameFaults, type OlympiadOfTheWeek, needGames } from "./games.ts";
import { checkPieces, inNotes, numberInNotes, type PiecesContext } from "./pieces.ts";
import { parseProblemSet } from "./problem-sets.ts";
import { savantPlan } from "./savant.ts";
import { SeenGrams } from "../seen.ts";

const proofBook = { source: proofSource, text: fixtureFiles["first-proofs.md"]! };
const plan = savantPlan(proofBook);
const ctx = (over: Partial<PiecesContext> = {}): PiecesContext => {
  const seen = new SeenGrams(8, 1000);
  seen.add(proofBook.text);
  return {
    source: proofSource, plan, chapter: "Chapter 1. Statements", notes: "Implication (1.1). Direct proof (1.2). Exercise 1.4.", round: 0, maxRounds: 2,
    maxQuestions: 3, maxQuotedWords: 8, limits: DEFAULT_LIMITS, seen, index: 0, ...over,
  };
};
const start: Graph = { ...emptyGraph(), sources: [proofSource] };
const reply = (over: Record<string, unknown>) => ({ kind: "pieces", questions: [], concepts: [], links: [], problems: [], ...over });
const concept = (title: string, section: string | null, one_line = "A short paraphrase.") => ({ title, kind: "definition", one_line, short: "", section });

describe("stage B checks", () => {
  test("titles and numbers must be in the notes, word for word", () => {
    expect(inNotes("direct proof", "…a Direct-Proof (1.2)…")).toBe(true);
    expect(inNotes("Proof", "Proofs are long")).toBe(false);
    expect(numberInNotes("1.4", "Exercise 1.4.")).toBe(true);
    expect(numberInNotes("1.4", "Exercise 11.4 and 1.45")).toBe(false);
  });

  test("an invented concept or number, a wrong section, or a copied run is refused with every fault", () => {
    const r = checkPieces(start, reply({
      concepts: [concept("Converse", null), concept("Implication", "9.9 Nowhere"), concept("Direct proof", "1.2 Direct proof", "assume P and reach Q by steps, each one justified by a definition")],
      problems: [{ number: "7", statement: "x", concepts: [], difficulty: 1, answer: null, answer_where: null, section: null }],
    }), ctx());
    expect(r.ok).toBe(false);
    const faults = r.ok ? [] : r.faults;
    expect(faults).toContain('concept "Converse" is not named in the reader\'s notes; give only what the notes say');
    expect(faults).toContain('problem number "7" is not printed in the reader\'s notes');
    expect(faults).toContain('concept "Implication": section "9.9 Nowhere" is not a section of this chapter');
    const copied = checkPieces(start, reply({ concepts: [concept("Direct proof", "1.2 Direct proof", "assume P and reach Q by steps, each one justified by a definition")] }), ctx());
    expect(copied.ok ? "" : copied.faults.join(";")).toContain("copies");
  });

  test("questions are bounded: at most N, and none on the last round", () => {
    expect(checkPieces(start, reply({ kind: "questions", questions: ["a?", "b?"] }), ctx()).ok).toBe(true);
    const many = checkPieces(start, reply({ kind: "questions", questions: ["a", "b", "c", "d"] }), ctx());
    expect(many.ok ? [] : many.faults).toEqual(["4 questions; ask at most 3"]);
    const lastRound = checkPieces(start, reply({ kind: "questions", questions: ["a?"] }), ctx({ round: 2 }));
    expect(lastRound.ok ? [] : lastRound.faults).toEqual(["no more questions may be asked about this chapter; give the pieces from what you have"]);
  });

  test("good pieces land in the graph with their places", () => {
    const r = checkPieces(start, reply({ concepts: [concept("Implication", "1.1 Implication", "If P then Q.")] }), ctx());
    expect(r.ok && r.value.kind === "pieces" ? r.value.graph.concepts.map((c) => c.spans) : null).toEqual([
      [{ source: "proofs", chapter: "Chapter 1. Statements", section: "1.1 Implication", pages: { from: 1, to: 1 } }],
    ]);
  });
});

describe("problem sets", () => {
  test("olympiad problems by year and number; puzzles numbered, with answers only marked, never kept", () => {
    const olympiad = parseProblemSet(fixtureFiles["practice-olympiad.md"]!);
    expect(olympiad.map((i) => [i.year, i.number])).toEqual([[2001, "1"], [2001, "2"], [2002, "1"]]);
    const puzzles = parseProblemSet(fixtureFiles["pocket-puzzles.txt"]!);
    expect(puzzles.map((i) => [i.number, i.title, i.answerWhere ?? null])).toEqual([
      ["1", "THE TWO CLOCKS", "the source's solutions, number 1"],
      ["2", "THE STACKED COINS", null],
    ]);
    expect(JSON.stringify(puzzles)).not.toContain("360 hours");
  });
});

describe("curriculum rules", () => {
  const g: Graph = {
    ...emptyGraph(),
    sources: [proofSource],
    concepts: ["a", "b"].map((x) => ({ id: "proofs/" + x, title: x, kind: "definition" as const, one_line: x, short: "", deep: [], spans: [{ source: "proofs", chapter: "C", section: "S" }], evidence: "source" as const })),
    edges: [{ from: "proofs/a", to: "proofs/b", kind: "prereq", assertedBy: [{ by: "agent", id: "t" }] }],
  };
  const tracks = LEARNER_TRACKS.filter((t) => t.id === "proof-writing" || t.id === "linear-algebra");
  const unit = (concepts: string[]) => ({ title: "U", concepts, readings: [{ source: "proofs", chapter: "C", section: "S" }], problems: [] });

  test("no unit before what it needs, unless a track this one follows teaches it", () => {
    const bad = readCurriculum({ tracks: [{ id: "proof-writing", units: [unit(["proofs/b"]), unit(["proofs/a"])] }, { id: "linear-algebra", units: [] }] }, g, tracks, new Map());
    expect(bad.ok ? [] : bad.faults).toEqual(["proof-writing unit 1: proofs/b needs proofs/a, which is not taught before it in this track or a track it comes after"]);
    const viaAfter = readCurriculum({ tracks: [{ id: "proof-writing", units: [unit(["proofs/a"])] }, { id: "linear-algebra", units: [unit(["proofs/b"])] }] }, g, tracks, new Map());
    expect(viaAfter.ok).toBe(true);
  });

  test("unknown ids, places and tracks are refused", () => {
    const r = readCurriculum({ tracks: [{ id: "proof-writing", units: [{ title: "U", concepts: ["x"], readings: [{ source: "proofs", chapter: "C", section: "Z" }], problems: ["p"] }] }, { id: "knitting", units: [] }] }, g, tracks, new Map());
    expect(r.ok ? [] : r.faults).toEqual([
      "track linear-algebra is given 0 times; give it exactly once",
      "track knitting is not one of the tracks",
      "proof-writing unit 1: x is not a concept id",
      'proof-writing unit 1: the reading ["proofs","C","Z"] is not a place in the graph',
      "proof-writing unit 1: p is not a problem id",
    ]);
  });

  test("review points fall where the scheduler says a concept is due", () => {
    const points = reviewPoints([{ concepts: ["a"] }, { concepts: ["b"] }, { concepts: [] }, { concepts: [] }], simpleScheduler(), 1);
    expect(points).toEqual([[], ["a"], ["b"], []]);
  });

  test("games made by rule hold against the graph; a hint that gives the answer away is refused", () => {
    const need = needGames(g);
    expect(need.map((x) => [x.concept, x.answer])).toEqual([["proofs/b", ["proofs/a"]]]);
    expect(gameFaults(g, need[0]!, new Map())).toEqual([]);
    const week: OlympiadOfTheWeek = { form: "olympiad-of-the-week", id: "w", week: 1, problem: "p", hints: ["a", "bb", "The answer is 3."], check: "person" };
    expect(gameFaults(g, week, new Map([["p", "olympiad"]]))).toEqual(["w: the problem is not an olympiad problem of the graph", "w: a hint gives the answer away"]);
  });
});
