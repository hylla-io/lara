import { describe, expect, test } from "bun:test";
import { isModelError, memoryLedger, type Model, ModelError, type Request, withLimits } from "uttag";
import { retryUnreachable } from "./retry.ts";

const ask: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "q" }] }], tag: "t#1" };
const unreachable = () => new ModelError({ kind: "unreachable", message: "could not reach u" });

/** A model that fails as each entry says, in order, then answers. */
function flaky(fails: (() => ModelError)[]): Model & { calls: number } {
  const m = {
    id: "flaky", calls: 0,
    async complete() {
      const fail = fails[m.calls++];
      if (fail !== undefined) throw fail();
      return { text: "ok", usage: { inputTokens: 1, outputTokens: 1 }, model: "flaky" };
    },
  };
  return m;
}

function pauses() {
  const slept: number[] = [];
  return { slept, sleep: async (ms: number) => void slept.push(ms) };
}

describe("retryUnreachable", () => {
  test("a call that could not reach its endpoint is sent again after a pause, and the reply counts every request", async () => {
    const inner = flaky([unreachable, unreachable]);
    const p = pauses();
    const told: string[] = [];
    const model = retryUnreachable(inner, { retries: 2, pauseMs: 30_000, sleep: p.sleep, onRetry: (n, of) => told.push(n + "/" + of) });
    const r = await model.complete(ask);
    expect(r.text).toBe("ok");
    expect(r.usage.requests).toBe(3);
    expect(inner.calls).toBe(3);
    expect(p.slept).toEqual([30_000, 30_000]);
    expect(told).toEqual(["1/3", "2/3"]);
    expect(model.maxRequests?.(ask)).toBe(3);
  });

  test("after the last attempt the failure is thrown, counting every request sent", async () => {
    const inner = flaky([unreachable, unreachable, unreachable, unreachable]);
    const p = pauses();
    const error = await retryUnreachable(inner, { retries: 2, pauseMs: 5, sleep: p.sleep }).complete(ask).catch((e: unknown) => e);
    expect(isModelError(error, "unreachable")).toBe(true);
    expect(isModelError(error) ? error.requests : 0).toBe(3);
    expect(inner.calls).toBe(3);
    expect(p.slept).toEqual([5, 5]);
  });

  test("any other failure is thrown at once, with no pause", async () => {
    for (const kind of ["provider-error", "bad-response", "refused-by-limits", "aborted"] as const) {
      const inner = flaky([() => new ModelError({ kind, message: kind })]);
      const p = pauses();
      const error = await retryUnreachable(inner, { retries: 2, pauseMs: 5, sleep: p.sleep }).complete(ask).catch((e: unknown) => e);
      expect(isModelError(error, kind), kind).toBe(true);
      expect(inner.calls, kind).toBe(1);
      expect(p.slept, kind).toEqual([]);
    }
  });

  test("outside withLimits, each attempt is its own ledger entry under the call's tag, at its estimate", async () => {
    const ledger = memoryLedger();
    const limited = withLimits(flaky([unreachable, unreachable, unreachable]), { ledger, now: () => 0, maxCostUsd: 10, estimateCostUsd: () => 0.07 });
    await retryUnreachable(limited, { retries: 2, pauseMs: 1, sleep: pauses().sleep }).complete(ask).catch(() => undefined);
    const entries = await ledger.entries();
    expect(entries.map((e) => [e.tag, e.outcome, e.costEstimateUsd])).toEqual([
      ["t#1", "unreachable", 0.07], ["t#1", "unreachable", 0.07], ["t#1", "unreachable", 0.07],
    ]);
  });
});
