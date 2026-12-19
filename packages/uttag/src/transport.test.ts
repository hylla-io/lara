import { describe, expect, test } from "bun:test";
import { connectionTransport, type ConnectionHost } from "./connection-transport.ts";
import { DAY_CAP_MESSAGE, type DayCount, withDayTokens } from "./day-tokens.ts";
import { isModelError, ModelError } from "./errors.ts";
import { fetchTransport } from "./fetch-transport.ts";
import { buildBody, openAiChat } from "./openai-core.ts";
import { createSseReader } from "./sse.ts";
import type { Transport } from "./transport.ts";
import type { Model, Request } from "./types.ts";

const hello: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] };

/** Every way of cutting a text into pieces at the given cut points. */
function cutAt(text: string, cuts: readonly number[]): string[] {
  const out: string[] = [];
  let at = 0;
  for (const c of [...cuts].sort((a, b) => a - b)) {
    out.push(text.slice(at, c));
    at = c;
  }
  out.push(text.slice(at));
  return out;
}

const readAll = (pieces: readonly string[]): string[] => {
  const r = createSseReader();
  return [...pieces.flatMap((p) => r.push(p)), ...r.end()];
};

describe("server-sent events read in pieces", () => {
  const stream = [": keep-alive", "", 'data: {"a":"é ∑ 😀"}', "", "data:{\"b\":2}", "event: ping", "id: 7", "", "data: [DONE]", ""].join("\r\n");
  const whole = readAll([stream]);

  test("the whole stream gives each data line once, comments and other fields skipped", () => {
    expect(whole).toEqual(['{"a":"é ∑ 😀"}', '{"b":2}', "[DONE]"]);
  });

  test("cut at every single place, the same data lines come out", () => {
    for (let i = 0; i <= stream.length; i++) expect(readAll(cutAt(stream, [i]))).toEqual(whole);
  });

  test("cut at every pair of places, the same data lines come out", () => {
    for (let i = 0; i <= stream.length; i += 3) for (let j = i; j <= stream.length; j += 5) expect(readAll(cutAt(stream, [i, j]))).toEqual(whole);
  });

  test("the awkward places, one by one", () => {
    const cases: { name: string; pieces: string[]; want: string[] }[] = [
      { name: "between \\r and \\n", pieces: ["data: 1\r", "\ndata: 2\r\n"], want: ["1", "2"] },
      { name: "a lone \\r ends a line", pieces: ["data: 1\rdata: 2\r"], want: ["1", "2"] },
      { name: "\\r then an empty piece then \\n", pieces: ["data: 1\r", "", "\n", "data: 2\n"], want: ["1", "2"] },
      { name: "inside the field name", pieces: ["da", "ta: x\n"], want: ["x"] },
      { name: "between the colon and the space", pieces: ["data:", " x\n"], want: ["x"] },
      { name: "a last line with no line end", pieces: ["data: 1\ndata: tail"], want: ["1", "tail"] },
      { name: "no blank line between data lines", pieces: ["data: 1\ndata: 2\ndata: 3\n"], want: ["1", "2", "3"] },
      { name: "one byte at a time, a comment and an empty data", pieces: [...": c\ndata:\ndata: z\n"], want: ["", "z"] },
      { name: "only a keep-alive", pieces: [": keep-alive\n\n"], want: [] },
    ];
    for (const c of cases) expect(readAll(c.pieces), c.name).toEqual(c.want);
  });
});

/** An OpenAI-compatible endpoint as a function: the JSON body in, the answer out. */
type Endpoint = (body: Record<string, unknown>) => { status: number; body: string };

const sse = (chunks: readonly unknown[]): string => chunks.map((c) => "data: " + JSON.stringify(c) + "\n\n").join("") + "data: [DONE]\n\n";

/** The same endpoint reached by fetch with a key. */
function overFetch(endpoint: Endpoint): { transport: Transport; seen: { url: string; headers: Record<string, string> }[] } {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const f = (async (url: unknown, init?: RequestInit) => {
    seen.push({ url: String(url), headers: init?.headers as Record<string, string> });
    const a = endpoint(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(a.body, { status: a.status });
  }) as unknown as typeof fetch;
  return { transport: fetchTransport({ baseUrl: "https://example.test/v1", apiKey: () => "k-1", fetch: f }), seen };
}

/** The same endpoint reached through a host's connection: parts cut every `every` characters, after the call settles. */
function overHost(endpoint: Endpoint, every = 7): { transport: Transport; host: ConnectionHost & { calls: Record<string, unknown>[]; cancelled: number[] } } {
  const events = new EventTarget();
  const calls: Record<string, unknown>[] = [];
  const cancelled: number[] = [];
  let next = 1;
  const host = {
    calls,
    cancelled,
    async request(r: Record<string, unknown>) {
      calls.push(r);
      const a = endpoint(JSON.parse(String(r.body)) as Record<string, unknown>);
      if (r.stream !== true) return { status: a.status, headers: {}, body: a.body };
      const id = next++;
      setTimeout(() => {
        for (let i = 0; i < a.body.length; i += every) events.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: id, text: a.body.slice(i, i + every), done: false } }));
        events.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: id, done: true } }));
      }, 0);
      return { status: a.status, headers: {}, streamId: id };
    },
    async cancel(id: number) {
      cancelled.push(id);
      return true;
    },
  };
  return { transport: connectionTransport({ host, events, connection: "openrouter" }), host };
}

const answer = (content: string): Endpoint => (body) =>
  body.stream === true
    ? { status: 200, body: sse([{ model: "vendor/m-1", choices: [{ delta: { content: content.slice(0, 3) } }] }, { choices: [{ delta: { content: content.slice(3) } }] }, { choices: [], usage: { prompt_tokens: 10, completion_tokens: 4 } }]) }
    : { status: 200, body: JSON.stringify({ model: "vendor/m-1", choices: [{ message: { role: "assistant", content } }], usage: { prompt_tokens: 10, completion_tokens: 4 } }) };

describe("one client, two transports", () => {
  const ways: { name: string; make: (e: Endpoint) => Transport }[] = [
    { name: "fetch", make: (e) => overFetch(e).transport },
    { name: "connection", make: (e) => overHost(e).transport },
  ];
  for (const way of ways) {
    for (const stream of [false, true]) {
      test(way.name + (stream ? ", streamed" : ", whole") + ": the same answer, usage and model", async () => {
        const model = openAiChat({ transport: way.make(answer('{"n": 42}')), model: "vendor/m", stream, providerOrder: ["a", "b"] });
        const deltas: string[] = [];
        const res = await model.complete({ ...hello, json: { schema: { type: "object", properties: { n: { type: "number" } }, required: ["n"] } }, onDelta: (t) => deltas.push(t) });
        expect(res.json).toEqual({ n: 42 });
        expect(res.usage).toEqual({ inputTokens: 10, outputTokens: 4 });
        expect(res.model).toBe("vendor/m-1");
        expect(deltas.join("")).toBe(stream ? '{"n": 42}' : "");
      });
      test(way.name + (stream ? ", streamed" : ", whole") + ": an error status is a provider-error with the body as detail only", async () => {
        const model = openAiChat({ transport: way.make(() => ({ status: 429, body: '{"error":{"message":"slow down"}}' })), model: "m", stream });
        const e = await model.complete(hello).catch((x: unknown) => x);
        expect(isModelError(e, "provider-error")).toBe(true);
        expect((e as ModelError).status).toBe(429);
        expect(String(e)).not.toContain("slow down");
      });
    }
  }

  test("the fetch transport adds the key; the connection transport never sees one and passes only allowed headers", async () => {
    const f = overFetch(answer("x"));
    await openAiChat({ transport: f.transport, model: "m", headers: { "x-title": "Lära" } }).complete(hello);
    expect(f.seen[0]?.url).toBe("https://example.test/v1/chat/completions");
    expect(f.seen[0]?.headers.authorization).toBe("Bearer k-1");
    const h = overHost(answer("x"));
    await openAiChat({ transport: h.transport, model: "m", headers: { "x-title": "Lära", "x-other": "no", Authorization: "Bearer stolen" } }).complete(hello);
    expect(h.host.calls[0]).toMatchObject({ connection: "openrouter", method: "POST", path: "chat/completions", headers: { "content-type": "application/json", "x-title": "Lära" } });
    expect(JSON.stringify(h.host.calls[0])).not.toContain("stolen");
    expect(JSON.stringify(h.host.calls[0])).not.toContain("x-other");
  });
});

describe("provider routing in the request body", () => {
  test("an order is sent as order with no fallbacks; only as before; both together", () => {
    expect(buildBody({ model: "m", providerOrder: ["wafer", "sail-research", "together"] }, hello, false).provider).toEqual({ order: ["wafer", "sail-research", "together"], allow_fallbacks: false });
    expect(buildBody({ model: "m", allowedProviders: ["x"] }, hello, false).provider).toEqual({ only: ["x"], allow_fallbacks: false });
    expect(buildBody({ model: "m", allowedProviders: ["x"], providerOrder: ["x"] }, hello, false).provider).toEqual({ order: ["x"], only: ["x"], allow_fallbacks: false });
    expect("provider" in buildBody({ model: "m" }, hello, false)).toBe(false);
  });
});

describe("the connection transport's edges", () => {
  const events = () => new EventTarget();

  test("parts cut inside a multi-byte text and at every length still give the same text", async () => {
    for (const every of [1, 2, 3, 5, 64]) {
      const h = overHost(answer("ä∑😀 ok"), every);
      const res = await openAiChat({ transport: h.transport, model: "m", stream: true }).complete(hello);
      expect(res.text, "every " + every).toBe("ä∑😀 ok");
    }
  });

  test("a cancel through the signal cancels the stream and is an abort", async () => {
    const ev = events();
    const cancelled: number[] = [];
    const host: ConnectionHost = {
      request: async () => {
        setTimeout(() => ev.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: 9, text: "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n", done: false } })), 0);
        return { status: 200, streamId: 9 };
      },
      cancel: async (id) => void cancelled.push(id),
    };
    const controller = new AbortController();
    const seen: string[] = [];
    const call = connectionTransport({ host, events: ev, connection: "c" })({ path: "chat/completions", headers: {}, body: "{}", stream: true, signal: controller.signal, onText: (t) => seen.push(t) });
    await Bun.sleep(5);
    controller.abort();
    const e = await call.catch((x: unknown) => x);
    expect(isModelError(e, "aborted")).toBe(true);
    expect(cancelled).toEqual([9]);
    expect(seen.length).toBe(1);
  });

  test("a stream the host ends with an error rejects with the host's words; a cancel by the host is an abort", async () => {
    for (const [error, kind] of [["the connection's server took too long to answer", "unreachable"], ["the stream was cancelled", "aborted"]] as const) {
      const ev = events();
      const host: ConnectionHost = {
        request: async () => {
          setTimeout(() => ev.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: 1, done: true, error } })), 0);
          return { status: 200, streamId: 1 };
        },
        cancel: async () => false,
      };
      const e = await connectionTransport({ host, events: ev, connection: "c" })({ path: "chat/completions", headers: {}, body: "{}", stream: true }).catch((x: unknown) => x);
      expect(isModelError(e, kind)).toBe(true);
      if (kind === "unreachable") expect((e as Error).message).toBe(error);
    }
  });

  test("events of another stream are not read; an early event before the call settles is kept", async () => {
    const ev = events();
    const host: ConnectionHost = {
      request: async () => {
        // Dispatched before the answer settles: the transport keeps it until it knows its id.
        ev.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: 2, text: "data: {\"choices\":[{\"delta\":{\"content\":\"mine\"}}]}\n", done: false } }));
        ev.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: 3, text: "data: {\"choices\":[{\"delta\":{\"content\":\"other\"}}]}\n", done: false } }));
        setTimeout(() => ev.dispatchEvent(new CustomEvent("applet-stream", { detail: { streamId: 2, done: true } })), 0);
        return { status: 200, streamId: 2 };
      },
      cancel: async () => false,
    };
    const res = await openAiChat({ transport: connectionTransport({ host, events: ev, connection: "c" }), model: "m", stream: true }).complete(hello);
    expect(res.text).toBe("mine");
  });

  test("the host's refusals: a daily cap is refused-by-limits, busy and unreachable words are unreachable", async () => {
    const cases = [
      ["connections.request: this connection has used its tokens for today; the cap resets at midnight, this device's time", "refused-by-limits"],
      ["too many streams are open; try again shortly", "unreachable"],
      ["the connection's server cannot be reached", "unreachable"],
      ["the page has moved on", "aborted"],
    ] as const;
    for (const [words, kind] of cases) {
      const host: ConnectionHost = { request: async () => Promise.reject(new Error(words)), cancel: async () => false };
      const e = await connectionTransport({ host, events: events(), connection: "c" })({ path: "x", headers: {}, body: "", stream: true }).catch((x: unknown) => x);
      expect(isModelError(e, kind), words).toBe(true);
    }
  });

  test("a whole answer given as bytes is read as text", async () => {
    const host: ConnectionHost = { request: async () => ({ status: 200, body: "", bodyBase64: btoa(unescape(encodeURIComponent("hé"))) }), cancel: async () => false };
    const got = await connectionTransport({ host, events: events(), connection: "c" })({ path: "x", headers: {}, body: "", stream: false });
    expect(got).toEqual({ status: 200, body: "hé" });
  });
});

describe("the soft daily token cap", () => {
  const counting = (usage: { inputTokens: number; outputTokens: number }): Model => ({ complete: async () => ({ text: "ok", usage, model: "m" }) });

  test("adds each answer's tokens to today's count and refuses at the cap; a new day starts at 0", async () => {
    let kept = null as DayCount | null;
    let day = "2026-12-18";
    const model = withDayTokens(counting({ inputTokens: 600, outputTokens: 400 }), { read: async () => kept, write: async (c) => void (kept = c), cap: () => 2000, today: () => day });
    await model.complete(hello);
    expect(kept).toEqual({ day: "2026-12-18", tokens: 1000 });
    await model.complete(hello);
    expect(kept!.tokens).toBe(2000);
    const e = await model.complete(hello).catch((x: unknown) => x);
    expect(isModelError(e, "refused-by-limits")).toBe(true);
    expect((e as Error).message).toBe(DAY_CAP_MESSAGE);
    day = "2026-12-19";
    await model.complete(hello);
    expect(kept).toEqual({ day: "2026-12-19", tokens: 1000 });
  });

  test("a call that starts under the cap may end over it; a failed call adds what its parts used", async () => {
    let kept = { day: "d", tokens: 1900 } as DayCount | null;
    const model = withDayTokens(counting({ inputTokens: 500, outputTokens: 500 }), { read: async () => kept, write: async (c) => void (kept = c), cap: () => 2000, today: () => "d" });
    await model.complete(hello);
    expect(kept!.tokens).toBe(2900);
    kept = { day: "d", tokens: 0 };
    const failing: Model = { complete: async () => Promise.reject(new ModelError({ kind: "bad-response", message: "x", spent: { inputTokens: 300 } })) };
    await withDayTokens(failing, { read: async () => kept, write: async (c) => void (kept = c), cap: () => 2000, today: () => "d" }).complete(hello).catch(() => undefined);
    expect(kept!.tokens).toBe(300);
  });
});
