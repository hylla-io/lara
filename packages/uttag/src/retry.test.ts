import { describe, expect, test } from "bun:test";
import { isModelError, ModelError, parseRetryAfter, providerName, refusedBeforeUse } from "./errors.ts";
import { memoryLedger } from "./ledger.ts";
import { withLimits } from "./limits.ts";
import { connectionTransport } from "./connection-transport.ts";
import { openAiChat, openAiCompatible } from "./openai.ts";
import { retryWait, withFallbacks, withRetries } from "./retry.ts";
import type { Model, Request } from "./types.ts";

const ask = (): Request => ({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
const busy = (retryAfterMs?: number): ModelError =>
  new ModelError({ kind: "provider-error", status: 429, message: "the endpoint answered 429", ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });

/** A model that fails with the given errors in turn, then answers. */
function flaky(errors: unknown[]): Model & { calls: number } {
  const m = {
    calls: 0,
    async complete() {
      m.calls += 1;
      const e = errors.shift();
      if (e !== undefined) throw e;
      return { text: "ok", usage: { inputTokens: 1, outputTokens: 1 }, model: "m" };
    },
  };
  return m;
}

function clockAndSleep(): { now: () => number; sleep: (ms: number) => Promise<void>; waits: number[] } {
  let t = 0;
  const waits: number[] = [];
  return { now: () => t, sleep: async (ms) => void (waits.push(ms), (t += ms)), waits };
}

describe("withRetries", () => {
  test("a 429 is sent again after the backoff and the answer comes back", async () => {
    const c = clockAndSleep();
    const inner = flaky([busy(), busy()]);
    const seen: number[] = [];
    const r = await withRetries(inner, { ...c, onRetry: (n) => seen.push(n) }).complete(ask());
    expect(r.text).toBe("ok");
    expect(inner.calls).toBe(3);
    expect(c.waits).toEqual([1000, 2000]);
    expect(seen).toEqual([2, 3]);
  });

  test("Retry-After wins over a shorter backoff step", async () => {
    const c = clockAndSleep();
    await withRetries(flaky([busy(3000)]), c).complete(ask());
    expect(c.waits).toEqual([3000]);
  });

  test("at most four tries, then the last failure is thrown", async () => {
    const c = clockAndSleep();
    const inner = flaky([busy(), busy(), busy(), busy(), busy()]);
    const e = await withRetries(inner, c).complete(ask()).catch((x: unknown) => x);
    expect(isModelError(e, "provider-error")).toBe(true);
    expect(inner.calls).toBe(4);
    expect(c.waits).toEqual([1000, 2000, 4000]);
  });

  test("never waits past the total limit", async () => {
    const c = clockAndSleep();
    const inner = flaky([busy(10_000), busy(10_000)]);
    await withRetries(inner, c).complete(ask()).catch(() => undefined);
    // 10 s fits in 12 s; a second 10 s would end at 20 s.
    expect(c.waits).toEqual([10_000]);
    expect(inner.calls).toBe(2);
  });

  test("a failure that does not pass with time is not tried again", async () => {
    for (const e of [new ModelError({ kind: "provider-error", status: 400, message: "x" }), new ModelError({ kind: "bad-response", message: "x" }), new ModelError({ kind: "refused-by-limits", message: "x" })]) {
      const c = clockAndSleep();
      const inner = flaky([e]);
      await withRetries(inner, c).complete(ask()).catch(() => undefined);
      expect(inner.calls).toBe(1);
      expect(c.waits).toEqual([]);
    }
  });

  test("an aborted call is not tried again", async () => {
    const c = clockAndSleep();
    const ac = new AbortController();
    ac.abort();
    const inner = flaky([busy()]);
    await withRetries(inner, c).complete({ ...ask(), signal: ac.signal }).catch(() => undefined);
    expect(inner.calls).toBe(1);
  });

  test("retryWait, case by case", () => {
    const base = { tried: 1, elapsedMs: 0, maxTries: 4, delaysMs: [1000, 2000, 4000], maxTotalMs: 12_000 };
    const cases: [Partial<Parameters<typeof retryWait>[0]>, number | null][] = [
      [{ error: busy() }, 1000],
      [{ error: busy(), tried: 3 }, 4000],
      [{ error: busy(), tried: 4 }, null],
      [{ error: busy(5000) }, 5000],
      [{ error: busy(), elapsedMs: 11_500 }, null],
      [{ error: new ModelError({ kind: "provider-error", status: 503, message: "x" }) }, 1000],
      [{ error: new ModelError({ kind: "unreachable", message: "x" }) }, 1000],
      [{ error: new Error("x") }, null],
    ];
    for (const [over, want] of cases) expect(retryWait({ ...base, error: undefined, ...over })).toBe(want);
  });
});

describe("withFallbacks", () => {
  const named = (name: string, errors: unknown[]): Model & { calls: number } => {
    const m = flaky(errors);
    const inner = m.complete;
    return Object.assign(m, { complete: async (r: Request) => ({ ...(await inner(r)), model: name }) });
  };

  test("a final refusal of the first model sends the same request to the next, which is named", async () => {
    const first = named("a", [busy()]);
    const second = named("b", []);
    let told = 0;
    const r = await withFallbacks([first, second]).complete({ ...ask(), onRetry: () => (told += 1) });
    expect(r.model).toBe("b");
    expect([first.calls, second.calls, told]).toEqual([1, 1, 1]);
  });

  test("no fallback for the cap, a refused key, or an answer that did not read", async () => {
    for (const e of [new ModelError({ kind: "refused-by-limits", message: "x" }), new ModelError({ kind: "provider-error", status: 401, message: "x" }), new ModelError({ kind: "bad-response", message: "x" })]) {
      const second = named("b", []);
      await withFallbacks([named("a", [e]), second]).complete(ask()).catch(() => undefined);
      expect(second.calls).toBe(0);
    }
  });

  test("with one model it is that model; with none it refuses", () => {
    const m = named("a", []);
    expect(withFallbacks([m])).toBe(m);
    expect(() => withFallbacks([])).toThrow("at least one model");
  });

  test("retries tell the request too", async () => {
    const c = clockAndSleep();
    const told: number[] = [];
    await withRetries(flaky([busy()]), c).complete({ ...ask(), onRetry: (n) => told.push(n) });
    expect(told).toEqual([2]);
  });
});

describe("a call turned away before it ran costs nothing", () => {
  test("a 429 is booked at 0, not at the estimate, and does not eat the cap", async () => {
    const ledger = memoryLedger();
    const inner = flaky([busy(), busy(), busy()]);
    const limited = withLimits(inner, { ledger, now: () => 0, maxCostUsd: 0.1, estimateCostUsd: () => 0.05 });
    for (let i = 0; i < 3; i++) await limited.complete(ask()).catch(() => undefined);
    const entries = await ledger.entries();
    expect(entries.map((e) => [e.outcome, e.costUsd, e.costEstimateUsd])).toEqual([
      ["provider-error", 0, undefined],
      ["provider-error", 0, undefined],
      ["provider-error", 0, undefined],
    ]);
    // Three refusals later the cap still lets a real call through.
    expect((await limited.complete(ask())).text).toBe("ok");
  });

  test("a failure after the answer began keeps its estimate", async () => {
    const ledger = memoryLedger();
    const limited = withLimits(flaky([new ModelError({ kind: "bad-response", message: "x" })]), { ledger, now: () => 0, maxCostUsd: 1, estimateCostUsd: () => 0.05 });
    await limited.complete(ask()).catch(() => undefined);
    expect((await ledger.entries())[0]).toMatchObject({ outcome: "bad-response", costEstimateUsd: 0.05 });
  });

  test("refusedBeforeUse, case by case", () => {
    expect(refusedBeforeUse(busy())).toBe(true);
    expect(refusedBeforeUse(new ModelError({ kind: "provider-error", status: 500, message: "x" }))).toBe(true);
    expect(refusedBeforeUse(new ModelError({ kind: "provider-error", status: 500, message: "x", spent: { inputTokens: 3 } }))).toBe(false);
    expect(refusedBeforeUse(new ModelError({ kind: "provider-error", message: "inside a stream" }))).toBe(false);
    expect(refusedBeforeUse(new ModelError({ kind: "unreachable", message: "x" }))).toBe(false);
    expect(refusedBeforeUse(new Error("x"))).toBe(false);
  });
});

describe("Retry-After and the provider's name", () => {
  test("parseRetryAfter reads seconds and dates, and caps a long wait", () => {
    expect(parseRetryAfter("1")).toBe(1000);
    expect(parseRetryAfter("2.5")).toBe(2500);
    expect(parseRetryAfter("9999")).toBe(60_000);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 7_000)).toBe(3000);
    expect(parseRetryAfter("soon")).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  test("the fetch client carries Retry-After onto the error", async () => {
    const model = openAiCompatible({
      baseUrl: "https://example.test/v1",
      model: "m",
      apiKey: () => "k",
      structuredOutput: "prompt",
      fetch: (async () =>
        new Response(JSON.stringify({ error: { message: "q is temporarily rate-limited upstream", code: 429, metadata: { provider_name: "Wafer" } } }), { status: 429, headers: { "retry-after": "1" } })) as unknown as typeof fetch,
    });
    const e = await model.complete(ask()).catch((x: unknown) => x);
    expect(isModelError(e, "provider-error")).toBe(true);
    expect((e as ModelError).status).toBe(429);
    expect((e as ModelError).retryAfterMs).toBe(1000);
    expect(providerName(e)).toBe("Wafer");
  });

  test("the connection transport carries a host's Retry-After too", async () => {
    const t = connectionTransport({
      host: { request: async () => ({ status: 429, body: "{}", headers: { "Retry-After": "2" } }), cancel: async () => undefined },
      events: { addEventListener: () => undefined, removeEventListener: () => undefined },
      connection: "openrouter",
    });
    const e = await openAiChat({ transport: t, model: "m", structuredOutput: "prompt" }).complete(ask()).catch((x: unknown) => x);
    expect((e as ModelError).retryAfterMs).toBe(2000);
  });

  test("providerName reads only a plain short name", () => {
    const withName = (name: unknown) => new ModelError({ kind: "provider-error", status: 429, message: "x", detail: JSON.stringify({ error: { metadata: { provider_name: name } } }) });
    expect(providerName(withName("Sail Research"))).toBe("Sail Research");
    expect(providerName(withName("<b>x</b>"))).toBeUndefined();
    expect(providerName(withName(3))).toBeUndefined();
    expect(providerName(new ModelError({ kind: "provider-error", status: 429, message: "x", detail: "not json" }))).toBeUndefined();
  });
});
