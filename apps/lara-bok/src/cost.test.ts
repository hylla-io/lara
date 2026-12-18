import { describe, expect, test } from "bun:test";
import { emptyGraph } from "karta";
import { estimateBookCost, estimateJoinCost, formatEstimate } from "./cost.ts";
import { calcBook } from "./sample.test-support.ts";

describe("estimateBookCost", () => {
  test("windows times tokens per window, with prices and a worst case", () => {
    const e = estimateBookCost(calcBook(), {}, { prices: { usdPerMillionInput: 3, usdPerMillionOutput: 15 } });
    expect(e.windows).toBe(6);
    expect(e.calls).toBe(6);
    expect(e.worstCaseCalls).toBe(12);
    expect(e.outputTokens).toBe(9000);
    expect(e.inputTokens).toBeGreaterThan(6 * 750);
    expect(e.costUsd).toBeCloseTo((e.inputTokens * 3 + 9000 * 15) / 1e6, 10);
    expect(e.worstCaseInputTokens).toBe(2 * e.inputTokens + 9000);
  });

  test("windows already done cost nothing", () => {
    expect(estimateBookCost(calcBook(), {}, { fromWindow: 4 }).windows).toBe(2);
  });

  test("formatEstimate says when the cost is unknown", () => {
    expect(formatEstimate(estimateBookCost(calcBook(), {})).join("\n")).toContain("unknown (no prices given)");
  });
});

describe("estimateJoinCost", () => {
  test("no candidates, no calls", () => {
    expect(estimateJoinCost(emptyGraph()).calls).toBe(0);
  });
});
