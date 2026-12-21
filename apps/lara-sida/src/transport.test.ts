import { expect, test } from "bun:test";
import { ACCEPT_FORMAT } from "lara-delat";
import { createNewerNotes } from "./newer-notes.ts";
import { createTransport, type HostRequester, hostOf, NEEDS_MAC, readHostError, type TransportDeps } from "./transport.ts";

type Call = Parameters<HostRequester["request"]>[0];

/** A hand-written host: answers by the function given, records each call. */
function host(answer: (c: Call) => ReturnType<HostRequester["request"]>, sync?: { lastError: string | null; lastSync: number | null }) {
  const calls: Call[] = [];
  const h: HostRequester = {
    request: (c) => {
      calls.push(c);
      return answer(c);
    },
    ...(sync ? { sync: { status: async () => sync } } : {}),
  };
  return { h, calls };
}

function deps(h: HostRequester | null, fetched: { path: string; init?: RequestInit }[] = []): TransportDeps & { timers: (() => void)[] } {
  const timers: (() => void)[] = [];
  return {
    timers,
    host: () => h,
    fetch: async (path, init) => {
      fetched.push(init === undefined ? { path } : { path, init });
      return new Response("{}", { status: 200 });
    },
    setTimeout: (fn) => timers.push(fn),
    clearTimeout: () => undefined,
  };
}

test("in a browser every call is fetch with exactly the page's arguments", async () => {
  const fetched: { path: string; init?: RequestInit }[] = [];
  const t = createTransport(deps(null, fetched));
  await t.send("/api/pages", { cache: "no-store" });
  await t.send("/api/x", { method: "POST", headers: { "Content-Type": "application/json", "X-Other": "1" }, body: "{}", keepalive: true });
  await t.send("/api/y");
  expect(fetched).toEqual([
    { path: "/api/pages", init: { cache: "no-store" } },
    { path: "/api/x", init: { method: "POST", headers: { "Content-Type": "application/json", "X-Other": "1" }, body: "{}", keepalive: true } },
    { path: "/api/y" },
  ]);
  expect(t.inApplet()).toBe(false);
  expect(t.macReachable()).toBeNull();
});

test("inside Zephium a call goes through request: method, path, body, and only content-type and accept", async () => {
  const { h, calls } = host(async () => ({ status: 201, headers: { "content-type": "application/json", location: "/api/x/1" }, body: '{"id":1}' }));
  const fetched: { path: string }[] = [];
  const t = createTransport(deps(h, fetched));
  const res = await t.send("/api/x?a=1", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", "X-Other": "1" }, body: "{}", cache: "no-store", keepalive: true });
  expect(calls).toEqual([{ method: "POST", path: "/api/x?a=1", headers: { "content-type": "application/json", accept: "application/json" }, body: "{}" }]);
  expect(fetched).toEqual([]);
  expect(res).toBeInstanceOf(Response);
  expect(res.status).toBe(201);
  expect(res.headers.get("location")).toBe("/api/x/1");
  expect(await res.json()).toEqual({ id: 1 });
  expect(t.inApplet()).toBe(true);
  expect(t.macReachable()).toBe(true);
  // GET carries no body; a 204 makes a Response with none.
  const empty = createTransport(deps(host(async () => ({ status: 204, headers: {}, body: "" })).h));
  expect((await empty.send("/api/z", { method: "DELETE" })).status).toBe(204);
});

test("a binary answer, when the host sends bodyBase64, comes back as its bytes", async () => {
  const { h } = host(async () => ({ status: 200, headers: { "content-type": "audio/mpeg" }, body: "", bodyBase64: "//4A" }));
  const res = await createTransport(deps(h)).send("/api/clip");
  expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0xff, 0xfe, 0x00]);
});

test("host failures become what the pages handle: unreachable rejects like fetch, a refusal is 400, busy 503, a binary answer 502", async () => {
  const cases: [string, number | "rejects"][] = [
    ["the applet's server cannot be reached; check that Tailscale is on", "rejects"],
    ["the applet's server took too long to answer", "rejects"],
    ["request: path must be a plain path under /api/ on the applet's own server", 400],
    ["request: the header cookie is not allowed", 400],
    ["too many requests are running; try again shortly", 503],
    ["too many host calls at once; try again shortly", 503],
    ["the server's answer is not text", 502],
    ["the applet host is not ready", "rejects"],
  ];
  for (const [words, want] of cases) {
    const t = createTransport(deps(host(() => Promise.reject(new Error(words))).h));
    if (want === "rejects") {
      await expect(t.send("/api/x")).rejects.toBeInstanceOf(TypeError);
    } else {
      const res = await t.send("/api/x");
      expect({ words, status: res.status }).toEqual({ words, status: want });
      expect(((await res.json()) as { message: string }).message).toBe(words);
    }
  }
  expect(readHostError("the applet's server cannot be reached; check that Tailscale is on")).toEqual({ kind: "unreachable" });
});

test("macReachable follows the requests and the sync rounds; listeners hear each change once", async () => {
  let up = false;
  const { h } = host(() => (up ? Promise.resolve({ status: 200, headers: {}, body: "" }) : Promise.reject(new Error("the applet's server cannot be reached; check that Tailscale is on"))));
  const t = createTransport(deps(h));
  const heard: (boolean | null)[] = [];
  t.onMacChange((r) => heard.push(r));
  expect(t.macReachable()).toBeNull();
  await expect(t.send("/api/x")).rejects.toThrow("cannot be reached");
  await expect(t.send("/api/x")).rejects.toThrow("cannot be reached");
  expect(t.macReachable()).toBe(false);
  up = true;
  await t.send("/api/x");
  expect(t.macReachable()).toBe(true);
  t.noteSync({ lastError: "a secure connection to the applet's server could not be made", lastSync: 5 });
  expect(t.macReachable()).toBe(false);
  t.noteSync({ lastError: null, lastSync: 6 });
  expect(heard).toEqual([false, true, false, true]);
});

test("before any request, the host's last sync round says how the Mac was", async () => {
  const { h } = host(() => new Promise(() => undefined), { lastError: "the applet's server cannot be reached; check that Tailscale is on", lastSync: null });
  const d = deps(h);
  const t = createTransport(d);
  void t.send("/api/x").catch(() => undefined);
  await Bun.sleep(0);
  expect(t.macReachable()).toBe(false);
  // The call that never ends gives up at the timer, as the host would have failed: unreachable, rejected like fetch.
  expect(d.timers).toHaveLength(1);
});

test("in a browser a call gives up after a time only when it is given one", async () => {
  const fetched: { path: string; init?: RequestInit }[] = [];
  const t = createTransport(deps(null, fetched));
  await t.send("/api/x", { method: "POST", timeoutMs: 5 });
  await t.send("/api/x", { method: "POST" });
  const signal = fetched[0]!.init!.signal!;
  if (!signal.aborted) await new Promise((r) => signal.addEventListener("abort", r));
  expect((signal.reason as Error).name).toBe("TimeoutError");
  expect(fetched[1]).toEqual({ path: "/api/x", init: { method: "POST" } });
});

test("the form this Lära knows goes with every write in a browser: one with a time limit, and one sent as the page is left", async () => {
  const fetched: { path: string; init?: RequestInit }[] = [];
  const t = createTransport({ ...deps(null, fetched), form: { accept: ACCEPT_FORMAT, notes: createNewerNotes(() => undefined) } });
  const json = { "Content-Type": "application/json" };
  await t.send("/api/pages/a/purge", { method: "POST", headers: json, body: "{}", timeoutMs: 60_000 });
  await t.send("/api/pages/a/purge", { method: "POST", headers: json, body: "{}", keepalive: true });
  expect(fetched.map((f) => f.init!.headers)).toEqual([{ Accept: ACCEPT_FORMAT, ...json }, { Accept: ACCEPT_FORMAT, ...json }]);
  expect([fetched[0]!.init!.signal instanceof AbortSignal, fetched[1]!.init!.keepalive]).toEqual([true, true]);
});

test("a call the host never answers gives up after the timeout and reads as not reachable", async () => {
  const { h } = host(() => new Promise(() => undefined));
  const d = deps(h);
  const t = createTransport(d);
  const p = t.send("/api/x", { timeoutMs: 5 });
  d.timers[0]!();
  await expect(p).rejects.toBeInstanceOf(TypeError);
  expect(t.macReachable()).toBe(false);
});

test("hostOf wants request: an https page in Zephium has appletHost with Pencil only", () => {
  expect(hostOf({ appletHost: { name: "zephium", pencilStream: () => undefined } })).toBeNull();
  expect(hostOf({})).toBeNull();
  expect(hostOf(undefined)).toBeNull();
  const h = { request: async () => ({ status: 200 }) };
  expect(hostOf({ appletHost: h })).toBe(h);
  expect(NEEDS_MAC).toBe("This needs the Mac. It is not reachable right now.");
});

test("a form (a recording) goes as the body of fetch in a browser; the host carries text only, so there it is refused, never sent", async () => {
  const fetched: { path: string; init?: RequestInit }[] = [];
  const form = new FormData();
  form.set("seconds", "3");
  await createTransport(deps(null, fetched)).send("/api/speech/transcribe", { method: "POST", form });
  expect(fetched).toEqual([{ path: "/api/speech/transcribe", init: { method: "POST", body: form } }]);
  const { h, calls } = host(async () => ({ status: 200, body: "{}" }));
  const res = await createTransport(deps(h)).send("/api/speech/transcribe", { method: "POST", form });
  expect(res.status).toBe(400);
  expect(calls).toEqual([]);
});

test("inside ro this device's own model choices go in the path (the host drops every other header); the page's local answers see the path as given", async () => {
  const { h, calls } = host(async () => ({ status: 200, headers: { "content-type": "application/json" }, body: "{}" }));
  const seen: string[] = [];
  const own = JSON.stringify({ read: { route: "claude-code", model: "haiku" } });
  const { deviceModelsPath } = await import("./models-data.ts");
  const t = createTransport({
    ...deps(h),
    local: () => async (_m, path) => (seen.push(path), path === "/api/local" ? new Response("{}") : null),
    devicePath: async (path) => deviceModelsPath(path, () => own),
    deviceHeaders: () => ({ "x-lara-models": own }),
  });
  await t.send("/api/canvas/region/a/convert", { method: "POST", headers: { "Content-Type": "application/json", "x-lara-models": own }, body: "{}" });
  await t.send("/api/local");
  expect(seen).toEqual(["/api/canvas/region/a/convert", "/api/local"]);
  expect(calls).toEqual([
    { method: "POST", path: "/api/canvas/region/a/convert?lara-models=" + Buffer.from(own, "utf8").toString("base64url"), headers: { "content-type": "application/json" }, body: "{}" },
  ]);
});
