import { describe, expect, test } from "bun:test";
import { isModelError } from "./errors.ts";
import { printedForms } from "./printed.test-support.ts";
import { openAiCompatible } from "./openai.ts";
import type { Request } from "./types.ts";

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(replies: { status: number; body: unknown }[]) {
  const seen: Seen[] = [];
  const impl = async (input: unknown, init?: RequestInit) => {
    seen.push({
      url: String(input),
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    const reply = replies[seen.length - 1];
    if (reply === undefined) throw new Error("no more replies");
    const text = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
    return new Response(text, { status: reply.status });
  };
  return { seen, fetch: impl as unknown as typeof fetch };
}

const ok = (content: string, extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: {
    model: "vendor/m-1",
    provider: "SomeHost",
    choices: [{ message: { role: "assistant", content } }],
    usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0.0004 },
    ...extra,
  },
});

const hello: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] };
const schema = { type: "object", properties: { n: { type: "number" } }, required: ["n"] } as const;

describe("openAiCompatible", () => {
  test("sends text and image parts, provider routing and options; reads usage and cost", async () => {
    const f = fakeFetch([ok("hello")]);
    let keyReads = 0;
    const model = openAiCompatible({
      baseUrl: "https://example.test/v1/",
      model: "vendor/m",
      apiKey: () => {
        keyReads += 1;
        return "k-123";
      },
      allowedProviders: ["host-a"],
      headers: { "x-title": "t" },
      fetch: f.fetch,
    });
    const res = await model.complete({
      system: "be brief",
      maxOutputTokens: 50,
      temperature: 0,
      messages: [
        {
          role: "user",
          parts: [
            { type: "text", text: "what is this" },
            { type: "image", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) },
          ],
        },
      ],
    });
    expect(keyReads).toBe(1);
    expect(f.seen[0]?.url).toBe("https://example.test/v1/chat/completions");
    expect(f.seen[0]?.headers.authorization).toBe("Bearer k-123");
    expect(f.seen[0]?.headers["x-title"]).toBe("t");
    expect(f.seen[0]?.body).toEqual({
      model: "vendor/m",
      messages: [
        { role: "system", content: "be brief" },
        {
          role: "user",
          content: [
            { type: "text", text: "what is this" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
          ],
        },
      ],
      max_tokens: 50,
      temperature: 0,
      provider: { only: ["host-a"], allow_fallbacks: false },
    });
    expect(res.text).toBe("hello");
    expect(res.usage).toEqual({ inputTokens: 12, outputTokens: 3, costUsd: 0.0004 });
    expect(res.model).toBe("vendor/m-1");
    expect(res.provider).toBe("SomeHost");
  });

  test("structured output uses response_format and checks the answer", async () => {
    const f = fakeFetch([ok('{"n": 4}')]);
    const model = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: f.fetch });
    const res = await model.complete({ ...hello, json: { schema, name: "count" } });
    expect(f.seen[0]?.body.response_format).toEqual({
      type: "json_schema",
      json_schema: { name: "count", strict: true, schema },
    });
    expect(res.json).toEqual({ n: 4 });
  });

  test("falls back to a prompt instruction when the endpoint refuses response_format", async () => {
    const f = fakeFetch([
      { status: 400, body: { error: { message: "response_format is not supported" } } },
      ok('```json\n{"n": 1}\n```'),
    ]);
    const model = openAiCompatible({ baseUrl: "u", model: "m", apiKey: async () => "k", fetch: f.fetch });
    const res = await model.complete({ ...hello, json: { schema } });
    expect(f.seen).toHaveLength(2);
    expect(f.seen[1]?.body.response_format).toBeUndefined();
    const system = (f.seen[1]?.body.messages as { content: string }[])[0]?.content ?? "";
    expect(system).toContain(JSON.stringify(schema));
    expect(res.json).toEqual({ n: 1 });
  });

  test("sendTemperature false leaves the request's temperature out; by default it is sent", async () => {
    // SubQ Savant answered 400 "Unsupported value: 'temperature' must be 1." to temperature 0.
    const f = fakeFetch([ok("a"), ok("b")]);
    const withIt = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: f.fetch });
    const without = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: f.fetch, sendTemperature: false });
    await withIt.complete({ ...hello, temperature: 0 });
    await without.complete({ ...hello, temperature: 0, maxOutputTokens: 9 });
    expect(f.seen[0]?.body.temperature).toBe(0);
    expect("temperature" in (f.seen[1]?.body ?? {})).toBe(false);
    expect(f.seen[1]?.body.max_tokens).toBe(9);
  });

  test("an answer that does not fit the schema is a bad-response", async () => {
    const f = fakeFetch([ok('{"n": "four"}')]);
    const model = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: f.fetch });
    const error = await model.complete({ ...hello, json: { schema } }).catch((e: unknown) => e);
    expect(isModelError(error, "bad-response")).toBe(true);
  });

  test("errors are typed and never carry the key", async () => {
    const cases: { name: string; fetch: typeof fetch; kind: string; status?: number }[] = [
      { name: "http 500", fetch: fakeFetch([{ status: 500, body: "boom" }]).fetch, kind: "provider-error", status: 500 },
      { name: "not json", fetch: fakeFetch([{ status: 200, body: "<html>" }]).fetch, kind: "bad-response" },
      { name: "no choices", fetch: fakeFetch([{ status: 200, body: {} }]).fetch, kind: "bad-response" },
      {
        name: "network",
        fetch: (async () => {
          throw new TypeError("connect failed");
        }) as unknown as typeof fetch,
        kind: "unreachable",
      },
    ];
    for (const c of cases) {
      const model = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "secret-key", fetch: c.fetch });
      const error = await model.complete(hello).catch((e: unknown) => e);
      expect(isModelError(error) ? error.kind : "not typed", c.name).toBe(c.kind);
      if (isModelError(error)) {
        expect(error.status, c.name).toBe(c.status);
        expect(error.message, c.name).not.toContain("secret-key");
      }
    }
  });

  test("an aborted signal stops the call before it is sent", async () => {
    const f = fakeFetch([ok("x")]);
    const model = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: f.fetch });
    const controller = new AbortController();
    controller.abort();
    const error = await model.complete({ ...hello, signal: controller.signal }).catch((e: unknown) => e);
    expect(isModelError(error, "aborted")).toBe(true);
    expect(f.seen).toHaveLength(0);
  });

  test("a reply body that echoes the prompt stays off every printed form", async () => {
    const secret: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "SECRET PROMPT" }] }] };
    const cases: { name: string; reply: { status: number; body: unknown }; json?: boolean }[] = [
      { name: "4xx echo", reply: { status: 400, body: { error: "bad request: SECRET PROMPT" } } },
      { name: "not json", reply: { status: 200, body: "SECRET PROMPT <html>" } },
      { name: "no choices", reply: { status: 200, body: { echo: "SECRET PROMPT" } } },
      { name: "refusal", reply: ok("", { choices: [{ message: { refusal: "no to SECRET PROMPT" } }] }) },
      { name: "answer not json", reply: ok("SECRET PROMPT {"), json: true },
      { name: "answer off schema", reply: ok('{"SECRET PROMPT": 1, "n": "x"}'), json: true },
    ];
    for (const c of cases) {
      const f = fakeFetch([c.reply]);
      const model = openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: f.fetch, structuredOutput: "native" });
      const strict = { ...schema, additionalProperties: false };
      const error = await model.complete(c.json === true ? { ...secret, json: { schema: strict } } : secret).catch((e: unknown) => e);
      expect(isModelError(error), c.name).toBe(true);
      for (const form of printedForms(error)) expect(form, c.name).not.toContain("SECRET PROMPT");
      expect(isModelError(error) ? error.detail : "", c.name).toContain("SECRET PROMPT");
    }
  });

  test("the structured-output fallback reports both requests, on success and on failure", async () => {
    const refusal = { status: 400, body: { error: { message: "response_format is not supported" } } };
    const model = (replies: { status: number; body: unknown }[]) =>
      openAiCompatible({ baseUrl: "u", model: "m", apiKey: () => "k", fetch: fakeFetch(replies).fetch });
    expect(model([]).maxRequests?.({ ...hello, json: { schema } })).toBe(2);
    expect(model([]).maxRequests?.(hello)).toBe(1);
    const res = await model([refusal, ok('{"n": 1}')]).complete({ ...hello, json: { schema } });
    expect(res.usage.requests).toBe(2);
    const error = await model([refusal, { status: 500, body: "x" }])
      .complete({ ...hello, json: { schema } })
      .catch((e: unknown) => e);
    expect(isModelError(error, "provider-error") ? error.requests : 0).toBe(2);
    expect((await model([ok("x")]).complete(hello)).usage.requests).toBeUndefined();
  });

  test("a fetch failure that quotes the prompt keeps it only on detail, with no cause", async () => {
    const secret = ["SECRET", "PROMPT"].join("_");
    const failing = (async () => {
      throw new Error(`socket closed while sending ${secret}`);
    }) as unknown as typeof fetch;
    const error = await openAiCompatible({ baseUrl: "https://example.test/v1", model: "m", apiKey: () => "k", fetch: failing })
      .complete(hello)
      .catch((e: unknown) => e);
    expect(isModelError(error, "unreachable")).toBe(true);
    for (const form of printedForms(error)) expect(form).not.toContain(secret);
    expect((error as Error).cause).toBeUndefined();
    expect(isModelError(error) ? error.detail : "").toContain(secret);
  });
});
