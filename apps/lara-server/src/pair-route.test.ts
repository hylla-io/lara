import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";

import { join } from "node:path";
import { HEADER_DEVICE, HEADER_NONCE, HEADER_SIG, HEADER_TS, parsePairLink, sign } from "lara-delat";
import { createDeviceRegistry, type DeviceFiles } from "./devices.ts";
import { startServer } from "./index.ts";
import { API_DEVICES, API_PAIR, createPairRoute, isPairPath, NO_HTTPS_NAME, NOT_FROM_PAGE, PAIR_HEADER, pairBase, rateLimit, replayLastSeen, SIGNED_REFUSED, TOO_MANY } from "./pair-route.ts";
import type { Door } from "./rules.ts";

afterAll(removeTempDirs);

const NAME = "mac.tail1.ts.net";
const DOOR: Door = { host: NAME, scheme: "https", hsts: true };
const LOCAL: Door = { host: "127.0.0.1:8790", scheme: "http", hsts: false };

function memoryFiles(): DeviceFiles & { text: string | null } {
  const f = {
    text: null as string | null,
    read: async () => f.text,
    write: async (t: string) => void (f.text = t),
  };
  return f;
}

/** Counting bytes, so each pairing has its own id and secret. */
function countingBytes() {
  let n = 0;
  return (size: number) => Uint8Array.from({ length: size }, () => (n++ * 37 + 11) & 255);
}

function setup(options: { allowHosts?: string[]; behindHttps?: boolean; tls?: boolean; seen?: Map<string, number>; max?: number } = {}) {
  const files = memoryFiles();
  const logs: string[] = [];
  let clock = 1_766_000_000_000;
  const devices = createDeviceRegistry({ files });
  const route = createPairRoute({
    devices,
    allowHosts: options.allowHosts ?? [NAME],
    behindHttps: options.behindHttps ?? true,
    tls: options.tls ?? false,
    port: () => 8790,
    randomBytes: countingBytes(),
    now: () => clock,
    lastSeen: async () => options.seen ?? new Map(),
    log: (l) => void logs.push(l),
    ...(options.max !== undefined ? { limit: { max: options.max, windowMs: 60_000 } } : {}),
  });
  const page = { origin: "https://" + NAME, [PAIR_HEADER]: "1", "sec-fetch-site": "same-origin", "content-type": "application/json" };
  const call = async (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; door?: Door; signed?: boolean } = {}) => {
    const method = init.method ?? (init.body !== undefined ? "POST" : "GET");
    const request = new Request("http://127.0.0.1:8790" + path, { method, headers: init.headers ?? (method === "GET" ? {} : page), ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
    const r = await route(request, { door: init.door ?? DOOR, signed: init.signed ?? false });
    return { status: r.status, headers: r.headers, body: (await r.json()) as any };
  };
  return { files, logs, devices, call, page, tick: (ms: number) => void (clock += ms) };
}

describe("pairing from Settings", () => {
  test("the paths it answers", () => {
    expect([API_PAIR, API_DEVICES, "/api/devices/AAECAwQFBgcICQoLDA0ODw/revoke"].map(isPairPath)).toEqual([true, true, true]);
    expect(["/api/devices/x/y", "/api/pairs", "/api/devices/", "/api/devices/a.b/revoke"].map(isPairPath)).toEqual([false, false, false, false]);
  });

  test("a pair makes one device in the store, as the CLI does, and answers its link once", async () => {
    const t = setup();
    const made = await t.call(API_PAIR, { body: { label: " iPad " } });
    expect(made.status).toBe(200);
    expect(made.headers.get("cache-control")).toBe("no-store");
    const link = parsePairLink(made.body.link);
    expect(link.base).toBe("https://" + NAME);
    expect(made.body.device).toEqual({ id: link.device, label: "iPad" });
    expect(Object.keys(made.body).sort()).toEqual(["device", "link"]);
    // The store holds the secret, for the signature check; nothing else answers it.
    expect(await t.devices.secretFor(link.device)).toBe(link.secret);
    const listed = await t.call(API_DEVICES);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([{ id: link.device, label: "iPad", pairedAt: 1_766_000_000_000, revoked: false }]);
    expect(JSON.stringify(listed.body)).not.toContain(link.secret);
    // A second pair is a second device, never the first one's link again.
    const again = await t.call(API_PAIR, { body: { label: "iPad" } });
    expect(parsePairLink(again.body.link).device).not.toBe(link.device);
    expect(t.logs.join("\n")).not.toContain(link.secret);
    expect(t.logs.join("\n")).not.toContain("ro-applet");
  });

  test("a pair that did not come from the page itself is refused", async () => {
    const t = setup();
    const label = { label: "iPad" };
    const without = (k: string) => Object.fromEntries(Object.entries(t.page).filter(([key]) => key !== k));
    const cases: [string, Record<string, string>][] = [
      ["no header", without(PAIR_HEADER)],
      ["a header with another value", { ...t.page, [PAIR_HEADER]: "yes" }],
      ["no Origin", without("origin")],
      ["another site's Origin", { ...t.page, origin: "https://evil.example" }],
      ["http for an https door", { ...t.page, origin: "http://" + NAME }],
      ["cross-site", { ...t.page, "sec-fetch-site": "cross-site" }],
      ["same-site but not same-origin", { ...t.page, "sec-fetch-site": "same-site" }],
    ];
    for (const [what, headers] of cases) {
      const r = await t.call(API_PAIR, { body: label, headers });
      expect({ what, status: r.status, message: r.body.message }).toEqual({ what, status: 403, message: NOT_FROM_PAGE });
    }
    // A browser that sends no Sec-Fetch-Site is let through on the header and the Origin.
    expect((await t.call(API_PAIR, { body: label, headers: without("sec-fetch-site") })).status).toBe(200);
    expect((await t.call(API_PAIR, { method: "GET" })).status).toBe(405);
    expect(t.files.text === null ? 0 : JSON.parse(t.files.text).devices.length).toBe(1);
  });

  test("a call signed by a paired device may list devices but never pair or revoke", async () => {
    const t = setup();
    const first = await t.call(API_PAIR, { body: { label: "iPad" } });
    const id = first.body.device.id as string;
    const listed = await t.call(API_DEVICES, { signed: true });
    expect(listed.status).toBe(200);
    for (const path of [API_PAIR, API_DEVICES + "/" + id + "/revoke"]) {
      const r = await t.call(path, { body: { label: "more" }, signed: true });
      expect([r.status, r.body.message]).toEqual([403, SIGNED_REFUSED]);
    }
    expect((await t.call(API_DEVICES)).body.length).toBe(1);
    expect((await t.call(API_DEVICES)).body[0].revoked).toBe(false);
  });

  test("five pairs a minute, then a plain refusal with Retry-After, then again after the minute", async () => {
    const t = setup();
    for (let i = 0; i < 5; i++) expect((await t.call(API_PAIR, { body: { label: "iPad " + i } })).status).toBe(200);
    const sixth = await t.call(API_PAIR, { body: { label: "iPad 6" } });
    expect([sixth.status, sixth.body.message, sixth.headers.get("retry-after")]).toEqual([429, TOO_MANY, "60"]);
    t.tick(30_000);
    expect((await t.call(API_PAIR, { body: { label: "iPad 6" } })).headers.get("retry-after")).toBe("30");
    t.tick(30_000);
    expect((await t.call(API_PAIR, { body: { label: "iPad 6" } })).status).toBe(200);
    expect((await t.call(API_DEVICES)).body.length).toBe(6);
  });

  test("a bad name is refused and makes nothing", async () => {
    const t = setup();
    for (const body of [{}, { label: "" }, { label: "   " }, { label: "x".repeat(65) }, { label: "a\u0007b" }, { label: 4 }]) {
      expect((await t.call(API_PAIR, { body })).status).toBe(400);
    }
    expect(t.files.text).toBeNull();
  });

  test("revoke: the device is marked, its secret stops working, and an unknown id is 404", async () => {
    const t = setup();
    const made = await t.call(API_PAIR, { body: { label: "iPhone" } });
    const id = made.body.device.id as string;
    const gone = await t.call(API_DEVICES + "/" + id + "/revoke", { body: {} });
    expect([gone.status, gone.body]).toEqual([200, { id, revoked: true }]);
    expect(await t.devices.secretFor(id)).toBeNull();
    expect((await t.call(API_DEVICES)).body[0].revoked).toBe(true);
    expect((await t.call(API_DEVICES + "/AAAAAAAAAAAAAAAAAAAAAA/revoke", { body: {} })).status).toBe(404);
    // Revoking is guarded as pairing is.
    expect((await t.call(API_DEVICES + "/" + id + "/revoke", { body: {}, headers: { origin: "https://evil.example", [PAIR_HEADER]: "1" } })).status).toBe(403);
  });

  test("the list carries when each device was last seen, from the replay floor", async () => {
    const seen = new Map<string, number>();
    const t = setup({ seen });
    const id = (await t.call(API_PAIR, { body: { label: "iPad" } })).body.device.id as string;
    seen.set(id, 1_766_000_123_000);
    expect((await t.call(API_DEVICES)).body[0].lastSeen).toBe(1_766_000_123_000);
    const dir = await tempDir("lara-pair-seen-");
    try {
      const path = join(dir, "replay.json");
      expect((await replayLastSeen(path)()).size).toBe(0);
      await writeFile(path, JSON.stringify({ v: 1, newest: { [id]: 1_766_000_200 } }));
      expect((await replayLastSeen(path)()).get(id)).toBe(1_766_000_200_000);
      await writeFile(path, "not json");
      expect((await replayLastSeen(path)()).size).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("with no https name on the tailnet a pair is refused plainly and makes nothing", async () => {
    const t = setup({ allowHosts: [], behindHttps: false });
    const r = await t.call(API_PAIR, { body: { label: "iPad" }, door: LOCAL, headers: { ...t.page, origin: "http://127.0.0.1:8790" } });
    expect([r.status, r.body.message]).toEqual([409, NO_HTTPS_NAME]);
    expect(t.files.text).toBeNull();
  });

  test("the base: the page's own https door, else the proxy's name, else the TLS listener's name and port", () => {
    const at = (door: Door, o: { allowHosts?: string[]; behindHttps?: boolean; tls?: boolean } = {}) =>
      pairBase({ door, allowHosts: o.allowHosts ?? [NAME], behindHttps: o.behindHttps ?? false, tls: o.tls ?? false, port: 8790 });
    expect(at({ host: NAME + ":8443", scheme: "https", hsts: true })).toBe("https://" + NAME + ":8443");
    expect(at(DOOR)).toBe("https://" + NAME);
    expect(at(LOCAL, { behindHttps: true })).toBe("https://" + NAME);
    expect(at(LOCAL, { tls: true })).toBe("https://" + NAME + ":8790");
    expect(at(LOCAL)).toBeNull();
    expect(at(LOCAL, { allowHosts: ["lara.local"], behindHttps: true })).toBeNull();
    // An https door on a name that is not on the tailnet is never the base.
    expect(at({ host: "lara.local", scheme: "https", hsts: false }, { allowHosts: ["lara.local", NAME], behindHttps: true })).toBe("https://" + NAME);
  });

  test("the rate limit is a sliding window", () => {
    let now = 0;
    const l = rateLimit({ max: 2, windowMs: 1000, now: () => now });
    expect([l.take().ok, l.take().ok, l.take().ok]).toEqual([true, true, false]);
    now = 999;
    expect(l.take()).toEqual({ ok: false, retryAfterSeconds: 1 });
    now = 1000;
    expect([l.take().ok, l.take().ok, l.take().ok]).toEqual([true, true, false]);
  });
});

describe("pairing through the running server", () => {
  test("Host and Origin checks hold, a signed device cannot pair, and the secret is in no log line", async () => {
    const dataDir = await tempDir("lara-pair-server-");
    const logs: string[] = [];
    const server = await startServer({ port: 0, tailscale: false, allowHosts: [NAME], behindHttps: true, dev: false, dataDir, log: (l) => void logs.push(l), env: () => undefined });
    try {
      const base = "http://127.0.0.1:" + server.port;
      const pageHeaders = { host: NAME, origin: "https://" + NAME, [PAIR_HEADER]: "1", "content-type": "application/json" };
      const made = await fetch(base + API_PAIR, { method: "POST", headers: pageHeaders, body: JSON.stringify({ label: "iPad" }) });
      expect(made.status).toBe(200);
      expect(made.headers.get("x-content-type-options")).toBe("nosniff");
      const link = parsePairLink(((await made.json()) as { link: string }).link);
      expect(link.base).toBe("https://" + NAME);
      // A Host that is not this server's is refused before the route.
      expect((await fetch(base + API_PAIR, { method: "POST", headers: { ...pageHeaders, host: "evil.example" }, body: "{}" })).status).toBe(403);
      // The page on 127.0.0.1 pairs too, with the proxy's name as the base.
      const local = await fetch(base + API_PAIR, { method: "POST", headers: { origin: base, [PAIR_HEADER]: "1" }, body: JSON.stringify({ label: "Mac" }) });
      expect(local.status).toBe(200);
      expect(parsePairLink(((await local.json()) as { link: string }).link).base).toBe("https://" + NAME);
      // Signed by the new device: listing works, pairing does not.
      const signed = async (method: string, path: string, body: string) => {
        const ts = String(Math.floor(Date.now() / 1000));
        const nonce = crypto.randomUUID().replaceAll("-", "");
        const bytes = new TextEncoder().encode(body);
        const sig = await sign({ secret: link.secret, method, pathWithQuery: path, ts, nonce, body: bytes });
        const headers: Record<string, string> = { host: NAME, [HEADER_DEVICE]: link.device, [HEADER_TS]: ts, [HEADER_NONCE]: nonce, [HEADER_SIG]: sig };
        return fetch(base + path, { method, headers: method === "GET" ? headers : { ...headers, origin: "https://" + NAME, [PAIR_HEADER]: "1" }, ...(method === "GET" ? {} : { body }) });
      };
      const listed = await signed("GET", API_DEVICES, "");
      expect(listed.status).toBe(200);
      const list = (await listed.json()) as { id: string; lastSeen?: number }[];
      expect(list.map((d) => d.id)).toContain(link.device);
      expect(list.find((d) => d.id === link.device)?.lastSeen).toBeGreaterThan(0);
      const minted = await signed("POST", API_PAIR, JSON.stringify({ label: "more" }));
      expect([minted.status, ((await minted.json()) as { message: string }).message]).toEqual([403, SIGNED_REFUSED]);
      // A forged signature is refused before the route.
      expect((await fetch(base + API_DEVICES, { headers: { host: NAME, [HEADER_DEVICE]: link.device, [HEADER_TS]: "1", [HEADER_NONCE]: "abcdefgh", [HEADER_SIG]: "x" } })).status).toBe(401);
      const stored = JSON.parse(await readFile(join(dataDir, "devices.json"), "utf8")) as { devices: unknown[] };
      expect(stored.devices.length).toBe(2);
      expect(logs.join("\n")).not.toContain(link.secret);
      expect(logs.join("\n")).not.toContain("ro-applet");
    } finally {
      server.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 60_000);
});
