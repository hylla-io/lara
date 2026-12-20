import { describe, expect, test } from "bun:test";
import { isModelError, ModelError } from "./errors.ts";
import { fakeEmbedder, fakeModel } from "./fake.ts";
import { jsonlLedger, type LedgerFile, memoryLedger, totalByTag } from "./ledger.ts";
import { withEmbedLimits, withLimits } from "./limits.ts";
import { openAiEmbedder } from "./embed.ts";
import type { Request } from "./types.ts";

const ask = (tag?: string): Request => ({
  ...(tag !== undefined ? { tag } : {}),
  system: "SYS",
  messages: [
    {
      role: "user",
      parts: [
        { type: "text", text: "PROMPT TEXT" },
        { type: "image", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) },
      ],
    },
  ],
});

const answer = (cost: number) => ({ text: "ok", usage: { inputTokens: 5, outputTokens: 2, costUsd: cost } });
const clock = () => {
  let t = 1000;
  return () => (t += 1);
};

describe("withLimits", () => {
  test("refuses a call past maxCalls before sending it, and records every call", async () => {
    const inner = fakeModel([answer(0.1), answer(0.1)]);
    const ledger = memoryLedger();
    const model = withLimits(inner, { maxCalls: 2, ledger, now: clock() });
    await model.complete(ask("sort"));
    await model.complete(ask("sort"));
    const error = await model.complete(ask("sort")).catch((e: unknown) => e);
    expect(isModelError(error, "refused-by-limits")).toBe(true);
    expect(inner.requests).toHaveLength(2);
    const entries = await ledger.entries();
    expect(entries.map((e) => e.outcome)).toEqual(["ok", "ok", "refused-by-limits"]);
    expect(entries[0]).toEqual({
      at: 1001,
      tag: "sort",
      model: "fake",
      inputTokens: 5,
      outputTokens: 2,
      costUsd: 0.1,
      outcome: "ok",
    });
    expect(JSON.stringify(entries)).not.toContain("PROMPT TEXT");
    expect(JSON.stringify(entries)).not.toContain("SYS");
  });

  test("refuses when spend or the estimate would pass maxCostUsd", async () => {
    const cases: { name: string; spent: number[]; estimate: number; refused: boolean }[] = [
      { name: "under", spent: [0.3], estimate: 0.1, refused: false },
      { name: "estimate passes", spent: [0.3], estimate: 0.3, refused: true },
      { name: "already at cap", spent: [0.5], estimate: 0, refused: true },
    ];
    for (const c of cases) {
      const inner = fakeModel([...c.spent.map(answer), answer(0)]);
      const ledger = memoryLedger();
      const spend = withLimits(inner, { ledger, now: clock() });
      for (const _ of c.spent) await spend.complete(ask());
      const capped = withLimits(inner, {
        maxCostUsd: 0.5,
        ledger,
        now: clock(),
        estimateCostUsd: () => c.estimate,
      });
      const error = await capped.complete(ask()).catch((e: unknown) => e);
      expect(isModelError(error, "refused-by-limits"), c.name).toBe(c.refused);
      expect(inner.requests, c.name).toHaveLength(c.spent.length + (c.refused ? 0 : 1));
    }
  });

  test("concurrent calls cannot both take the last slot", async () => {
    const inner = fakeModel([answer(0), answer(0)]);
    const model = withLimits(inner, { maxCalls: 1, ledger: memoryLedger(), now: clock() });
    const results = await Promise.allSettled([model.complete(ask()), model.complete(ask())]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(inner.requests).toHaveLength(1);
  });

  test("allowedModels refuses other ids and models with no id", async () => {
    const ledger = memoryLedger();
    const allowed = withLimits(fakeModel([answer(0)], { id: "a" }), { allowedModels: ["a"], ledger, now: clock() });
    expect((await allowed.complete(ask())).text).toBe("ok");
    const other = withLimits(fakeModel([answer(0)], { id: "b" }), { allowedModels: ["a"], ledger, now: clock() });
    expect(isModelError(await other.complete(ask()).catch((e: unknown) => e), "refused-by-limits")).toBe(true);
    const noId = withLimits({ complete: async () => ({ ...answer(0), model: "z" }) }, { allowedModels: ["a"], ledger, now: clock() });
    expect(isModelError(await noId.complete(ask()).catch((e: unknown) => e), "refused-by-limits")).toBe(true);
  });

  test("a failed call is recorded with its kind and rethrown", async () => {
    const ledger = memoryLedger();
    const failure = new ModelError({ kind: "unreachable", message: "down" });
    const model = withLimits(fakeModel([failure]), { ledger, now: clock() });
    expect(await model.complete(ask("x")).catch((e: unknown) => e)).toBe(failure);
    expect((await ledger.entries())[0]?.outcome).toBe("unreachable");
  });

  test("a failed call to a model with one provider is booked with that provider; without one, with none", async () => {
    const ledger = memoryLedger();
    const failure = new ModelError({ kind: "provider-error", message: "busy", status: 529 });
    await withLimits(fakeModel([failure]), { ledger, now: clock(), provider: "anthropic-api" }).complete(ask("x")).catch(() => undefined);
    await withLimits(fakeModel([failure]), { ledger, now: clock() }).complete(ask("x")).catch(() => undefined);
    expect((await ledger.entries()).map((e) => [e.provider, e.outcome])).toEqual([["anthropic-api", "provider-error"], [undefined, "provider-error"]]);
  });

  test("recordContent keeps the prompt and image bytes", async () => {
    const ledger = memoryLedger();
    await withLimits(fakeModel([answer(0)]), { ledger, now: clock(), recordContent: true }).complete(ask());
    const entry = (await ledger.entries())[0];
    expect(entry?.system).toBe("SYS");
    expect(entry?.messages).toEqual([
      {
        role: "user",
        parts: [
          { type: "text", text: "PROMPT TEXT" },
          { type: "image", mediaType: "image/png", base64: "AQID" },
        ],
      },
    ]);
  });
});

describe("withLimits after the reply", () => {
  test("every request sent is counted: a two-request call counts two", async () => {
    const inner = fakeModel([{ ...answer(0.1), usage: { ...answer(0.1).usage, requests: 2 } }, answer(0.1)]);
    const ledger = memoryLedger();
    const model = withLimits(inner, { maxCalls: 3, ledger, now: clock() });
    await model.complete(ask());
    expect(totalByTag(await ledger.entries())[""]?.calls).toBe(2);
    await model.complete(ask());
    expect(isModelError(await model.complete(ask()).catch((e: unknown) => e), "refused-by-limits")).toBe(true);
    expect(inner.requests).toHaveLength(2);
  });

  test("a failed call's requests are counted from the error", async () => {
    const ledger = memoryLedger();
    const failure = new ModelError({ kind: "provider-error", message: "x", requests: 2 });
    await withLimits(fakeModel([failure]), { ledger, now: clock() }).complete(ask()).catch(() => undefined);
    expect((await ledger.entries())[0]?.requests).toBe(2);
  });

  test("a model that may send two requests reserves two before it sends", async () => {
    const inner = fakeModel([answer(0)]);
    const twice = { id: "fake", maxRequests: () => 2, complete: inner.complete };
    const model = withLimits(twice, { maxCalls: 1, ledger: memoryLedger(), now: clock() });
    expect(isModelError(await model.complete(ask()).catch((e: unknown) => e), "refused-by-limits")).toBe(true);
    expect(inner.requests).toHaveLength(0);
    expect(model.maxRequests?.(ask())).toBe(2);
  });

  test("a reply from a provider or model not allowed is a typed error, recorded with its cost", async () => {
    const cases = [
      { name: "other provider", reply: { provider: "Other", model: "m-1" }, refused: true },
      { name: "no provider", reply: { model: "m-1" }, refused: true },
      { name: "other model", reply: { provider: "Host", model: "m-2" }, refused: true },
      { name: "allowed", reply: { provider: "Host", model: "m-1" }, refused: false },
      { name: "a second model not allowed", reply: { provider: "Host", model: "m-1", models: ["m-1", "m-9"] }, refused: true },
      { name: "a second provider not allowed", reply: { provider: "Host", providers: ["Evil", "Host"], model: "m-1" }, refused: true },
      { name: "all allowed", reply: { provider: "Host", providers: ["Host"], model: "m-1", models: ["m-1"] }, refused: false },
    ];
    for (const c of cases) {
      const ledger = memoryLedger();
      const model = withLimits(fakeModel([{ ...answer(0.3), ...c.reply }]), {
        allowedProviders: ["Host"],
        allowedResponseModels: ["m-1"],
        ledger,
        now: clock(),
      });
      const result = await model.complete(ask()).catch((e: unknown) => e);
      expect(isModelError(result, "provider-not-allowed"), c.name).toBe(c.refused);
      const entries = await ledger.entries();
      expect(entries, c.name).toHaveLength(1);
      expect(entries[0]?.outcome, c.name).toBe(c.refused ? "provider-not-allowed" : "ok");
      expect(entries[0]?.costUsd, c.name).toBe(0.3);
    }
  });

  test("a missing cost is recorded as unknown, with the estimate, and counts at the estimate", async () => {
    const ledger = memoryLedger();
    const noCost = { text: "ok", usage: { inputTokens: 1, outputTokens: 1 } };
    const model = withLimits(fakeModel([noCost, noCost]), {
      ledger,
      now: clock(),
      maxCostUsd: 0.5,
      estimateCostUsd: () => 0.3,
    });
    await model.complete(ask());
    const entry = (await ledger.entries())[0];
    expect(entry?.costUsd).toBeUndefined();
    expect(entry?.costEstimateUsd).toBe(0.3);
    expect(totalByTag(await ledger.entries())[""]).toMatchObject({ costUsd: 0, unknownCostCalls: 1 });
    expect(isModelError(await model.complete(ask()).catch((e: unknown) => e), "refused-by-limits")).toBe(true);
  });

  test("maxCostUsd without estimateCostUsd refuses to run", () => {
    expect(() => withLimits(fakeModel([]), { maxCostUsd: 1, ledger: memoryLedger(), now: clock() })).toThrow(
      "maxCostUsd needs estimateCostUsd",
    );
  });

  test("a file ledger needs onLedgerError", () => {
    const file: LedgerFile = { append: async () => {}, read: async () => null };
    expect(() => withLimits(fakeModel([]), { ledger: jsonlLedger({ path: "/l", file }), now: clock() })).toThrow(
      "onLedgerError",
    );
  });

  test("a ledger write that fails after a good call keeps the response and records once", async () => {
    let appends = 0;
    const file: LedgerFile = {
      append: async () => {
        appends += 1;
        throw new Error("disk full");
      },
      read: async () => null,
    };
    const faults: unknown[] = [];
    const model = withLimits(fakeModel([answer(0.1)]), {
      ledger: jsonlLedger({ path: "/l", file }),
      now: clock(),
      onLedgerError: (e) => faults.push(e),
    });
    const res = await model.complete(ask());
    expect(res.text).toBe("ok");
    expect(appends).toBe(1);
    expect(faults.map((e) => (e as Error).message)).toEqual(["disk full"]);
  });
});

describe("ledgers", () => {
  test("jsonlLedger appends one JSON line per call and reads them back", async () => {
    const files = new Map<string, string>();
    const file: LedgerFile = {
      append: async (path, text) => void files.set(path, (files.get(path) ?? "") + text),
      read: async (path) => files.get(path) ?? null,
    };
    const ledger = jsonlLedger({ path: "/l.jsonl", file });
    expect(await ledger.entries()).toEqual([]);
    const model = withLimits(fakeModel([answer(0.25), answer(0.5)]), { ledger, now: clock(), maxCalls: 5, onLedgerError: () => {} });
    await model.complete(ask("a"));
    await model.complete(ask("b"));
    expect(files.get("/l.jsonl")?.trim().split("\n")).toHaveLength(2);
    expect(totalByTag(await ledger.entries())).toEqual({
      a: { calls: 1, inputTokens: 5, outputTokens: 2, costUsd: 0.25, unknownCostCalls: 0 },
      b: { calls: 1, inputTokens: 5, outputTokens: 2, costUsd: 0.5, unknownCostCalls: 0 },
    });
    files.set("/l.jsonl", "{not json\n");
    await expect(ledger.entries()).rejects.toThrow("line 1");
  });

  test("totalByTag skips refusals and groups untagged calls under the empty tag", () => {
    const base = { at: 0, model: "m", inputTokens: 1, outputTokens: 1 };
    expect(
      totalByTag([
        { ...base, outcome: "ok", costUsd: 1 },
        { ...base, outcome: "provider-error" },
        { ...base, outcome: "refused-by-limits", tag: "t" },
      ]),
    ).toEqual({ "": { calls: 2, inputTokens: 2, outputTokens: 2, costUsd: 1, unknownCostCalls: 1 } });
  });
});

describe("one gate per ledger", () => {
  test("a chat call and an embed call at the same moment cannot both take the last slot", async () => {
    const ledger = memoryLedger();
    const inner = fakeModel([answer(0)]);
    const embedder = fakeEmbedder({ id: "e" });
    const chat = withLimits(inner, { maxCalls: 1, ledger, now: clock() });
    const embed = withEmbedLimits(embedder, { maxCalls: 1, ledger, now: clock() });
    const results = await Promise.allSettled([chat.complete(ask()), embed.embed({ texts: ["x"] })]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(inner.requests.length + embedder.requests.length).toBe(1);
  });

  test("the same holds for a cost cap: two estimates cannot both fit the last room", async () => {
    const ledger = memoryLedger();
    const inner = fakeModel([answer(0.3)]);
    const embedder = fakeEmbedder({ id: "e" });
    const chat = withLimits(inner, { maxCostUsd: 0.5, estimateCostUsd: () => 0.3, ledger, now: clock() });
    const embed = withEmbedLimits(embedder, { maxCostUsd: 0.5, estimateCostUsd: () => 0.3, ledger, now: clock() });
    const results = await Promise.allSettled([embed.embed({ texts: ["x"] }), chat.complete(ask())]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("an embed that fails partway", () => {
  /** Two batches: the first answers with a reported cost, the second fails. */
  const halfway = (second: { status: number; body: unknown }) =>
    openAiEmbedder({
      baseUrl: "https://example.test/v1",
      model: "m",
      apiKey: () => "k",
      maxBatchItems: 1,
      fetch: (async (_url: unknown, init?: RequestInit) => {
        const input = (JSON.parse(String(init?.body)) as { input: string[] }).input;
        if (input[0] === "two") return new Response(JSON.stringify(second.body), { status: second.status });
        return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }], model: "m", usage: { prompt_tokens: 4, cost: 0.002 } }));
      }) as unknown as typeof fetch,
    });

  test("records the real spend of the batches that succeeded", async () => {
    const ledger = memoryLedger();
    const embed = withEmbedLimits(halfway({ status: 500, body: "down" }), { ledger, now: clock(), maxCostUsd: 1, estimateCostUsd: () => 0.01 });
    const error = await embed.embed({ texts: ["one", "two"] }).catch((e: unknown) => e);
    expect(isModelError(error, "provider-error")).toBe(true);
    const entry = (await ledger.entries())[0];
    expect(entry).toMatchObject({ outcome: "provider-error", requests: 2, inputTokens: 4, costUsd: 0.002, costEstimateUsd: 0.01 });
  });

  test("the cap still counts such a call at no less than its estimate", async () => {
    const ledger = memoryLedger();
    const embed = withEmbedLimits(halfway({ status: 500, body: "down" }), { ledger, now: clock(), maxCostUsd: 0.015, estimateCostUsd: () => 0.01 });
    await embed.embed({ texts: ["one", "two"] }).catch(() => undefined);
    // 0.01 counted for the failed call (not just its 0.002), so another 0.01 would pass 0.015.
    expect(isModelError(await embed.embed({ texts: ["one"] }).catch((e: unknown) => e), "refused-by-limits")).toBe(true);
  });
});

describe("reservations shared by ledger file", () => {
  /** A model whose calls wait until the test answers them. */
  function heldModel() {
    const waiting: Array<() => void> = [];
    const model = {
      calls: 0,
      complete(): Promise<{ text: string; model: string; usage: { inputTokens: number; outputTokens: number; costUsd: number } }> {
        model.calls += 1;
        return new Promise((resolve) => waiting.push(() => resolve({ text: "ok", model: "m", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } })));
      },
    };
    return { model, answerAll: () => waiting.splice(0).forEach((w) => w()) };
  }

  test("two ledger objects over one file share one gate: two calls at once cannot both take the last slot", async () => {
    const files = new Map<string, string>();
    const file: LedgerFile = {
      append: async (p, t) => void files.set(p, (files.get(p) ?? "") + t),
      read: async (p) => files.get(p) ?? null,
    };
    // The same file named two ways, through two ledger objects, as two parts of a server open it.
    const a = jsonlLedger({ path: "/data/shared-ledger.jsonl", file });
    const b = jsonlLedger({ path: "/data/x/../shared-ledger.jsonl", file });
    expect(a.key).toBe(b.key);
    const held = heldModel();
    const one = withLimits(held.model, { maxCalls: 1, ledger: a, now: clock(), onLedgerError: () => {} });
    const two = withLimits(held.model, { maxCalls: 1, ledger: b, now: clock(), onLedgerError: () => {} });
    const first = one.complete(ask());
    const second = two.complete(ask()).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 5));
    held.answerAll();
    await first;
    expect(isModelError(await second, "refused-by-limits")).toBe(true);
    expect(held.model.calls).toBe(1);
  });

  test("memory ledgers keep a gate each, by object", () => {
    expect(memoryLedger().key).toBeUndefined();
  });
});
