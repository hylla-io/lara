import { describe, expect, test } from "bun:test";
import { fakeModel, ModelError } from "uttag";
import type { WindowAnswer } from "./answer.ts";
import { WITHHELD } from "./call-log.ts";
import type { LostCall } from "./calls.ts";
import { stopOnce } from "./cli.test-support.ts";
import { runBook } from "./job.ts";
import { answerStep, calcBook, goodAnswers } from "./sample.test-support.ts";
import { memoryStore } from "./state.ts";

const text = (m: { parts: readonly { type: string; text?: string }[] }): string => m.parts.map((p) => p.text ?? "").join("");
const priv = calcBook({ licence: "owned-private", redistributable: false });
const earlier = "The limit does not care about the value f(a) itself. The function may not even be defined at a.";
const copying: WindowAnswer = { ...goodAnswers[0]!, concepts: [{ ...goodAnswers[0]!.concepts[0]!, short: earlier }] };

describe("runBook, a call that threw after it was sent", () => {
  test("is possibly paid: told, counted at its estimate, and not sent again unless asked", async () => {
    const files = memoryStore();
    const estimateUsd = (): number => 0.25;
    const timeout = fakeModel([new ModelError({ kind: "unreachable", message: "the request timed out" })]);
    await expect(runBook({ book: calcBook(), model: timeout, stateDir: "j", store: files, estimateUsd })).rejects.toThrow("timed out");

    const told: LostCall[][] = [];
    const onLost = async (l: readonly LostCall[]): Promise<void> => {
      told.push([...l]);
    };
    const blocked = fakeModel([]);
    await expect(runBook({ book: calcBook(), model: blocked, stateDir: "j", store: files, onLost })).rejects.toThrow("--retry-lost");
    expect(blocked.requests).toHaveLength(0);
    expect(told).toEqual([[{ id: "w0-a0-0", window: 0, attempt: 0, requests: 1, estimateUsd: 0.25, how: "failed", tag: "lara-bok:window#w0-a0-0" }]]);
    expect(JSON.parse(files.files.get("j/state.json")!).usage).toEqual({ calls: 0, inputTokens: 0, outputTokens: 0, lostCalls: 1, lostEstimateUsd: 0.25 });

    await expect(runBook({ book: calcBook(), model: blocked, stateDir: "j", store: files, onLost })).rejects.toThrow("--retry-lost");
    expect(told).toHaveLength(1);
    const again = fakeModel(goodAnswers.map(answerStep));
    expect((await runBook({ book: calcBook(), model: again, stateDir: "j", store: files, onLost, retryLost: true })).windowsDone).toBe(6);
    expect(again.requests).toHaveLength(6);
  });

  test("each call carries its id in its tag", async () => {
    const model = fakeModel(goodAnswers.map(answerStep));
    await runBook({ book: calcBook(), model, stateDir: "j", store: memoryStore() });
    expect(model.requests.map((r) => r.tag)).toEqual([0, 1, 2, 3, 4, 5].map((i) => `lara-bok:window#w${i}-a0-${2 * i}`));
  });
});

describe("runBook, a refused answer in the call log", () => {
  test("keeps only its hash and faults, never its text", async () => {
    const store = memoryStore();
    const model = fakeModel([copying, ...goodAnswers].map(answerStep));
    const state = await runBook({ book: priv, model, stateDir: "j", store });
    expect(state.refused).toEqual([]);
    const log = store.files.get("j/calls.jsonl")!;
    expect(log).not.toContain("does not care");
    const refused = log.split("\n").filter((l) => l.includes('"refused"')).map((l) => JSON.parse(l));
    expect(refused).toEqual([{
      v: 1, type: "result", id: "w0-a0-0", outcome: "refused", hash: expect.stringMatching(/^[0-9a-f]{8}$/), usage: { requests: 1, inputTokens: 0, outputTokens: 0 },
      faults: [expect.stringContaining('concept "Limit" short copies')],
    }]);
  });

  test("is not paid again on a resume; the retry goes out with its faults and without its text", async () => {
    const files = memoryStore();
    const crash = stopOnce(files, (p, t) => p === "j/calls.jsonl" && t.includes('"attempt":1'));
    const first = fakeModel([copying].map(answerStep));
    await expect(runBook({ book: priv, model: first, stateDir: "j", store: crash })).rejects.toThrow("stopped");
    const second = fakeModel(goodAnswers.map(answerStep));
    const state = await runBook({ book: priv, model: second, stateDir: "j", store: files });
    expect(state.windowsDone).toBe(6);
    expect(second.requests).toHaveLength(6);
    const retry = second.requests[0]!.messages;
    expect(retry.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(text(retry[1]!)).toBe(WITHHELD);
    expect(text(retry[2]!)).toContain('concept "Limit" short copies');
    expect(state.usage.calls).toBe(7);
  });
});
