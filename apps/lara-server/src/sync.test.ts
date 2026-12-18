import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import {
  type Entry,
  HEADER_SIG,
  HEADER_TS,
  HEADER_NONCE,
  parsePairLink,
  sha256Hex,
  signedHeaders,
  validatePullReply,
  verify,
} from "lara-delat";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog, type SeqGap } from "./changelog.ts";
import { createDeviceRegistry } from "./devices.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { handleSync, pathWithQuery, type SyncDeps, UNAUTHORISED_BODY } from "./sync.ts";
import { encode, memoryBlobFiles, memoryDeviceFiles, memoryLogFiles } from "./test-fakes.ts";

const BASE = "http://127.0.0.1:8790";

async function setup(options: { maxBytes?: number; floorFiles?: ReturnType<typeof memoryDeviceFiles>; deviceFiles?: ReturnType<typeof memoryDeviceFiles> } = {}) {
  let clock = 1_700_000_000_000;
  let nonce = 0;
  let seed = 0;
  const gaps: SeqGap[] = [];
  const devices = createDeviceRegistry({ files: options.deviceFiles ?? memoryDeviceFiles() });
  const floorFiles = options.floorFiles ?? memoryDeviceFiles();
  const blobs = await openBlobStore({ files: memoryBlobFiles() });
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles(), caps: { maxPages: 100, maxBytes: options.maxBytes ?? 1e9, otherBytes: blobs.bytes } });
  const deps: SyncDeps = {
    log,
    blobs,
    devices,
    nonces: createNonceMemory(),
    floor: await openReplayFloor({ files: floorFiles }),
    now: () => clock,
    newNonce: () => "reply-nonce-" + nonce++,
    onGaps: (g) => gaps.push(...g),
  };
  const pair = async () => {
    seed += 1;
    const s = seed;
    const { link } = await devices.pair({ label: "dev" + s, base: "https://mac.tail1.ts.net", randomBytes: (k) => new Uint8Array(k).map((_, i) => (i * 31 + s * 7 + k) & 255), now: () => clock });
    return parsePairLink(link);
  };
  let sent = 0;
  const call = async (who: { device: string; secret: string }, method: string, target: string, body?: Uint8Array, over: Record<string, string> = {}) => {
    const bytes = body ?? new Uint8Array();
    const headers = await signedHeaders({ secret: who.secret, device: who.device, method, pathWithQuery: target, nowSeconds: clock / 1000, nonce: "req-nonce-" + sent++, body: bytes });
    const request = new Request(BASE + target, { method, headers: { ...headers, ...over }, ...(body ? { body: new Uint8Array(bytes) } : {}) });
    const response = await handleSync(deps, request);
    return { request, response, bytes: new Uint8Array(await response.arrayBuffer()) };
  };
  return { deps, log, devices, gaps, pair, call, floorFiles, tick: (ms: number) => (clock += ms) };
}

const stroke = (id: string) => JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.5 }] }));

let ids = 0;
function entry(device: string, seq: number, kind = "stroke.add", payload: unknown = { v: 1, page: "p1", stroke: stroke("s" + seq + device.slice(0, 3)) }): Entry {
  ids += 1;
  return { id: "aaaaaaaa-0000-4000-8000-" + String(ids).padStart(12, "0"), device, seq, time: 1, kind, payload: payload as never };
}
const pushBody = (device: string, entries: Entry[]) => encode(JSON.stringify({ v: 1, applet: "lara", device, entries }));

test("push twice, pull from a second device, and every reply is signed", async () => {
  const s = await setup();
  const ipad = await s.pair();
  const phone = await s.pair();
  const list = [entry(ipad.device, 1), entry(ipad.device, 2)];
  const push = await s.call(ipad, "POST", "/sync/push", pushBody(ipad.device, list));
  expect(push.response.status).toBe(200);
  expect(JSON.parse(new TextDecoder().decode(push.bytes))).toEqual({ v: 1, have: list.map((e) => e.id) });
  const h = push.response.headers;
  expect(await verify({ secret: ipad.secret, method: "REPLY", pathWithQuery: "/sync/push", ts: h.get(HEADER_TS)!, nonce: h.get(HEADER_NONCE)!, body: push.bytes, sig: h.get(HEADER_SIG)! })).toBe(true);

  const again = await s.call(ipad, "POST", "/sync/push", pushBody(ipad.device, list));
  expect(JSON.parse(new TextDecoder().decode(again.bytes))).toEqual({ v: 1, have: list.map((e) => e.id) });
  expect(s.log.head()).toBe(2);

  const target = "/sync/pull?applet=lara&device=" + phone.device + "&after=&limit=500";
  const pull = await s.call(phone, "GET", target);
  expect(pull.response.status).toBe(200);
  const reply = validatePullReply(JSON.parse(new TextDecoder().decode(pull.bytes)));
  expect(reply.entries).toEqual(list);
  expect(reply.more).toBe(false);
  const ph = pull.response.headers;
  expect(await verify({ secret: phone.secret, method: "REPLY", pathWithQuery: target, ts: ph.get(HEADER_TS)!, nonce: ph.get(HEADER_NONCE)!, body: pull.bytes, sig: ph.get(HEADER_SIG)! })).toBe(true);
  const own = await s.call(ipad, "GET", "/sync/pull?applet=lara&device=" + ipad.device + "&after=&limit=500");
  expect(JSON.parse(new TextDecoder().decode(own.bytes)).entries).toEqual([]);
});

test("refusals, case by case", async () => {
  const s = await setup();
  const ipad = await s.pair();
  const other = await s.pair();
  const body = pushBody(ipad.device, [entry(ipad.device, 1)]);
  const cases: Array<[string, () => Promise<{ response: Response; bytes: Uint8Array }>, number, string]> = [
    ["wrong signature", () => s.call(ipad, "POST", "/sync/push", body, { [HEADER_SIG]: "AAAA" }), 401, "signature"],
    ["signed by another device's secret", () => s.call({ device: ipad.device, secret: other.secret }, "POST", "/sync/push", body), 401, "signature"],
    ["unknown device", () => s.call({ device: "nobody", secret: ipad.secret }, "POST", "/sync/push", body), 401, "unknown or revoked"],
    ["old timestamp", () => s.call(ipad, "POST", "/sync/push", body, { [HEADER_TS]: String(Math.floor(1_700_000_000 - 121)) }), 401, "120 seconds"],
    ["bad nonce", () => s.call(ipad, "POST", "/sync/push", body, { [HEADER_NONCE]: "x" }), 401, "nonce"],
    ["body for another device", () => s.call(ipad, "POST", "/sync/push", pushBody(other.device, [entry(other.device, 1)])), 400, "signing device"],
    ["pull as another device", () => s.call(ipad, "GET", "/sync/pull?applet=lara&device=" + other.device), 400, "signing device"],
    ["a stroke linje refuses", () => s.call(ipad, "POST", "/sync/push", pushBody(ipad.device, [entry(ipad.device, 1, "stroke.add", { v: 1, page: "p1", stroke: { v: 1, id: "x" } })])), 400, "entry"],
    ["not json", () => s.call(ipad, "POST", "/sync/push", encode("{")), 400, "not JSON"],
    ["wrong method", () => s.call(ipad, "GET", "/sync/push"), 405, "POST"],
    ["unknown path", () => s.call(ipad, "GET", "/sync/other"), 404, "not found"],
  ];
  for (const [name, run, status, words] of cases) {
    const { response, bytes } = await run();
    const textBody = new TextDecoder().decode(bytes);
    expect({ name, status: response.status, says: textBody.includes(words) }).toEqual({ name, status, says: true });
  }
  expect(s.log.head()).toBe(0);
});

test("a replayed request is refused, a fresh one is not", async () => {
  const s = await setup();
  const ipad = await s.pair();
  const first = await s.call(ipad, "POST", "/sync/push", pushBody(ipad.device, [entry(ipad.device, 1)]));
  expect(first.response.status).toBe(200);
  const replay = await handleSync(s.deps, new Request(first.request.url, { method: "POST", headers: first.request.headers, body: pushBody(ipad.device, []) }));
  expect(replay.status).toBe(401);
  const same = first.request.headers;
  const body = pushBody(ipad.device, [entry(ipad.device, 1)]);
  const exact = await signedHeaders({ secret: ipad.secret, device: ipad.device, method: "POST", pathWithQuery: "/sync/push", nowSeconds: Number(same.get(HEADER_TS)), nonce: "fixed-nonce-1", body });
  const send = () => handleSync(s.deps, new Request(BASE + "/sync/push", { method: "POST", headers: exact, body: new Uint8Array(body) }));
  expect((await send()).status).toBe(200);
  const again = await send();
  expect(again.status).toBe(401);
  expect(await again.text()).toContain("replay");
});

test("a revoked device is refused", async () => {
  const s = await setup();
  const ipad = await s.pair();
  expect((await s.call(ipad, "GET", "/sync/pull?applet=lara&device=" + ipad.device)).response.status).toBe(200);
  await s.devices.revoke(ipad.device);
  const r = await s.call(ipad, "GET", "/sync/pull?applet=lara&device=" + ipad.device);
  expect(r.response.status).toBe(401);
  expect(r.response.headers.get(HEADER_SIG)).toBeNull();
});

test("blobs: missing, put with the hash checked, get", async () => {
  const s = await setup();
  const ipad = await s.pair();
  const bytes = encode("scan of page 3");
  const hash = await sha256Hex(bytes);
  const missing = await s.call(ipad, "POST", "/sync/blobs/missing", encode(JSON.stringify({ v: 1, hashes: [hash] })));
  expect(JSON.parse(new TextDecoder().decode(missing.bytes))).toEqual({ v: 1, missing: [hash] });
  expect((await s.call(ipad, "PUT", "/sync/blob/" + "f".repeat(64), bytes)).response.status).toBe(400);
  const put = await s.call(ipad, "PUT", "/sync/blob/" + hash, bytes);
  expect(JSON.parse(new TextDecoder().decode(put.bytes))).toEqual({ v: 1, hash, stored: true });
  const get = await s.call(ipad, "GET", "/sync/blob/" + hash);
  expect(get.bytes).toEqual(bytes);
  expect(get.response.headers.get("content-type")).toBe("application/octet-stream");
  expect((await s.call(ipad, "GET", "/sync/blob/" + "0".repeat(64))).response.status).toBe(404);
});

test("a gap is reported, not refused; a cap answers 507", async () => {
  const s = await setup({ maxBytes: 1500 });
  const ipad = await s.pair();
  const r = await s.call(ipad, "POST", "/sync/push", pushBody(ipad.device, [entry(ipad.device, 2, "page.create", { v: 1, page: "p1", title: "A" })]));
  expect(r.response.status).toBe(200);
  expect(s.gaps).toEqual([{ device: ipad.device, missing: [[1, 1]] }]);
  const big = await s.call(ipad, "POST", "/sync/push", pushBody(ipad.device, [entry(ipad.device, 3, "page.rename", { v: 1, page: "p1", title: "x".repeat(200) }), entry(ipad.device, 4, "future.kind", "y".repeat(2000))]));
  expect(big.response.status).toBe(507);
});

test("pathWithQuery keeps the request target as sent", () => {
  expect(pathWithQuery("http://h:1/sync/pull?a=1&b=%20")).toBe("/sync/pull?a=1&b=%20");
  expect(pathWithQuery("https://h/")).toBe("/");
});

test("an outsider cannot tell an unknown device from a known one: same status, body and headers, nothing signed", async () => {
  const deviceFiles = memoryDeviceFiles();
  let lookups = 0;
  const counted = { read: () => ((lookups += 1), deviceFiles.read()), write: (t: string) => deviceFiles.write(t) };
  const s = await setup({ deviceFiles: counted as never });
  const ipad = await s.pair();
  const body = pushBody(ipad.device, [entry(ipad.device, 1)]);
  const runs = {
    unknown: () => s.call({ device: "nobody00", secret: ipad.secret }, "POST", "/sync/push", body),
    "known, bad signature": () => s.call(ipad, "POST", "/sync/push", body, { [HEADER_SIG]: "AAAA" }),
    "known, old timestamp": () => s.call(ipad, "POST", "/sync/push", body, { [HEADER_TS]: "1699999000" }),
    "known, bad nonce": () => s.call(ipad, "POST", "/sync/push", body, { [HEADER_NONCE]: "x" }),
    "revoked": async () => {
      const other = await s.pair();
      await s.devices.revoke(other.device);
      return s.call(other, "POST", "/sync/push", body);
    },
  };
  for (const [name, run] of Object.entries(runs)) {
    const before = lookups;
    const { response, bytes } = await run();
    const seen = {
      name,
      status: response.status,
      body: new TextDecoder().decode(bytes),
      headers: [...response.headers.keys()].sort(),
      lookups: lookups - before - (name === "revoked" ? 2 : 0),
    };
    expect(seen).toEqual({ name, status: 401, body: UNAUTHORISED_BODY + "\n", headers: ["cache-control", "content-type"], lookups: 1 });
  }
  expect(s.log.head()).toBe(0);
});

test("a request captured before a restart is refused after it", async () => {
  const floorFiles = memoryDeviceFiles();
  const deviceFiles = memoryDeviceFiles();
  const s = await setup({ floorFiles, deviceFiles });
  const ipad = await s.pair();
  const body = pushBody(ipad.device, [entry(ipad.device, 1)]);
  const first = await s.call(ipad, "POST", "/sync/push", body);
  expect(first.response.status).toBe(200);
  // A new server: fresh nonce memory, the same files, the clock a little later.
  const restarted = await setup({ floorFiles, deviceFiles });
  restarted.tick(5_000);
  const replay = await handleSync(restarted.deps, new Request(first.request.url, { method: "POST", headers: first.request.headers, body: new Uint8Array(body) }));
  expect(replay.status).toBe(401);
  expect(await replay.text()).toContain("replay");
  const fresh = await restarted.call(ipad, "POST", "/sync/push", body);
  expect(fresh.response.status).toBe(200);
});

test("a flood from one device leaves another device served", async () => {
  const s = await setup();
  const flood = await s.pair();
  const ipad = await s.pair();
  const deps = { ...s.deps, nonces: createNonceMemory({ maxPerDevice: 2 }) };
  const send = async (who: { device: string; secret: string }, nonce: string) => {
    const headers = await signedHeaders({ secret: who.secret, device: who.device, method: "GET", pathWithQuery: "/sync/pull?applet=lara&device=" + who.device, nowSeconds: 1_700_000_000, nonce, body: new Uint8Array() });
    return (await handleSync(deps, new Request(BASE + "/sync/pull?applet=lara&device=" + who.device, { headers }))).status;
  };
  expect([await send(flood, "nonce-001"), await send(flood, "nonce-002"), await send(flood, "nonce-003")]).toEqual([200, 200, 503]);
  expect(await send(ipad, "nonce-001")).toBe(200);
});
