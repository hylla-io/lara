import { expect, test } from "bun:test";
import type { LedgerEntry } from "uttag";
import { callsBetween, costOf, isExplainerCall, metered, todayCost } from "./spend.ts";

const e = (at: number, over: Partial<LedgerEntry> = {}): LedgerEntry => ({ at, model: "m", inputTokens: 1, outputTokens: 1, outcome: "ok", ...over });

test("a cost is the sum of what the calls reported; a call with none is counted apart, a refused or embed call not at all", () => {
  expect(costOf([e(1, { costUsd: 0.01 }), e(2, { costUsd: 0.03 })], "reported")).toEqual({ usd: 0.04, calls: 2, unknownCalls: 0, kind: "reported" });
  expect(costOf([e(1), e(2, { costUsd: 0.02 }), e(3, { outcome: "refused-by-limits", costEstimateUsd: 9 }), e(4, { operation: "embed", costUsd: 1 })], "list-price-subscription")).toEqual({ usd: 0.02, calls: 2, unknownCalls: 1, kind: "list-price-subscription" });
  // An estimate is never shown as a cost.
  expect(costOf([e(1, { costEstimateUsd: 0.05 })], "reported")).toEqual({ usd: null, calls: 1, unknownCalls: 1, kind: "reported" });
});

test("one answer's cost is its route's calls between its start and end; the other route's calls are left out", async () => {
  let clock = 100;
  const ledger: LedgerEntry[] = [e(50, { costUsd: 9, tag: "tutor" })];
  const meter = { kind: "reported" as const, now: () => clock, entries: async () => ledger };
  const done = await metered(meter, (x) => !isExplainerCall(x), async () => {
    ledger.push(e(101, { costUsd: 0.02, tag: "tutor" }), e(102, { costUsd: 0.5, tag: "explainer" }), e(103, { costUsd: 0.01, tag: "tutor-math-fix" }));
    clock = 110;
    return "answer";
  });
  expect(done.value).toBe("answer");
  expect(done.cost).toEqual({ usd: 0.03, calls: 2, unknownCalls: 0, kind: "reported" });
  expect(callsBetween(ledger, 101, 102, isExplainerCall).length).toBe(1);
  expect((await todayCost(meter))?.calls).toBe(4);
  expect(await todayCost(undefined)).toBeNull();
  const broken = { ...meter, entries: async () => Promise.reject(new Error("no file")) };
  expect((await metered(broken, () => true, async () => 1)).cost).toBeNull();
});
