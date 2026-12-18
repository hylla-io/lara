import { describe, expect, test } from "bun:test";
import { checkGraph } from "karta";
import { fakeModel } from "uttag";
import { stopOnce } from "./cli.test-support.ts";
import { exerciseAnswers, exStep, seqBook, seqGraph } from "./exercises.test-support.ts";
import { runProblems } from "./problems-job.ts";
import { memoryStore } from "./state.ts";

const text = (m: { parts: readonly { type: string; text?: string }[] }): string => m.parts.map((p) => p.text ?? "").join("");
const graph = await seqGraph();

describe("runProblems", () => {
  test("adds each exercise section's exercises to the graph, in the pass's own files", async () => {
    const store = memoryStore();
    const model = fakeModel(exerciseAnswers.map(exStep));
    const { state, graph: next } = await runProblems({ book: seqBook(), graph, model, stateDir: "job", store });
    expect(checkGraph(next)).toEqual([]);
    expect(next.problems.map((p) => [p.span?.section, p.concepts, p.answer.value])).toEqual([
      ["Exercises 1", ["seq/sequence"], "1, 4 and 9"],
      ["Exercises 1", ["seq/convergence", "seq/sequence"], ""],
      ["Exercises 2", ["seq/partial-sum"], ""],
      ["Exercises 2", ["seq/series", "seq/convergence"], ""],
    ]);
    expect(new Set(next.problems.map((p) => p.id)).size).toBe(4);
    expect(state.windowsDone).toBe(2);
    expect([...store.files.keys()].sort()).toEqual(["job/problems-calls.jsonl", "job/problems-state.json"]);
    expect(model.requests[0]!.json?.name).toBe("book_exercises");
    expect(text(model.requests[1]!.messages[0]!)).toContain("- Partial sum (definition)");
  });

  test("an exercise naming a concept not in the list is asked again with the fault", async () => {
    const bad = { exercises: [{ ...exerciseAnswers[0]!.exercises[0]!, concepts: ["Term"] }] };
    const model = fakeModel([bad, ...exerciseAnswers].map(exStep));
    const { state } = await runProblems({ book: seqBook(), graph, model, stateDir: "job", store: memoryStore() });
    expect(text(model.requests[1]!.messages[2]!)).toContain('exercise 1 names "Term", which is not a concept of the list');
    expect(state.problems).toHaveLength(4);
    expect(state.refused).toEqual([]);
  });

  test("after a stop it goes on without paying again for an answer already logged", async () => {
    const files = memoryStore();
    const crash = stopOnce(files, (p) => p === "job/problems-state.json");
    await expect(runProblems({ book: seqBook(), graph, model: fakeModel(exerciseAnswers.map(exStep)), stateDir: "job", store: crash })).rejects.toThrow("stopped");
    const second = fakeModel(exerciseAnswers.slice(1).map(exStep));
    const { state } = await runProblems({ book: seqBook(), graph, model: second, stateDir: "job", store: files });
    expect(second.requests).toHaveLength(1);
    expect(state.problems).toHaveLength(4);
  });

  test("refuses a graph without the book's source, and a state of another graph", async () => {
    const other = seqBook({ id: "other" });
    await expect(runProblems({ book: other, graph, model: fakeModel([]), stateDir: "job", store: memoryStore() })).rejects.toThrow('no source "other"');
    const store = memoryStore();
    await runProblems({ book: seqBook(), graph, model: fakeModel(exerciseAnswers.map(exStep)), stateDir: "job", store });
    const changed = { ...graph, concepts: graph.concepts.slice(0, 4) };
    await expect(runProblems({ book: seqBook(), graph: changed, model: fakeModel([]), stateDir: "job", store })).rejects.toThrow("another book, graph or settings");
  });
});
