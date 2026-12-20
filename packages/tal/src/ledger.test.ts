import { describe, expect, test } from "bun:test";
import { listenCallEntry, speechEntry, speechTotals, withinCap, type SpeechLedgerEntry } from "./ledger.ts";

const turn = (over: Partial<Omit<SpeechLedgerEntry, "tag" | "costUsd">> = {}): SpeechLedgerEntry =>
  speechEntry({
    at: 1000,
    listener: "whisper-large-v3@openrouter",
    model: "openai/whisper-large-v3",
    route: "mac",
    fixer: "chat",
    fixerModel: "m",
    sentContext: true,
    terms: 12,
    seconds: 30,
    listen: { usd: 0.000225, kind: "estimated" },
    fix: { usd: 0.0001, kind: "reported", inputTokens: 700, outputTokens: 60 },
    fixResult: "fixed",
    outcome: "ok",
    ...over,
  });

describe("speechEntry", () => {
  test("sums the parts when all are known; holds no text", () => {
    const e = turn();
    expect(e.tag).toBe("speech");
    expect(e.costUsd).toBeCloseTo(0.000325, 12);
    for (const key of ["text", "raw", "transcript", "audio"]) expect(Object.keys(e)).not.toContain(key);
    expect(turn({ fix: { usd: null, kind: "unknown" } }).costUsd).toBeUndefined();
  });
});

describe("listenCallEntry", () => {
  test("the listener's call in uttag's ledger shape: an estimate is kept apart from a reported cost", () => {
    expect(listenCallEntry(turn(), "Together")).toEqual({ at: 1000, tag: "speech-listen", model: "openai/whisper-large-v3", provider: "Together", inputTokens: 0, outputTokens: 0, costEstimateUsd: 0.000225, outcome: "ok" });
    expect(listenCallEntry(turn({ listen: { usd: 0.0005, kind: "reported", inputTokens: 83, outputTokens: 30 } }))?.costUsd).toBe(0.0005);
    expect(listenCallEntry(turn({ outcome: "busy" }))?.outcome).toBe("provider-error");
    expect(listenCallEntry(turn({ outcome: "cancelled" }))?.outcome).toBe("aborted");
  });

  test("nothing for Apple dictation or a capture failure", () => {
    const { model: _m, ...noModel } = turn();
    expect(listenCallEntry(turn({ route: "system", listener: "apple-dictation" }))).toBeNull();
    expect(listenCallEntry(speechEntry({ ...noModel, route: "system" }))).toBeNull();
    expect(listenCallEntry(turn({ outcome: "permission-denied" }))).toBeNull();
  });
});

describe("totals and the daily cap", () => {
  const day = [turn({ at: 10 }), turn({ at: 20, seconds: 60, fix: { usd: null, kind: "unknown" } }), turn({ at: 30, route: "system", listener: "apple-dictation", seconds: 100 }), turn({ at: 99 })];
  test("the turns of a day, Apple dictation left out", () => {
    const t = speechTotals(day, 0, 50);
    expect(t.turns).toBe(2);
    expect(t.seconds).toBe(90);
    expect(t.usd).toBeCloseTo(0.000325, 12);
    expect(t.unknownCostTurns).toBe(1);
  });

  test("a turn that would pass the cap is refused in plain words", () => {
    const t = speechTotals(day, 0, 50);
    expect(withinCap(t, { seconds: 600 }, 120, null)).toEqual({ ok: true });
    expect(withinCap(t, { seconds: 120 }, 60, null)).toEqual({ ok: false, words: "Today's speech limit of 2 minutes is used up. It resets at midnight." });
    expect(withinCap(t, { usd: 0.0005 }, 30, 0.0002)).toEqual({ ok: false, words: "Today's speech spending limit of $0.00 is reached. It resets at midnight." });
    expect(withinCap(t, {}, 600, 1)).toEqual({ ok: true });
  });
});
