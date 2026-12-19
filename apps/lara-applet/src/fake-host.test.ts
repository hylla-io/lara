import { expect, test } from "bun:test";
import { AppletRuleError, BUSY_WORDS, createFakeHost, NOT_TEXT_WORDS, requestMethodProblem, requestPathProblem, UNREACHABLE_WORDS } from "./fake-host.ts";
import { APPLET_SYNC_EVENT, type AppletSyncEvent, findAppletHost, MAX_REQUEST_BODY, MAX_SINCE_LIMIT } from "./host.ts";

const ok = () => new Response("{}", { headers: { "Content-Type": "application/json" } });
const PATH_WORDS = "request: path must be a plain path under /api/ on the applet's own server";

test("a path Zephium refuses is refused with its words before the server sees it", async () => {
  const host = createFakeHost({ server: ok });
  // calls.rs:577-585 and 677-685: each of these is refused by Zephium.
  const bad = ["/sync/push", "api/x", "https://evil.example/api/x", "//evil.example/api/", "/api/../sync/push", "/api/%2e%2e/sync/push", "/api/%2E./sync/push", "/api/x%2F..%2fsync", "/api/x%5C%2E%2E%5Csync", "/api/x y", "/api//x", "/api/x#y", "/api\\x", "/apix", "/api/caf\u{e9}", "/api/x?q=a..b", "/api/" + "a".repeat(2048)];
  for (const p of bad) {
    expect({ p, why: requestPathProblem(p) }).toEqual({ p, why: PATH_WORDS });
    await expect(host.request({ method: "GET", path: p })).rejects.toThrow(PATH_WORDS);
  }
  expect(host.passed).toEqual([]);
  // calls.rs:686: these pass, an encoded slash in the query too.
  for (const p of ["/api/pages?q=a%2Fb", "/api/pages/p%20one", "/api/v1.2/x", "/api/pages/caf%C3%A9?limit=2"]) expect(requestPathProblem(p)).toBeNull();
});

test("a header other than content-type and accept refuses the whole call, and a header must be plain", async () => {
  const host = createFakeHost({ server: ok });
  await expect(host.request({ method: "GET", path: "/api/x", headers: { Cookie: "a" } })).rejects.toThrow("request: the header cookie is not allowed");
  await expect(host.request({ method: "GET", path: "/api/x", headers: { "x-zs-sig": "a" } })).rejects.toThrow("request: the header x-zs-sig is not allowed");
  await expect(host.request({ method: "GET", path: "/api/x", headers: { accept: "a\r\nx: y" } })).rejects.toThrow("request: the header accept is not plain");
  await expect(host.request({ method: "GET", path: "/api/x", headers: { accept: "a".repeat(257) } })).rejects.toThrow("not plain");
  expect(host.passed).toEqual([]);
  await host.request({ method: "post", path: "/api/pages", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: "{}" });
  expect(host.passed).toEqual([{ method: "POST", path: "/api/pages", headers: { accept: "application/json", "content-type": "application/json" }, body: new TextEncoder().encode("{}") }]);
});

test("methods: GET, HEAD, POST, PUT and DELETE in any case; any other is refused", async () => {
  const host = createFakeHost({ server: ok });
  for (const m of ["PATCH", "OPTIONS", "TRACE", "CONNECT"]) {
    expect(requestMethodProblem(m)).toBe("request: method must be GET, HEAD, POST, PUT or DELETE");
    await expect(host.request({ method: m, path: "/api/x" })).rejects.toThrow(AppletRuleError);
  }
  for (const m of ["get", "HEAD", "Post", "PUT", "delete"]) await host.request({ method: m, path: "/api/x" });
  expect(host.passed.map((r) => r.method)).toEqual(["GET", "HEAD", "POST", "PUT", "DELETE"]);
});

test("the body is text or bytes (sent as bodyBase64), at most 13 MB; an older Zephium takes text only", async () => {
  const host = createFakeHost({ server: ok });
  await host.request({ method: "POST", path: "/api/x", body: new Uint8Array([1, 2, 255]) });
  await host.request({ method: "POST", path: "/api/x", bodyBase64: "AQL/" });
  await host.request({ method: "POST", path: "/api/x", body: "hé" });
  expect(host.passed.map((r) => [...r.body])).toEqual([[1, 2, 255], [1, 2, 255], [104, 195, 169]]);
  await expect(host.request({ method: "POST", path: "/api/x", body: "a", bodyBase64: "AQ==" })).rejects.toThrow("request: give body or bodyBase64, not both");
  await expect(host.request({ method: "POST", path: "/api/x", bodyBase64: "***" })).rejects.toThrow("request: bodyBase64 does not read");
  const old = createFakeHost({ server: ok, textOnly: true });
  await expect(old.request({ method: "POST", path: "/api/x", body: new Uint8Array([1]) })).rejects.toThrow(/^bad arguments/);
  await expect(old.request({ method: "GET", path: "/api/x", binary: true })).rejects.toThrow(/unknown field/);
});

test("the body is at most 13 MB; an unknown argument is refused", async () => {
  const host = createFakeHost({ server: ok });
  await expect(host.request({ method: "POST", path: "/api/x", body: "x".repeat(MAX_REQUEST_BODY + 1) })).rejects.toThrow("request: the body is larger than 13 MB");
  await expect(host.request({ method: "GET", path: "/api/x", cache: "no-store" } as never)).rejects.toThrow(/unknown field/);
  await expect(host.request({ path: "/api/x" } as never)).rejects.toThrow(/missing field/);
  expect(host.passed).toEqual([]);
});

test("an answer comes back as status, three headers and text; a redirect is not followed; bytes come as bodyBase64", async () => {
  let calls = 0;
  const host = createFakeHost({
    server: (r) => {
      calls++;
      if (r.path === "/api/bin") return new Response(new Uint8Array([0xff, 0xfe, 0x00]), { headers: { "Content-Type": "audio/mpeg" } });
      return new Response("moved", { status: 302, headers: { Location: "/api/elsewhere", "Set-Cookie": "a=b", "Content-Type": "text/plain" } });
    },
  });
  const a = await host.request({ method: "GET", path: "/api/x" });
  expect(a).toEqual({ status: 302, headers: { "content-type": "text/plain", location: "/api/elsewhere" }, body: "moved" });
  expect(calls).toBe(1);
  expect(await host.request({ method: "GET", path: "/api/bin" })).toEqual({ status: 200, headers: { "content-type": "audio/mpeg" }, body: "", bodyBase64: "//4A" });
  expect(await host.request({ method: "GET", path: "/api/x", binary: true })).toMatchObject({ body: "", bodyBase64: btoa("moved") });
  const old = createFakeHost({ server: () => new Response(new Uint8Array([0xff])), textOnly: true });
  await expect(old.request({ method: "GET", path: "/api/bin" })).rejects.toThrow(NOT_TEXT_WORDS);
});

test("with the Mac unreachable a request fails with Zephium's words; four run at once, a fifth is turned away", async () => {
  const host = createFakeHost({ server: ok });
  host.setReachable(false);
  await expect(host.request({ method: "GET", path: "/api/x" })).rejects.toThrow(UNREACHABLE_WORDS);
  const thrower = createFakeHost({ server: () => Promise.reject(new Error("ECONNREFUSED")) });
  await expect(thrower.request({ method: "GET", path: "/api/x" })).rejects.toThrow(UNREACHABLE_WORDS);

  let release: () => void = () => undefined;
  const gate = new Promise<void>((r) => (release = r));
  const slow = createFakeHost({ server: async () => (await gate, ok()) });
  const four = [1, 2, 3, 4].map(() => slow.request({ method: "GET", path: "/api/x" }));
  await expect(slow.request({ method: "GET", path: "/api/x" })).rejects.toThrow(BUSY_WORDS);
  release();
  expect((await Promise.all(four)).map((a) => a.status)).toEqual([200, 200, 200, 200]);
});

test("log: append answers order, id, device, seq and time; an id is a lower-case uuid kept once; since pages by order", async () => {
  const host = createFakeHost({ server: ok, now: () => 1000, device: "dev1" });
  const note = { text: "a" };
  const a = await host.log.append({ kind: "stroke.add", payload: note });
  expect(a).toMatchObject({ order: 1, device: "dev1", seq: 1, time: 1000 });
  note.text = "changed";
  const id = "0b6f2a8e-7c1d-4e8a-9b3c-2f1e0d9c8b7a";
  const b = await host.log.append({ kind: "page.create", payload: { p: 1 }, id });
  expect(await host.log.append({ kind: "page.create", payload: { p: 2 }, id })).toEqual(b);
  await expect(host.log.append({ kind: "a", payload: 1, id: "0B6F2A8E-7C1D-4E8A-9B3C-2F1E0D9C8B7A" })).rejects.toThrow("id must be a lower-case uuid");
  await expect(host.log.append({ kind: "Bad", payload: 1 })).rejects.toThrow("kind must be 1 to 64");
  await expect(host.log.append({ kind: "a", payload: "x".repeat(256 * 1024) })).rejects.toThrow("payload is larger than 256 KB");
  await expect(host.log.append({ kind: "a" } as never)).rejects.toThrow(/missing field/);
  const page = await host.log.since(0);
  expect(page.entries.map((e) => [e.order, e.kind, e.payload, e.mine, e.sent])).toEqual([
    [1, "stroke.add", { text: "a" }, true, false],
    [2, "page.create", { p: 1 }, true, false],
  ]);
  expect(page).toMatchObject({ last: 2, more: false });
  expect(await host.log.since(1, 1)).toMatchObject({ last: 2, more: false });
  expect(await host.log.since(0, 1)).toMatchObject({ last: 1, more: true });
  expect(await host.log.since(5)).toEqual({ entries: [], last: 5, more: false });
  host.pull([{ id: "1b6f2a8e-7c1d-4e8a-9b3c-2f1e0d9c8b7a", device: "dev2", seq: 1, time: 5, kind: "page.rename", payload: { t: "x" } }]);
  expect((await host.log.since(2)).entries.map((e) => [e.order, e.device, e.mine, e.sent])).toEqual([[3, "dev2", false, true]]);
  expect(MAX_SINCE_LIMIT).toBe(500);
});

test("blobs, kv and sync keep Zephium's shapes and bounds", async () => {
  const events = new EventTarget();
  const host = createFakeHost({ server: ok, events });
  const put = await host.blobs.put(new TextEncoder().encode("abc"));
  expect(put).toEqual({ hash: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", size: 3 });
  expect(new TextDecoder().decode((await host.blobs.get(put.hash))!)).toBe("abc");
  expect(await host.blobs.get("0".repeat(64))).toBeNull();
  await expect(host.blobs.get("ABC")).rejects.toThrow("a blob is named by 64 lower-case hex digits");
  await expect(host.blobs.put("text" as never)).rejects.toThrow("blobs.put takes bytes");

  await host.kv.set("zoom", { level: 2 });
  expect(await host.kv.get("zoom")).toEqual({ level: 2 });
  expect(await host.kv.delete("zoom")).toBe(true);
  expect(await host.kv.delete("zoom")).toBe(false);
  expect(await host.kv.get("zoom")).toBeNull();
  await expect(host.kv.set("", 1)).rejects.toThrow("a key is 1 to 256 bytes");
  await expect(host.kv.set("k", "x".repeat(64 * 1024))).rejects.toThrow("a value may be at most 64 KB");

  const seen: unknown[] = [];
  events.addEventListener(APPLET_SYNC_EVENT, (e) => seen.push((e as AppletSyncEvent).detail));
  await host.log.append({ kind: "a", payload: 1 });
  expect(await host.sync.status()).toMatchObject({ name: "lara", pendingEntries: 1, lastSync: null, lastError: null, syncing: false });
  host.setReachable(false);
  expect(await host.sync.now()).toMatchObject({ pendingEntries: 1, lastError: UNREACHABLE_WORDS });
  host.setReachable(true);
  expect(await host.sync.now()).toMatchObject({ pendingEntries: 0, lastError: null });
  expect((await host.log.since(0)).entries[0]!.sent).toBe(true);
  expect(seen).toHaveLength(2);
  expect(seen[1]).toMatchObject({ pulled: 0, lastError: null });
});

test("findAppletHost wants the door: an https page in Zephium has appletHost without request", () => {
  const host = createFakeHost({ server: ok });
  expect(findAppletHost({ appletHost: host })).toBe(host);
  const pencilOnly = { name: "zephium", version: 1, pencil: host.pencil, pencilStream: host.pencilStream, pencilFeedback: host.pencilFeedback, inkSurface: host.inkSurface };
  expect(findAppletHost({ appletHost: pencilOnly })).toBeNull();
  expect(findAppletHost({})).toBeNull();
  expect(findAppletHost(null)).toBeNull();
});

test("pencil calls are kept as the support script posts them", () => {
  const host = createFakeHost({ server: ok });
  host.pencilStream({ hover: true });
  host.pencilFeedback("snap", { x: 1, y: 2 });
  host.pencilFeedback("snap", { x: Number.NaN, y: 2 });
  host.inkSurface(true);
  expect(host.pencilCalls).toEqual([
    { op: "stream", args: [{ hover: true, samples: false }] },
    { op: "feedback", args: ["snap", { x: 1, y: 2 }] },
    { op: "ink", args: [true] },
  ]);
  expect(host.pencil).toMatchObject({ model: "unknown", hover: false });
});
