import { describe, expect, test } from "bun:test";
import { batchStarts, EMBED_INPUT_SHAPE, openAiEmbedder } from "./embed.ts";
import { isModelError } from "./errors.ts";
import { fakeEmbedder, fakeModel, hashVector } from "./fake.ts";
import { fromEnv } from "./from-env.ts";
import { memoryLedger } from "./ledger.ts";
import { withEmbedLimits, withLimits } from "./limits.ts";
import { printedForms } from "./printed.test-support.ts";

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: { model: string; input: string[]; encoding_format: string; dimensions?: number; provider?: unknown };
}

/** Answers each request from the given function of its inputs, as the embeddings endpoint does. */
function fakeFetch(answer: (input: string[], n: number) => { status: number; body: unknown }) {
  const seen: Seen[] = [];
  const impl = async (url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Seen["body"];
    seen.push({ url: String(url), headers: init?.headers as Record<string, string>, body });
    const reply = answer(body.input, seen.length);
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status });
  };
  return { seen, fetch: impl as unknown as typeof fetch };
}

/** The documented reply: { object: "list", data: [{ object, index, embedding }], model, usage }. */
const listReply = (input: string[], extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    object: "list",
    // Sent in reverse order, so the reader must place each by its index.
    data: input.map((t, index) => ({ object: "embedding", index, embedding: [t.length, index, 1] })).reverse(),
    model: "text-embedding-3-small",
    usage: { prompt_tokens: input.length * 2, total_tokens: input.length * 2 },
    ...extra,
  },
});

/** OpenRouter's reply to a list mixing bare strings and content objects (shape as seen in real calls). */
const OPENROUTER_UNION_400 = {
  error: {
    code: 400,
    message: '[{"code":"invalid_union","unionErrors":[{"issues":[{"code":"invalid_type","expected":"string","received":"object","path":["input",1],"message":"Expected string, received object"}]}],"path":["input"],"message":"Invalid input"}]',
  },
};

describe("batchStarts", () => {
  test("cuts by item count and by characters, and a long text goes alone", () => {
    const cases: { texts: string[]; items: number; chars: number; starts: number[] }[] = [
      { texts: [], items: 2, chars: 10, starts: [] },
      { texts: ["a", "b", "c"], items: 2, chars: 100, starts: [0, 2] },
      { texts: ["aaaa", "bbbb", "cc"], items: 10, chars: 8, starts: [0, 2] },
      { texts: ["a", "x".repeat(50), "b"], items: 10, chars: 8, starts: [0, 1, 2] },
    ];
    for (const c of cases) expect(batchStarts(c.texts, c.items, c.chars), JSON.stringify(c)).toEqual(c.starts);
  });
});

describe("openAiEmbedder", () => {
  test("posts the documented body to {base}/embeddings and places vectors by index", async () => {
    const f = fakeFetch((input) => listReply(input, { provider: "OpenAI", usage: { prompt_tokens: 4, cost: 0.001 } }));
    const embedder = openAiEmbedder({
      baseUrl: "https://example.test/v1/",
      model: "text-embedding-3-small",
      apiKey: () => "k-123",
      allowedProviders: ["openai"],
      fetch: f.fetch,
    });
    const res = await embedder.embed({ texts: ["one", "three"], dimensions: 3 });
    expect(f.seen[0]?.url).toBe("https://example.test/v1/embeddings");
    expect(f.seen[0]?.headers.authorization).toBe("Bearer k-123");
    expect(f.seen[0]?.body).toEqual({
      model: "text-embedding-3-small",
      input: ["one", "three"],
      encoding_format: "float",
      dimensions: 3,
      provider: { only: ["openai"], allow_fallbacks: false },
    });
    expect(res.vectors.map((v) => [...v])).toEqual([
      [3, 0, 1],
      [5, 1, 1],
    ]);
    expect(res.model).toBe("text-embedding-3-small");
    expect(res.provider).toBe("OpenAI");
    expect(res.usage).toEqual({ inputTokens: 4, outputTokens: 0, costUsd: 0.001 });
    expect(embedder.id).toBe("text-embedding-3-small");
  });

  test("sends batches in order, sums usage, and counts the requests", async () => {
    const f = fakeFetch((input) => listReply(input));
    const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch, maxBatchItems: 2 });
    const texts = ["a", "bb", "ccc", "dddd", "eeeee"];
    expect(embedder.maxRequests?.({ texts })).toBe(3);
    const res = await embedder.embed({ texts });
    expect(f.seen.map((s) => s.body.input)).toEqual([["a", "bb"], ["ccc", "dddd"], ["eeeee"]]);
    expect(res.vectors.map((v) => v[0])).toEqual([1, 2, 3, 4, 5]);
    // No batch reported a cost, so the cost stays unknown.
    expect(res.usage).toEqual({ inputTokens: 10, outputTokens: 0, requests: 3 });
  });

  test("reads base64 float32 embeddings too", async () => {
    const floats = new Float32Array([0.5, -2]);
    const b64 = btoa(String.fromCharCode(...new Uint8Array(floats.buffer)));
    const f = fakeFetch(() => ({ status: 200, body: { data: [{ index: 0, embedding: b64 }], model: "m", usage: {} } }));
    const res = await openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch }).embed({ texts: ["x"] });
    expect([...(res.vectors[0] ?? [])]).toEqual([0.5, -2]);
  });

  test("a bad reply is a typed error whose printed forms hold neither the key nor the body", async () => {
    const cases: { name: string; reply: { status: number; body: unknown }; kind: string }[] = [
      { name: "http error", reply: { status: 401, body: "SECRET-BODY bad key" }, kind: "provider-error" },
      { name: "not json", reply: { status: 200, body: "SECRET-BODY" }, kind: "bad-response" },
      { name: "too few", reply: { status: 200, body: { data: [], note: "SECRET-BODY" } }, kind: "bad-response" },
      { name: "repeated index", reply: { status: 200, body: { data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [1] }] } }, kind: "bad-response" },
      { name: "wrong dimensions", reply: { status: 200, body: { data: [{ index: 0, embedding: [1] }, { index: 1, embedding: [1] }] } }, kind: "bad-response" },
    ];
    for (const c of cases) {
      const f = fakeFetch(() => c.reply);
      const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "sk-SECRET", fetch: f.fetch });
      const error = await embedder.embed({ texts: ["a", "b"], dimensions: 2 }).catch((e: unknown) => e);
      expect(isModelError(error), c.name).toBe(true);
      expect((error as { kind: string }).kind, c.name).toBe(c.kind);
      for (const form of printedForms(error)) {
        expect(form, c.name).not.toContain("SECRET");
      }
    }
  });

  test("a failure in a later batch says how many requests were sent", async () => {
    const f = fakeFetch((input, n) => (n === 2 ? { status: 500, body: "down" } : listReply(input)));
    const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch, maxBatchItems: 1 });
    const error = await embedder.embed({ texts: ["a", "b", "c"] }).catch((e: unknown) => e);
    expect(isModelError(error, "provider-error")).toBe(true);
    expect((error as { requests?: number }).requests).toBe(2);
    expect(f.seen).toHaveLength(2);
  });

  test("refuses empty texts and bad settings before sending anything", async () => {
    const f = fakeFetch((input) => listReply(input));
    const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch });
    expect(isModelError(await embedder.embed({ texts: ["a", ""] }).catch((e: unknown) => e), "unsupported")).toBe(true);
    expect(isModelError(await embedder.embed({ texts: ["a"], dimensions: 0 }).catch((e: unknown) => e), "unsupported")).toBe(true);
    expect(f.seen).toHaveLength(0);
    expect(() => openAiEmbedder({ baseUrl: "x", model: "m", apiKey: () => "k", maxBatchItems: 4096 })).toThrow("maxBatchItems");
  });

  test("an aborted call sends nothing", async () => {
    const f = fakeFetch((input) => listReply(input));
    const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch });
    const controller = new AbortController();
    controller.abort();
    const error = await embedder.embed({ texts: ["a"], signal: controller.signal }).catch((e: unknown) => e);
    expect(isModelError(error, "aborted")).toBe(true);
    expect(f.seen).toHaveLength(0);
  });
});

describe("withEmbedLimits", () => {
  test("shares one ledger and one call budget with the chat model", async () => {
    const ledger = memoryLedger();
    let t = 0;
    const now = () => (t += 1);
    const chat = withLimits(fakeModel([{ text: "ok", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } }]), { ledger, now, maxCalls: 3 });
    const inner = fakeEmbedder();
    const embed = withEmbedLimits({ ...inner, maxRequests: () => 3 }, { ledger, now, maxCalls: 3 });
    await chat.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
    // Three reserved plus one spent passes three, so this is refused before sending.
    const error = await embed.embed({ texts: ["SECRET TEXT"], tag: "index" }).catch((e: unknown) => e);
    expect(isModelError(error, "refused-by-limits")).toBe(true);
    expect(inner.requests).toHaveLength(0);
    const entries = await ledger.entries();
    expect(entries.map((e) => [e.operation ?? "chat", e.outcome])).toEqual([
      ["chat", "ok"],
      ["embed", "refused-by-limits"],
    ]);
    expect(JSON.stringify(entries)).not.toContain("SECRET TEXT");
  });

  test("records an embedding with its tag and cost, and refuses a provider not allowed", async () => {
    const ledger = memoryLedger();
    const now = () => 7;
    const embed = withEmbedLimits(fakeEmbedder({ id: "e" }), { ledger, now, recordContent: true });
    await embed.embed({ texts: ["two words"], tag: "index" });
    expect(await ledger.entries()).toEqual([
      {
        at: 7,
        tag: "index",
        operation: "embed",
        model: "e",
        inputTokens: 2,
        outputTokens: 0,
        costUsd: 0,
        outcome: "ok",
        messages: [{ role: "user", parts: [{ type: "text", text: "two words" }] }],
      },
    ]);
    const strict = withEmbedLimits(fakeEmbedder(), { ledger: memoryLedger(), now, allowedProviders: ["openai"] });
    expect(isModelError(await strict.embed({ texts: ["x"] }).catch((e: unknown) => e), "provider-not-allowed")).toBe(true);
  });

  test("maxCostUsd needs an estimate, as for chat", () => {
    expect(() => withEmbedLimits(fakeEmbedder(), { ledger: memoryLedger(), now: () => 0, maxCostUsd: 1 })).toThrow("estimateCostUsd");
  });
});

describe("fakeEmbedder", () => {
  test("gives the same unit vector for the same text, and fixed vectors where asked", async () => {
    const embedder = fakeEmbedder({ dimensions: 16, vectors: { near: Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0)) } });
    const a = await embedder.embed({ texts: ["Banach space", "Hilbert space", "near"] });
    const b = await embedder.embed({ texts: ["Banach space"] });
    expect([...(a.vectors[0] ?? [])]).toEqual([...(b.vectors[0] ?? [])]);
    expect([...(a.vectors[0] ?? [])]).not.toEqual([...(a.vectors[1] ?? [])]);
    const norm = Math.hypot(...(a.vectors[1] ?? []));
    expect(Math.abs(norm - 1)).toBeLessThan(1e-6);
    expect(a.vectors[2]?.[0]).toBe(1);
    expect(hashVector("x", 4)).toHaveLength(4);
    expect(embedder.requests).toHaveLength(2);
  });
});

describe("fromEnv embedders", () => {
  test("each embedder goes to its provider's /embeddings with the caller's model and its own key", async () => {
    const f = fakeFetch((input) => listReply(input));
    const made = fromEnv({ env: { OPENROUTER_API_KEY: "or-1", OPENAI_API_KEY: "sk-2", ANTHROPIC_API_KEY: "an-3" }, fetch: f.fetch });
    await made.openRouterEmbedder?.("openai/text-embedding-3-small").embed({ texts: ["a"] });
    await made.openAiEmbedder?.("text-embedding-3-large").embed({ texts: ["a"] });
    expect(f.seen.map((s) => [s.url, s.headers.authorization, s.body.model])).toEqual([
      ["https://openrouter.ai/api/v1/embeddings", "Bearer or-1", "openai/text-embedding-3-small"],
      ["https://api.openai.com/v1/embeddings", "Bearer sk-2", "text-embedding-3-large"],
    ]);
    expect(fromEnv({ env: {} }).openAiEmbedder).toBeUndefined();
    expect(() => made.openAiEmbedder?.(" ")).toThrow("a model name is required");
  });
});

describe("openAiEmbedder with pictures", () => {
  test("a text with a picture is one input of a text part and an image_url data URI; dimensions and provider pinning go too", async () => {
    const f = fakeFetch((input) => listReply((input as unknown[]).map((x) => (typeof x === "string" ? x : "picture"))));
    const embedder = openAiEmbedder({ baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-embedding-2", apiKey: () => "k", allowedProviders: ["google-vertex"], fetch: f.fetch });
    await embedder.embed({ texts: ["notes", "plain", ""], images: [{ mediaType: "image/png", data: "QUJD" }, undefined, { mediaType: "image/png", data: "REVG" }], dimensions: 3 });
    expect(f.seen[0]?.body as unknown).toEqual({
      model: "google/gemini-embedding-2",
      input: [
        { content: [{ type: "text", text: "notes" }, { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } }] },
        { content: [{ type: "text", text: "plain" }] },
        { content: [{ type: "image_url", image_url: { url: "data:image/png;base64,REVG" } }] },
      ],
      encoding_format: "float",
      dimensions: 3,
      provider: { only: ["google-vertex"], allow_fallbacks: false },
    });
  });

  test("a batch mixing a text alone and a picture is taken by an endpoint that, like OpenRouter, refuses a list mixing strings and objects", async () => {
    // OpenRouter's rule, seen in real calls: input is a list of strings or a list of content
    // objects; a list holding both is answered 400 invalid_union.
    const openRouterLike = fakeFetch((input) => {
      const list = input as unknown[];
      const strings = list.filter((x) => typeof x === "string").length;
      if (strings > 0 && strings < list.length) return { status: 400, body: OPENROUTER_UNION_400 };
      return listReply(list.map((x) => (typeof x === "string" ? x : "picture")));
    });
    const embedder = openAiEmbedder({ baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-embedding-2", apiKey: () => "k", fetch: openRouterLike.fetch });
    const res = await embedder.embed({ texts: ["a heading", "a sketch"], images: [undefined, { mediaType: "image/png", data: "QUJD" }] });
    expect(res.vectors).toHaveLength(2);
    expect((openRouterLike.seen[0]?.body.input as unknown[]).every((x) => typeof x === "object")).toBe(true);
    // The old shape, sent by hand, is what the fake refuses: it keeps the real rule.
    const old = await openRouterLike.fetch("https://openrouter.ai/api/v1/embeddings", { method: "POST", body: JSON.stringify({ model: "m", input: ["a heading", { content: [{ type: "text", text: "a sketch" }] }] }) });
    expect([old.status, (await old.text()).includes("invalid_union")]).toEqual([400, true]);
    expect(EMBED_INPUT_SHAPE).toBe(2);
  });

  test("texts alone stay a list of strings; an empty text needs a picture; images must line up with texts", async () => {
    const f = fakeFetch((input) => listReply((input as unknown[]).map((x) => (typeof x === "string" ? x : "picture"))));
    const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch });
    await embedder.embed({ texts: ["a"], images: [undefined] });
    expect(f.seen[0]?.body.input).toEqual(["a"]);
    await expect(embedder.embed({ texts: [""], images: [undefined] })).rejects.toMatchObject({ kind: "unsupported" });
    await expect(embedder.embed({ texts: ["a", "b"], images: [undefined] })).rejects.toMatchObject({ kind: "unsupported" });
    expect(f.seen).toHaveLength(1);
  });

  test("a picture counts toward the request's size, so a large one goes in a batch of its own", async () => {
    const f = fakeFetch((input) => listReply((input as unknown[]).map((x) => (typeof x === "string" ? x : "picture"))));
    const embedder = openAiEmbedder({ baseUrl: "https://e.test", model: "m", apiKey: () => "k", fetch: f.fetch, maxBatchChars: 100 });
    const request = { texts: ["a", "b", "c"], images: [undefined, { mediaType: "image/png" as const, data: "x".repeat(200) }, undefined] };
    expect(embedder.maxRequests?.(request)).toBe(3);
    expect(batchStarts(["a", "b", "c"], 10, 100, [0, 232, 0])).toEqual([0, 1, 2]);
    await embedder.embed(request);
    expect(f.seen.map((s) => (s.body.input as unknown[]).length)).toEqual([1, 1, 1]);
  });
});

test("fakeEmbedder: a picture changes the vector, and vectorOf can place a picture", async () => {
  const e = fakeEmbedder({ vectorOf: (_t, image) => (image?.data === "SEEN" ? [1, 0, 0, 0, 0, 0, 0, 0] : undefined) });
  const r = await e.embed({ texts: ["t", "t", "t"], images: [undefined, { mediaType: "image/png", data: "OTHER" }, { mediaType: "image/png", data: "SEEN" }] });
  expect([...r.vectors[0]!]).not.toEqual([...r.vectors[1]!]);
  expect([...r.vectors[2]!]).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
});
