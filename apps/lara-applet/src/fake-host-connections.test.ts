import { expect, test } from "bun:test";
import { answerTokens, awkwardParts, createFakeHost, type FakeConnectionsOptions, OUTSIDE_UNREACHABLE, outsideRequestProblem, REQUEST_CAP_WORDS, STREAM_CANCELLED_WORDS, TOKEN_CAP_WORDS, USAGE_UNSAVED_WORDS } from "./fake-host.ts";
import { APPLET_STREAM_EVENT, type AppletStreamDetail } from "./host.ts";

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

const json = (v: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(v), { ...init, headers: { "content-type": "application/json", "x-request-id": "r1", "set-cookie": "no", ...((init.headers as Record<string, string>) ?? {}) } });
const server = () => new Response("{}");

function host(c: Partial<FakeConnectionsOptions> = {}, events = new EventTarget()) {
  const connections: FakeConnectionsOptions = {
    list: [{ name: "openrouter", base: "https://openrouter.ai/api/v1", key: "sk-or-not-real" }, { name: "local", base: "https://llm.example.com:8443" }],
    outside: () => json({ ok: true, usage: { total_tokens: 10 } }),
    ...c,
  };
  return { host: createFakeHost({ server, events, connections }), events };
}

/** Collects one stream's events until done. */
function collect(events: EventTarget, id: () => number | null): Promise<AppletStreamDetail[]> {
  const got: AppletStreamDetail[] = [];
  return new Promise((resolve) => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<AppletStreamDetail>).detail;
      if (d.streamId !== id()) return;
      got.push(d);
      if (d.done) {
        events.removeEventListener(APPLET_STREAM_EVENT, on);
        resolve(got);
      }
    };
    events.addEventListener(APPLET_STREAM_EVENT, on);
  });
}

test("list: names and hosts by name, with the port when it is not 443; never a key or a path", async () => {
  const { host: h } = host();
  expect(await h.connections!.list()).toEqual([{ name: "local", host: "llm.example.com:8443" }, { name: "openrouter", host: "openrouter.ai" }]);
  expect(JSON.stringify(await h.connections!.list())).not.toContain("sk-or");
});

test("request: BRIDGE.md's refusals, in its order, before anything is sent", async () => {
  const { host: h } = host();
  const r = h.connections!;
  const cases: [Record<string, unknown>, string][] = [
    [{ connection: "OpenRouter", method: "POST", path: "chat/completions" }, "connections.request: connection must be the name of a connection"],
    [{ connection: "openrouter", method: "PATCH", path: "chat/completions" }, "connections.request: method must be GET, HEAD, POST, PUT or DELETE"],
    [{ connection: "openrouter", method: "POST", path: "https://evil.example/x" }, "connections.request: path must be a plain relative API path, such as chat/completions"],
    [{ connection: "openrouter", method: "POST", path: "//evil" }, "plain relative API path"],
    [{ connection: "openrouter", method: "POST", path: "a/../b" }, "plain relative API path"],
    [{ connection: "openrouter", method: "POST", path: "a/%2e%2e/b" }, "plain relative API path"],
    [{ connection: "openrouter", method: "POST", path: "" }, "plain relative API path"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", headers: { Authorization: "Bearer x" } }, "connections.request: the header authorization is set by Zephium"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", headers: { "x-zs-sig": "x" } }, "connections.request: the header x-zs-sig is set by Zephium"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", headers: { "x-other": "x" } }, "connections.request: the header x-other is not allowed"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", headers: { "x-title": "a\nb" } }, "connections.request: the header x-title is not plain"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", body: "a", bodyBase64: "YQ==" }, "connections.request: give body or bodyBase64, not both"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", bodyBase64: "%%%" }, "connections.request: bodyBase64 does not read"],
    [{ connection: "nobody", method: "POST", path: "chat/completions" }, "connections.request: no connection is named nobody"],
    [{ connection: "local", method: "POST", path: "chat/completions" }, "connections.request: the key of local is missing; set it again in Settings"],
    [{ connection: "openrouter", method: "POST", path: "chat/completions", extra: 1 }, "bad arguments: unknown field `extra`"],
  ];
  for (const [args, words] of cases) await expect(r.request(args as never)).rejects.toThrow(words);
  expect(h.outsidePassed).toEqual([]);
  expect(outsideRequestProblem({ connection: "openrouter", method: "post", path: "/chat/completions", headers: { "HTTP-Referer": "x", "X-Title": "Lara" } })).toBeNull();
});

test("a whole answer: the key added by the host, the page's allowed headers, only four answer headers; an error status is an answer", async () => {
  let status = 200;
  const { host: h } = host({ outside: () => json({ usage: { total_tokens: 7 } }, { status, headers: { "retry-after": "3" } }) });
  const a = await h.connections!.request({ connection: "openrouter", method: "POST", path: "/chat/completions", headers: { "Content-Type": "application/json", "x-title": "Lara" }, body: "{}" });
  expect(a).toEqual({ status: 200, headers: { "content-type": "application/json", "retry-after": "3", "x-request-id": "r1" }, body: '{"usage":{"total_tokens":7}}' });
  expect(h.outsidePassed[0]).toMatchObject({ url: "https://openrouter.ai/api/v1/chat/completions", method: "POST", headers: { "content-type": "application/json", "x-title": "Lara", authorization: "Bearer sk-or-not-real" } });
  status = 429;
  expect((await h.connections!.request({ connection: "openrouter", method: "POST", path: "chat/completions" })).status).toBe(429);
});

test("a stream: settles with an id, then its parts in order after the settle, cut at awkward places, and exactly one done", async () => {
  const text = 'data: {"choices":[{"delta":{"content":"h\u{e9}\u{1F600}"}}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const { host: h, events } = host({ outside: () => new Response(text, { headers: { "content-type": "text/event-stream" } }) });
  let id: number | null = null;
  const done = collect(events, () => id);
  const head = (await h.connections!.request({ connection: "openrouter", method: "POST", path: "chat/completions", stream: true, body: "{}" })) as { streamId: number; status: number };
  id = head.streamId;
  expect(head.status).toBe(200);
  const got = await done;
  expect(got.filter((d) => d.done).length).toBe(1);
  expect(got.at(-1)).toEqual({ streamId: id, done: true });
  const parts = got.filter((d): d is { streamId: number; done: false; text: string } => !d.done && "text" in d).map((d) => d.text);
  expect(parts.join("")).toBe(text);
  expect(parts.length).toBeGreaterThan(5);
  // No part ends on the first half of a character.
  for (const p of parts) expect(isHigh(p.charCodeAt(p.length - 1))).toBe(false);
  expect(h.openStreams()).toBe(0);
});

test("cancel: true for an open stream, which then ends with the cancel words; false for one ended or unknown", async () => {
  const { host: h, events } = host({ outside: () => new Response("x".repeat(400)), split: (t) => t.match(/.{1,10}/g) ?? [] });
  let id: number | null = null;
  const done = collect(events, () => id);
  // Cancelled once its first part has come, a state, not a time: the next part waits for a turn of the loop.
  const first = new Promise<void>((resolve) => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<AppletStreamDetail>).detail;
      if (d.streamId !== id || d.done) return;
      events.removeEventListener(APPLET_STREAM_EVENT, on);
      resolve();
    };
    events.addEventListener(APPLET_STREAM_EVENT, on);
  });
  id = ((await h.connections!.request({ connection: "openrouter", method: "POST", path: "chat/completions", stream: true })) as { streamId: number }).streamId;
  await first;
  expect(await h.connections!.cancel(id)).toBe(true);
  const got = await done;
  expect(got.at(-1)).toEqual({ streamId: id, done: true, error: STREAM_CANCELLED_WORDS });
  expect(got.filter((d) => d.done).length).toBe(1);
  expect(await h.connections!.cancel(id)).toBe(false);
  expect(await h.connections!.cancel(999)).toBe(false);
});

test("limits: four streams in the app; a fifth is refused; an unreachable server; a daily token cap", async () => {
  const { host: h } = host({ outside: () => new Response("data: {}\n\n"), split: (t) => [t] });
  const r = h.connections!;
  const heads = await Promise.all([1, 2, 3, 4].map(() => r.request({ connection: "openrouter", method: "POST", path: "chat/completions", stream: true })));
  expect(heads.length).toBe(4);
  await expect(r.request({ connection: "openrouter", method: "POST", path: "chat/completions", stream: true })).rejects.toThrow("too many streams are open; try again shortly");
  await new Promise((res) => setTimeout(res, 10));
  h.setOutsideReachable(false);
  await expect(r.request({ connection: "openrouter", method: "POST", path: "chat/completions" })).rejects.toThrow(OUTSIDE_UNREACHABLE);
  const capped = host({ list: [{ name: "c", base: "https://x.example", key: "k", tokenCap: 10 }], outside: () => json({ usage: { total_tokens: 10 } }) }).host;
  await capped.connections!.request({ connection: "c", method: "POST", path: "chat/completions" });
  expect(await capped.connections!.usage!("c")).toMatchObject({ tokensToday: 10, requestsToday: 1, tokenCap: 10, requestCap: 2000 });
  await expect(capped.connections!.request({ connection: "c", method: "POST", path: "chat/completions" })).rejects.toThrow(TOKEN_CAP_WORDS);
});

test("awkward parts: every cut keeps the text, and never splits a character's two halves", () => {
  const t = "data: " + "\u{1F600}".repeat(7) + "\r\n\r\n";
  const parts = awkwardParts(t);
  expect(parts.join("")).toBe(t);
  for (const p of parts) expect(isLow(p.charCodeAt(0))).toBe(false);
});

test("daily caps: Settings' defaults, a request cap, no cap at 0, a count that cannot be saved, local midnight", async () => {
  let t = new Date(2026, 11, 19, 23, 59).getTime();
  const list = [
    { name: "d", base: "https://x.example", key: "k" },
    { name: "r", base: "https://x.example", key: "k", requestCap: 1 },
    { name: "z", base: "https://x.example", key: "k", tokenCap: 0, requestCap: 0 },
  ];
  const h = createFakeHost({ server, now: () => t, connections: { list, outside: () => json({ usage: { total_tokens: 5 } }) } }).connections!;
  expect(await h.usage!("d")).toEqual({ tokensToday: 0, requestsToday: 0, tokenCap: 2_000_000, requestCap: 2_000, resetsAt: new Date(2026, 11, 20).getTime() });
  await h.request({ connection: "r", method: "POST", path: "chat/completions" });
  // Over the cap: the fixed sentence, nothing sent, nothing more counted.
  await expect(h.request({ connection: "r", method: "POST", path: "chat/completions" })).rejects.toThrow(REQUEST_CAP_WORDS);
  expect(await h.usage!("r")).toMatchObject({ tokensToday: 5, requestsToday: 1 });
  for (let i = 0; i < 3; i++) await h.request({ connection: "z", method: "POST", path: "chat/completions" });
  expect(await h.usage!("z")).toMatchObject({ requestsToday: 3, tokenCap: 0, requestCap: 0 });
  // After local midnight the counts are 0 and the capped connection answers again.
  t = new Date(2026, 11, 20, 0, 1).getTime();
  expect(await h.usage!("r")).toMatchObject({ tokensToday: 0, requestsToday: 0 });
  await h.request({ connection: "r", method: "POST", path: "chat/completions" });
  await expect(h.usage!("Bad")).rejects.toThrow("connections.usage: connection must be the name of a connection");
  await expect(h.usage!("gone")).rejects.toThrow("connections.usage: no connection is named gone");
  const unsaved = host({ usageUnsaved: true });
  await expect(unsaved.host.connections!.request({ connection: "openrouter", method: "POST", path: "chat/completions" })).rejects.toThrow(USAGE_UNSAVED_WORDS);
  expect(unsaved.host.outsidePassed.length).toBe(0);
});

test("tokens an answer adds: a total, Anthropic's parts, usage in response or message, a stream's last total or largest parts", () => {
  expect(answerTokens(JSON.stringify({ usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } }), false)).toBe(7);
  expect(answerTokens(JSON.stringify({ usage: { input_tokens: 10, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 5 } }), false)).toBe(20);
  expect(answerTokens(JSON.stringify({ response: { usage: { total_tokens: 9 } } }), false)).toBe(9);
  expect(answerTokens(JSON.stringify({ message: { usage: { input_tokens: 1, output_tokens: 1 } } }), false)).toBe(2);
  expect(answerTokens(JSON.stringify({ choices: [] }), false)).toBe(0);
  expect(answerTokens("not json", false)).toBe(0);
  const sse = (xs: unknown[]) => xs.map((x) => "data: " + JSON.stringify(x) + "\r\n\r\n").join("") + "data: [DONE]\r\n\r\n";
  expect(answerTokens(sse([{ choices: [] }, { usage: { total_tokens: 4 } }, { usage: { total_tokens: 11 } }]), true)).toBe(11);
  expect(answerTokens(sse([{ type: "message_start", message: { usage: { input_tokens: 30, output_tokens: 1 } } }, { type: "message_delta", usage: { output_tokens: 12 } }]), true)).toBe(42);
});

test("a stream cancelled before its usage counts as a request only", async () => {
  const events = new EventTarget();
  const text = "data: " + JSON.stringify({ choices: [{ delta: { content: "hej" } }] }) + "\n\n" + "data: " + JSON.stringify({ choices: [], usage: { total_tokens: 50 } }) + "\n\n";
  const { host: h } = host({ list: [{ name: "c", base: "https://x.example", key: "k" }], outside: () => new Response(text), split: (t) => [t.slice(0, 20), t.slice(20)] }, events);
  let id: number | null = null;
  const done = collect(events, () => id);
  const head = await h.connections!.request({ connection: "c", method: "POST", path: "chat/completions", stream: true });
  id = (head as { streamId: number }).streamId;
  expect(await h.connections!.cancel(id)).toBe(true);
  expect((await done).at(-1)).toEqual({ streamId: id, done: true, error: STREAM_CANCELLED_WORDS });
  expect(await h.connections!.usage!("c")).toMatchObject({ tokensToday: 0, requestsToday: 1 });
});
