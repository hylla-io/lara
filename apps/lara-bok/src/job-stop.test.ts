import { describe, expect, test } from "bun:test";
import { fakeModel } from "uttag";
import type { WindowAnswer } from "./answer.ts";
import type { LostCall } from "./calls.ts";
import { runBook } from "./job.ts";
import { answerStep, calcBook, goodAnswers } from "./sample.test-support.ts";
import { stopOnce } from "./cli.test-support.ts";
import { memoryStore } from "./state.ts";

const text = (m: { parts: readonly { type: string; text?: string }[] }): string => m.parts.map((p) => p.text ?? "").join("");

describe("runBook after a stop", () => {
  test("a window answered but not saved is not paid for again, and its usage is counted once", async () => {
    const files = memoryStore();
    const paid = goodAnswers.map((a) => ({ ...answerStep(a), usage: { inputTokens: 10, outputTokens: 1 } }));
    const first = fakeModel(paid);
    const crash = stopOnce(files, (p) => p === "j/state.json");
    await expect(runBook({ book: calcBook(), model: first, stateDir: "j", store: crash })).rejects.toThrow("stopped");
    expect(first.requests).toHaveLength(1);

    const second = fakeModel(paid.slice(1));
    const state = await runBook({ book: calcBook(), model: second, stateDir: "j", store: files });
    expect(second.requests).toHaveLength(5);
    expect(state.usage).toEqual({ calls: 6, inputTokens: 60, outputTokens: 6 });
    expect(state.graph.concepts[0]!.id).toBe("calc/limit");
  });

  test("a call stopped before its result is lost: told, counted at its estimate, and not sent again unless asked", async () => {
    const files = memoryStore();
    const crash = stopOnce(files, (p, t) => p === "j/calls.jsonl" && t.includes('"result"'));
    const first = fakeModel([answerStep(goodAnswers[0]!)]);
    const estimateUsd = (): number => 0.25;
    await expect(runBook({ book: calcBook(), model: first, stateDir: "j", store: crash, estimateUsd })).rejects.toThrow("stopped");

    const told: LostCall[][] = [];
    const onLost = async (l: readonly LostCall[]): Promise<void> => {
      told.push([...l]);
    };
    const blocked = fakeModel([]);
    await expect(runBook({ book: calcBook(), model: blocked, stateDir: "j", store: files, onLost })).rejects.toThrow("--retry-lost");
    expect(blocked.requests).toHaveLength(0);
    expect(told).toEqual([[{ id: "w0-a0-0", window: 0, attempt: 0, requests: 1, estimateUsd: 0.25, how: "stopped", tag: "lara-bok:window#w0-a0-0" }]]);
    expect(JSON.parse(files.files.get("j/state.json")!).usage).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0, lostCalls: 1, lostEstimateUsd: 0.25 });

    // Told once: the next start finds it closed as lost, and the window still waits for --retry-lost.
    await expect(runBook({ book: calcBook(), model: blocked, stateDir: "j", store: files, onLost })).rejects.toThrow("--retry-lost");
    expect(told).toHaveLength(1);

    const again = fakeModel(goodAnswers.map(answerStep));
    const state = await runBook({ book: calcBook(), model: again, stateDir: "j", store: files, onLost, retryLost: true });
    expect(again.requests).toHaveLength(6);
    expect(state.windowsDone).toBe(6);
    expect(state.usage.lostCalls).toBe(1);
  });

  test("a call log of another job is refused", async () => {
    const files = memoryStore();
    files.files.set("j/calls.jsonl", `${JSON.stringify({ v: 1, type: "intent", id: "x", key: "other", window: 0, attempt: 0, requests: 1, estimateUsd: 0 })}\n`);
    await expect(runBook({ book: calcBook(), model: fakeModel([]), stateDir: "j", store: files })).rejects.toThrow("another book");
  });
});

describe("runBook copy checks across windows", () => {
  const priv = calcBook({ licence: "owned-private", redistributable: false });

  test("text copied from an earlier window is refused, though the current window does not hold it", async () => {
    const earlier = "The limit does not care about the value f(a) itself.";
    const w1 = goodAnswers[1]!;
    const copied: WindowAnswer = { ...w1, concepts: [{ ...w1.concepts[0]!, short: earlier }, w1.concepts[1]!] };
    const model = fakeModel([goodAnswers[0]!, copied, ...goodAnswers.slice(1)].map(answerStep));
    const state = await runBook({ book: priv, model, stateDir: "j", store: memoryStore() });
    expect(text(model.requests[2]!.messages[2]!)).toContain('concept "One-sided limit" short copies more than 8 words in a row from an earlier part of the book');
    expect(state.refused).toEqual([]);
  });

});
