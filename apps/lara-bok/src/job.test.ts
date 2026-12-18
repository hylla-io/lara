import { describe, expect, test } from "bun:test";
import { checkGraph } from "karta";
import { fakeModel, ModelError } from "uttag";
import type { WindowAnswer } from "./answer.ts";
import { runBook } from "./job.ts";
import { answerStep, calcBook, goodAnswers } from "./sample.test-support.ts";
import { memoryStore } from "./state.ts";

const text = (m: { parts: readonly { type: string; text?: string }[] }): string => m.parts.map((p) => p.text ?? "").join("");

describe("runBook", () => {
  test("reads the fixture into a checked graph with stable ids, merged spans and problems", async () => {
    const model = fakeModel(goodAnswers.map(answerStep));
    const store = memoryStore();
    const state = await runBook({ book: calcBook(), model, statePath: "job.json", store });
    expect(checkGraph(state.graph)).toEqual([]);
    expect(state.graph.concepts.map((c) => c.id)).toEqual([
      "calc/limit", "calc/one-sided-limit", "calc/step-function", "calc/continuity", "calc/difference-quotient", "calc/derivative",
      "calc/differentiable-implies-continuous",
    ]);
    const limit = state.graph.concepts[0]!;
    expect(limit.spans.map((s) => s.section)).toEqual(["1.1 Approaching a value", "2.2 The derivative"]);
    expect(limit.spans[0]).toEqual({ source: "calc", chapter: "Chapter 1. Limits", section: "1.1 Approaching a value", pages: { from: 1, to: 1 } });
    expect(state.graph.edges).toContainEqual({ from: "calc/limit", to: "calc/derivative", kind: "prereq", assertedBy: [{ by: "agent", id: "lara-bok" }] });
    expect(state.justifications).toHaveLength(6);
    expect(state.graph.problems).toHaveLength(3);
    expect(state.graph.problems[0]!.answer).toEqual({ kind: "free", value: "6", check: { method: "person" } });
    expect(state.graph.problems[0]!.solution).toEqual([{ kind: "text", text: "The book gives the answer: right after Exercise 1.1, page 2." }]);
    expect(state.refused).toEqual([]);
    expect(state.windowsDone).toBe(6);
    expect(JSON.parse(store.files.get("job.json")!).windowsDone).toBe(6);
    expect(text(model.requests[1]!.messages[0]!)).toContain("- Limit (definition)");
    expect(model.requests[0]!.json?.name).toBe("book_window");
  });

  test("a refused answer is asked again once with the faults, and the second answer is kept", async () => {
    const bad: WindowAnswer = { ...goodAnswers[0]!, links: [{ from: "Limit", kind: "uses", to: "Epsilon", sentence: "x" }] };
    const model = fakeModel([answerStep(bad), ...goodAnswers.map(answerStep)]);
    const state = await runBook({ book: calcBook(), model, statePath: "j", store: memoryStore() });
    expect(model.requests).toHaveLength(7);
    const retry = model.requests[1]!.messages;
    expect(retry.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(text(retry[2]!)).toContain('names "Epsilon", which is not a concept');
    expect(state.refused).toEqual([]);
    expect(state.usage.calls).toBe(7);
  });

  test("the checker's faults refuse an answer: a prereq cycle and a too-long one_line", async () => {
    const last = goodAnswers[5]!;
    const cyc: WindowAnswer = {
      ...last,
      links: [...last.links, { from: "Differentiable implies continuous", kind: "prereq", to: "Continuity", sentence: "x" }],
    };
    const long: WindowAnswer = { ...goodAnswers[0]!, concepts: [{ ...goodAnswers[0]!.concepts[0]!, one_line: "x ".repeat(60) }] };
    const model = fakeModel([long, ...goodAnswers.slice(0, 5), cyc, cyc].map(answerStep));
    const state = await runBook({ book: calcBook(), model, statePath: "j", store: memoryStore() });
    expect(text(model.requests[1]!.messages[2]!)).toContain("one_line has 120 characters");
    expect(text(model.requests[7]!.messages[2]!)).toContain("prereq edges form a cycle");
    expect(state.refused.map((r) => r.window)).toEqual([5]);
    expect(state.graph.concepts.some((c) => c.id === "calc/differentiable-implies-continuous")).toBe(false);
    expect(checkGraph(state.graph)).toEqual([]);
    expect(state.windowsDone).toBe(6);
  });

  test("an answer that is not the schema is refused and retried", async () => {
    const model = fakeModel([{ text: "not json" }, ...goodAnswers.map(answerStep)]);
    const state = await runBook({ book: calcBook(), model, statePath: "j", store: memoryStore() });
    expect(text(model.requests[1]!.messages[2]!)).toContain("expected object");
    expect(state.refused).toEqual([]);
  });

  test("a source that may not be shared refuses copied runs; a shareable one keeps them", async () => {
    const copied: WindowAnswer = {
      ...goodAnswers[0]!,
      concepts: [{ ...goodAnswers[0]!.concepts[0]!, short: "The limit does not care about the value f(a) itself." }],
    };
    const priv = calcBook({ licence: "owned-private", redistributable: false });
    const m1 = fakeModel([answerStep(copied), ...goodAnswers.map(answerStep)]);
    const s1 = await runBook({ book: priv, model: m1, statePath: "j", store: memoryStore() });
    expect(text(m1.requests[1]!.messages[2]!)).toContain("copies 10 words in a row");
    expect(s1.graph.concepts[0]!.short).toBe(goodAnswers[0]!.concepts[0]!.short);
    expect(m1.requests[0]!.system).toContain("Never copy more than 8 words in a row");

    const m2 = fakeModel([copied, ...goodAnswers.slice(1)].map(answerStep));
    const s2 = await runBook({ book: calcBook(), model: m2, statePath: "j", store: memoryStore() });
    expect(s2.graph.concepts[0]!.short).toBe(copied.concepts[0]!.short);
  });

  test("after a stop the run goes on from the first window not done, without asking twice", async () => {
    const store = memoryStore();
    const stop = new ModelError({ kind: "refused-by-limits", message: "maxCalls 2 reached" });
    const first = fakeModel([answerStep(goodAnswers[0]!), answerStep(goodAnswers[1]!), stop]);
    await expect(runBook({ book: calcBook(), model: first, statePath: "j", store })).rejects.toThrow("maxCalls 2 reached");
    expect(JSON.parse(store.files.get("j")!).windowsDone).toBe(2);

    const second = fakeModel(goodAnswers.slice(2).map(answerStep));
    const resumed = await runBook({ book: calcBook(), model: second, statePath: "j", store });
    expect(second.requests).toHaveLength(4);
    const whole = await runBook({ book: calcBook(), model: fakeModel(goodAnswers.map(answerStep)), statePath: "k", store: memoryStore() });
    expect(resumed.graph).toEqual(whole.graph);
  });

  test("a state of another book or other settings is refused", async () => {
    const store = memoryStore();
    await runBook({ book: calcBook(), model: fakeModel(goodAnswers.map(answerStep)), statePath: "j", store });
    const other = { ...calcBook(), text: "# Other\nText." };
    await expect(runBook({ book: other, model: fakeModel([]), statePath: "j", store })).rejects.toThrow("another book");
    await expect(runBook({ book: calcBook(), model: fakeModel([]), statePath: "j", store, maxQuotedWords: 3 })).rejects.toThrow("another book");
  });

  test("a source whose licence forbids what it claims is refused before any call", async () => {
    const model = fakeModel([]);
    const book = calcBook({ licence: "owned-private", redistributable: true });
    await expect(runBook({ book, model, statePath: "j", store: memoryStore() })).rejects.toThrow("licence");
    expect(model.requests).toHaveLength(0);
  });
});
