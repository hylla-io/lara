import { expect, test } from "bun:test";
import { awkwardParts, createFakeHost, type FakeConnectionsOptions, OUTSIDE_UNREACHABLE, outsideRequestProblem, STREAM_CANCELLED_WORDS, TOKEN_CAP_WORDS } from "./fake-host.ts";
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
  id = ((await h.connections!.request({ connection: "openrouter", method: "POST", path: "chat/completions", stream: true })) as { streamId: number }).streamId;
  await new Promise((r) => setTimeout(r, 3));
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
  expect(await capped.connections!.usage!("c")).toMatchObject({ tokensToday: 10, requestsToday: 1, tokenCap: 10, requestCap: 0 });
  await expect(capped.connections!.request({ connection: "c", method: "POST", path: "chat/completions" })).rejects.toThrow(TOKEN_CAP_WORDS);
});

test("awkward parts: every cut keeps the text, and never splits a character's two halves", () => {
  const t = "data: " + "\u{1F600}".repeat(7) + "\r\n\r\n";
  const parts = awkwardParts(t);
  expect(parts.join("")).toBe(t);
  for (const p of parts) expect(isLow(p.charCodeAt(0))).toBe(false);
});
