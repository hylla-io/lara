import { describe, expect, test } from "bun:test";
import { blockedWindows, type CallLine, callTag, jobFiles, type LostCall, lostCalls, missingFromLedger, readCalls, recordedAnswers } from "./calls.ts";

const intent = (id: string, window: number, attempt = 0): CallLine => ({
  v: 1, type: "intent", id, key: "k", window, attempt, requests: 1, estimateUsd: 0.5, tag: callTag("t", id),
});
const usage = { requests: 1, inputTokens: 2, outputTokens: 3 };
const ok = (id: string, text: string): CallLine => ({ v: 1, type: "result", id, outcome: "ok", text, json: { text }, usage });
const refused = (id: string): CallLine => ({ v: 1, type: "result", id, outcome: "refused", hash: "0badc0de", faults: ["too long"], usage });
const closed = (id: string, outcome: "error" | "not-sent" | "lost"): CallLine => ({ v: 1, type: "result", id, outcome });

describe("the call log", () => {
  test("each pass's files sit in the state folder; the book pass keeps the plain names", () => {
    expect(jobFiles("run/a")).toEqual({ state: "run/a/state.json", calls: "run/a/calls.jsonl", ledger: "run/a/ledger.jsonl" });
    expect(jobFiles("run/a", "join").ledger).toBe("run/a/join-ledger.jsonl");
    expect(jobFiles("run/a", "problems")).toEqual({ state: "run/a/problems-state.json", calls: "run/a/problems-calls.jsonl", ledger: "run/a/problems-ledger.jsonl" });
  });

  test("a line cut mid-write and a line of another shape are left out", () => {
    const text = `${JSON.stringify(intent("a", 0))}\n{"v":1,"type":"intent","id":"b"\n${JSON.stringify({ v: 1, type: "result", id: "a", outcome: "maybe" })}\n${JSON.stringify({ v: 1, type: "result", id: "a", outcome: "refused", hash: "x", usage })}\n`;
    expect(readCalls(text)).toEqual([intent("a", 0)]);
    expect(readCalls(`${JSON.stringify(refused("a"))}\n`)).toEqual([refused("a")]);
    expect(readCalls(null)).toEqual([]);
  });

  test("an intent with no result, or whose result is an error, is lost; ok, refused, not-sent and lost close it", () => {
    const lines = [
      intent("a", 0), ok("a", "x"), intent("b", 1), closed("b", "error"), intent("c", 2), intent("d", 2, 1), closed("d", "not-sent"),
      intent("e", 3), closed("e", "error"), closed("e", "lost"), intent("f", 4), refused("f"),
    ];
    expect(lostCalls(lines)).toEqual([
      { id: "b", window: 1, attempt: 0, requests: 1, estimateUsd: 0.5, how: "failed", tag: "t#b" },
      { id: "c", window: 2, attempt: 0, requests: 1, estimateUsd: 0.5, how: "stopped", tag: "t#c" },
    ]);
  });

  test("a window whose newest call is open, failed or lost is blocked; a newer call frees it", () => {
    expect([...blockedWindows([intent("a", 0), intent("b", 1), closed("b", "lost"), intent("c", 2), closed("c", "error"), intent("d", 3), refused("d")])]).toEqual([0, 1, 2]);
    expect([...blockedWindows([intent("a", 0), closed("a", "lost"), intent("b", 0), ok("b", "x")])]).toEqual([]);
  });

  test("a lost call is missing from the ledger exactly when no entry carries its tag, whatever the order and count", () => {
    const lost: LostCall[] = ["x", "y", "z"].map((id, i) => ({ id, window: i, attempt: 0, requests: 1, estimateUsd: 1, how: "stopped", tag: callTag("t", id) }));
    const entries = [{ tag: "t#y", outcome: "ok" }, { tag: "t", outcome: "ok" }, { tag: "t#q", outcome: "ok" }, { tag: "t#z", outcome: "refused-by-limits" }, { outcome: "ok" }];
    expect(missingFromLedger(lost, entries).map((l) => l.id)).toEqual(["x", "z"]);
    expect(missingFromLedger(lost, [...entries, { tag: "t#x", outcome: "timeout" }]).map((l) => l.id)).toEqual(["z"]);
    const old: LostCall = { id: "o", window: 0, attempt: 0, requests: 1, estimateUsd: 1, how: "stopped" };
    expect(missingFromLedger([old], [{ tag: "t", outcome: "ok" }])).toEqual([old]);
  });

  test("the newest answer, accepted or refused, of each window and attempt is kept", () => {
    const got = recordedAnswers([intent("a", 0), ok("a", "old"), intent("b", 0), ok("b", "new"), intent("c", 0, 1), closed("c", "error"), intent("d", 1), refused("d")]);
    expect([...got.keys()]).toEqual(["0:0", "1:0"]);
    expect(got.get("0:0")).toMatchObject({ text: "new" });
    expect(got.get("1:0")).toMatchObject({ outcome: "refused", faults: ["too long"] });
  });
});
