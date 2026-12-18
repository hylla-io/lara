import { describe, expect, test } from "bun:test";
import { blockedWindows, type CallLine, jobFiles, type LostCall, lostCalls, missingFromLedger, readCalls, recordedAnswers, sentCalls } from "./calls.ts";

const intent = (id: string, window: number, attempt = 0): CallLine => ({ v: 1, type: "intent", id, key: "k", window, attempt, requests: 1, estimateUsd: 0.5 });
const ok = (id: string, text: string): CallLine => ({
  v: 1, type: "result", id, outcome: "ok", text, json: { text }, usage: { requests: 1, inputTokens: 2, outputTokens: 3 },
});
const closed = (id: string, outcome: "error" | "not-sent" | "lost"): CallLine => ({ v: 1, type: "result", id, outcome });

describe("the call log", () => {
  test("the job's files sit in its state folder", () => {
    expect(jobFiles("run/a")).toEqual({ state: "run/a/state.json", calls: "run/a/calls.jsonl", ledger: "run/a/ledger.jsonl" });
  });

  test("a line cut mid-write and a line of another shape are left out", () => {
    const text = `${JSON.stringify(intent("a", 0))}\n{"v":1,"type":"intent","id":"b"\n${JSON.stringify({ v: 1, type: "result", id: "a", outcome: "maybe" })}\n`;
    expect(readCalls(text)).toEqual([intent("a", 0)]);
    expect(readCalls(null)).toEqual([]);
  });

  test("an intent with no result is lost; any result closes it", () => {
    const lines = [intent("a", 0), ok("a", "x"), intent("b", 1), closed("b", "error"), intent("c", 2), intent("d", 2, 1), closed("d", "not-sent")];
    expect(lostCalls(lines)).toEqual([{ id: "c", window: 2, attempt: 0, requests: 1, estimateUsd: 0.5 }]);
  });

  test("a window whose newest call is open or lost is blocked; a newer call frees it", () => {
    expect([...blockedWindows([intent("a", 0), intent("b", 1), closed("b", "lost"), intent("c", 2), closed("c", "error")])]).toEqual([0, 1]);
    expect([...blockedWindows([intent("a", 0), closed("a", "lost"), intent("b", 0), ok("b", "x")])]).toEqual([]);
  });

  test("calls sent count every intent but those limits refused before sending", () => {
    expect(sentCalls([intent("a", 0), ok("a", "x"), intent("b", 1), closed("b", "not-sent"), intent("c", 1), intent("d", 2), closed("d", "lost")])).toBe(3);
  });

  test("only the newest lost calls beyond the ledger's entries are missing from it", () => {
    const lost: LostCall[] = ["x", "y"].map((id, i) => ({ id, window: i, attempt: 0, requests: 1, estimateUsd: 1 }));
    expect(missingFromLedger(lost, 5, 3).map((l) => l.id)).toEqual(["x", "y"]);
    expect(missingFromLedger(lost, 5, 4).map((l) => l.id)).toEqual(["y"]);
    expect(missingFromLedger(lost, 5, 5)).toEqual([]);
    expect(missingFromLedger(lost, 5, 9)).toEqual([]);
  });

  test("the newest answer of each window and attempt is kept", () => {
    const got = recordedAnswers([intent("a", 0), ok("a", "old"), intent("b", 0), ok("b", "new"), intent("c", 0, 1), closed("c", "error")]);
    expect([...got.keys()]).toEqual(["0:0"]);
    expect(got.get("0:0")).toMatchObject({ text: "new" });
  });
});
