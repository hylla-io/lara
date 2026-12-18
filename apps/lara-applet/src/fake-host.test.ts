import { expect, test } from "bun:test";
import { AppletRuleError, createFakeHost, requestPathProblem } from "./fake-host.ts";
import { APPLET_SYNC_EVENT, type AppletSyncEvent, findAppletHost } from "./host.ts";

test("a request outside /api/ is refused before the server sees it", async () => {
  const host = createFakeHost({ server: () => new Response("ok") });
  const bad = ["/sync/push", "api/x", "https://evil.example/api/x", "//evil.example/api/x", "/api/../sync/push", "/api/%2e%2e/sync", "/api//x", "/api/x#y", "/api\\x", "/apix"];
  for (const p of bad) {
    expect({ p, why: requestPathProblem(p) === null }).toEqual({ p, why: false });
    await expect(host.request(p)).rejects.toThrow(AppletRuleError);
  }
  expect(host.passed).toEqual([]);
  expect(requestPathProblem("/api/pages?limit=2")).toBeNull();
});

test("only content-type and accept are passed; others are dropped", async () => {
  const host = createFakeHost({ server: () => new Response("{}") });
  await host.request("/api/pages", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: "x", Cookie: "y" }, body: "{}" });
  expect(host.passed[0]!.headers).toEqual({ "content-type": "application/json", accept: "application/json" });
  expect(host.dropped).toEqual(["authorization", "cookie"]);
  expect(new TextDecoder().decode(host.passed[0]!.body!)).toBe("{}");
});

test("a redirect comes back as it is and is not followed", async () => {
  let calls = 0;
  const host = createFakeHost({
    server: () => {
      calls++;
      return new Response(null, { status: 302, headers: { Location: "/api/elsewhere" } });
    },
  });
  const r = await host.request("/api/x");
  expect(r.status).toBe(302);
  expect(r.headers.get("location")).toBe("/api/elsewhere");
  expect(calls).toBe(1);
});

test("log, blobs, kv and sync keep what the page gives them", async () => {
  const events = new EventTarget();
  const host = createFakeHost({ server: () => new Response(""), events });
  const note = { text: "a" };
  expect(await host.log.append(note)).toEqual({ seq: 1 });
  note.text = "changed";
  await host.log.append({ text: "b" });
  expect(await host.log.since(0)).toEqual([
    { seq: 1, entry: { text: "a" } },
    { seq: 2, entry: { text: "b" } },
  ]);
  expect(await host.log.since(1, 1)).toEqual([{ seq: 2, entry: { text: "b" } }]);

  const { sha256 } = await host.blobs.put(new TextEncoder().encode("abc"), "text/plain");
  expect(sha256).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(new TextDecoder().decode((await host.blobs.get(sha256))!.bytes)).toBe("abc");
  expect(await host.blobs.get("0".repeat(64))).toBeNull();

  await host.kv.set("zoom", "2");
  expect(await host.kv.get("zoom")).toBe("2");
  await host.kv.delete("zoom");
  expect(await host.kv.get("zoom")).toBeNull();

  const seen: unknown[] = [];
  events.addEventListener(APPLET_SYNC_EVENT, (e) => seen.push((e as AppletSyncEvent).detail));
  expect((await host.sync.status()).state).toBe("idle");
  host.setSync({ state: "syncing", pending: 3, lastSync: null });
  expect(await host.sync.status()).toEqual({ state: "syncing", pending: 3, lastSync: null });
  expect(seen).toEqual([{ state: "syncing", pending: 3, lastSync: null }]);
});

test("findAppletHost finds the host on a scope, or gives null", () => {
  const host = createFakeHost({ server: () => new Response("") });
  expect(findAppletHost({ appletHost: host })).toBe(host);
  expect(findAppletHost({})).toBeNull();
  expect(findAppletHost(null)).toBeNull();
});
