import { describe, expect, test } from "bun:test";
import type { LedgerEntry } from "uttag";
import { explainerCalls, jobSpend, ledgerSpent, periodStarts, sumSince, tutorCalls, voiceSpent } from "./model-spend.ts";

const at = (y: number, m: number, d: number, h = 12): number => new Date(y, m - 1, d, h).getTime();
const entry = (when: number, costUsd: number | undefined, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  at: when, model: "m", inputTokens: 1, outputTokens: 1, outcome: "ok", ...(costUsd !== undefined ? { costUsd } : {}), ...extra,
});

describe("what each job's calls cost", () => {
  const now = at(2026, 12, 19, 15);

  test("the day and the month start at local midnight", () => {
    expect(periodStarts(now)).toEqual({ day: at(2026, 12, 19, 0), month: at(2026, 12, 1, 0) });
  });

  test("today and this month add the reported costs; a call that reported none is counted apart", () => {
    const spent = ledgerSpent([
      entry(at(2026, 12, 19, 9), 0.0002),
      entry(at(2026, 12, 19, 10), undefined),
      entry(at(2026, 12, 3), 0.01),
      entry(at(2026, 11, 30), 5),
      entry(at(2026, 12, 19, 11), 9, { outcome: "refused-by-limits" }),
      entry(at(2026, 12, 19, 11), 9, { outcome: "provider-not-allowed" }),
    ]);
    const s = jobSpend(spent, now);
    expect(s.today).toEqual({ usd: 0.0002, calls: 2, unknownCalls: 1, subscriptionCalls: 2 });
    expect(s.month.calls).toBe(3);
    expect(s.month.usd).toBeCloseTo(0.0102, 10);
  });

  test("no calls is no cost, not zero dollars", () => {
    expect(sumSince([], 0, now)).toEqual({ usd: null, calls: 0, unknownCalls: 0, subscriptionCalls: 0 });
  });

  test("the tutor's calls and the explainers' are told apart by tag", () => {
    const tutor = entry(now, 0.1, { tag: "tutor" });
    const made = entry(now, 0.2, { tag: "explainer" });
    const repair = entry(now, 0.3, { tag: "explainer-repair" });
    expect([tutor, made, repair].filter(tutorCalls)).toEqual([tutor]);
    expect([tutor, made, repair].filter(explainerCalls)).toEqual([made, repair]);
  });

  test("calls through Claude Code are counted as on the subscription; OpenRouter's are charged", () => {
    const s = jobSpend(ledgerSpent([entry(now, 0.04, { model: "opus" }), entry(now, 0.0002, { model: "qwen/qwen3.8-27b" })]), now);
    expect([s.today.calls, s.today.subscriptionCalls]).toEqual([2, 1]);
  });

  test("voice ledger lines read by their ISO time; a time that does not read is left out", () => {
    expect(voiceSpent([{ at: new Date(now).toISOString(), usd: 0.01 }, { at: "yesterday", usd: 1 }])).toEqual([{ at: now, usd: 0.01 }]);
  });
});
