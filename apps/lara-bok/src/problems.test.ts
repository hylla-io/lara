import { describe, expect, test } from "bun:test";
import { exerciseId, exercisesMessage, exercisesPrompt, exerciseWindows, readExercises } from "./problems.ts";
import { exerciseAnswers, seqGraph, seqSource, seqText } from "./exercises.test-support.ts";

const graph = await seqGraph();
const windows = exerciseWindows(seqText);

describe("the exercise sections", () => {
  test("are the windows under a heading that names exercises or problems; --chapter narrows them", () => {
    expect(windows.map((w) => [w.index, w.span.section])).toEqual([[2, "Exercises 1"], [4, "Exercises 2"]]);
    expect(exerciseWindows(seqText, {}, "SERIES").map((w) => w.index)).toEqual([4]);
    expect(exerciseWindows("# Chapter 1\n\n## 1.1 Words\n\nText.\n")).toEqual([]);
    expect(exerciseWindows("# Problem set 3\n\n1. Add 2 and 2.\n").map((w) => w.span.chapter)).toEqual(["Problem set 3"]);
  });

  test("the message lists the concepts of the window's chapter only", () => {
    const m = exercisesMessage(graph, seqSource(), windows[1]!, 3000);
    expect(m).toContain("- Series (definition)");
    expect(m).not.toContain("- Sequence (definition)");
    expect(m).toContain("Chapter 2. Series / Exercises 2");
  });

  test("the prompt asks for the book's answer only, and a paraphrase when the source may not be shared", () => {
    expect(exercisesPrompt(seqSource(), 8)).toContain("Never solve an exercise yourself.");
    expect(exercisesPrompt(seqSource({ licence: "owned-private", redistributable: false }), 8)).toContain("Never copy more than 8 words in a row");
  });
});

describe("readExercises", () => {
  const ctx = { source: seqSource(), window: windows[0]!, maxQuotedWords: 8 };

  test("each exercise keeps its number, concepts by id, difficulty, the printed answer and the window's span", () => {
    const got = readExercises(graph, exerciseAnswers[0], [], ctx);
    if (!got.ok) throw new Error(got.faults.join("; "));
    expect(got.value.map((p) => [p.id, p.statement, p.concepts, p.difficulty, p.answer.value])).toEqual([
      [exerciseId("seq", "Chapter 1. Sequences", "1"), [{ kind: "text", text: "Exercise 1: List the first three terms of a_n = n^2." }], ["seq/sequence"], 1, "1, 4 and 9"],
      [exerciseId("seq", "Chapter 1. Sequences", "2"), [{ kind: "text", text: "Exercise 2: Decide whether (-1)^n converges, with a reason." }], ["seq/convergence", "seq/sequence"], 2, ""],
    ]);
    expect(got.value[0]!.solution).toEqual([{ kind: "text", text: "The book prints this answer." }]);
    expect(got.value[1]!.solution).toEqual([]);
    expect(got.value[0]!.span).toEqual({ source: "seq", chapter: "Chapter 1. Sequences", section: "Exercises 1", pages: { from: 1, to: 2 } });
  });

  test("the same number in another chapter is another problem; met again in an overlap it is left out", () => {
    expect(exerciseId("seq", "Chapter 1. Sequences", "1")).not.toBe(exerciseId("seq", "Chapter 2. Series", "1"));
    const first = readExercises(graph, exerciseAnswers[0], [], ctx);
    if (!first.ok) throw new Error("refused");
    const again = readExercises(graph, exerciseAnswers[0], first.value, ctx);
    expect(again).toEqual({ ok: true, value: [] });
  });

  test("refused with every fault: wrong shape, an unknown concept, an empty number", () => {
    expect(readExercises(graph, { exercises: [{ number: "1" }] }, [], ctx).ok).toBe(false);
    const bad = { exercises: [{ number: " ", statement: "x", concepts: [], difficulty: 1, answer: null }, { number: "3", statement: "y", concepts: ["Limit"], difficulty: 1, answer: null }] };
    expect(readExercises(graph, bad, [], ctx)).toEqual({
      ok: false,
      faults: ["an exercise has an empty number; give the number the book prints", 'exercise 3 names "Limit", which is not a concept of the list'],
    });
  });

  test("for a source that may not be shared, a statement or answer copied from the window is refused", () => {
    const copied = { exercises: [{ number: "1", statement: "Write the first three terms of the sequence a_n = n^2.", concepts: ["Sequence"], difficulty: 1, answer: null }] };
    const shared = readExercises(graph, copied, [], ctx);
    expect(shared.ok).toBe(true);
    const priv = readExercises(graph, copied, [], { ...ctx, source: seqSource({ licence: "owned-private", redistributable: false }) });
    expect(priv).toEqual({ ok: false, faults: [expect.stringContaining("exercise 1 statement copies 10 words in a row from the book")] });
  });
});
