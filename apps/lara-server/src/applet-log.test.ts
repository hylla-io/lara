/**
 * Lära inside Zephium, against the real server code: the page writes to the host's log (a fake
 * appletHost that answers as Zephium does), and every entry it appends is one the server's
 * /sync/push takes (checkEntry); the same entries folded on the page and on the server give the
 * same board; the board survives the loss of its cache and resumes from its cursor; a change
 * arriving both by an /api/ call and by sync is kept once; a signed /api/ call is checked.
 */
import { expect, test } from "bun:test";
import { encodeStroke, strokeFromJson } from "linje";
import { type Entry, type Json, parsePairLink, signedHeaders, validateEntry } from "lara-delat";
import type { Op } from "lara-yta";
import { createFakeHost, type FakeHost } from "../../lara-applet/src/fake-host.ts";
import { createLocalApi, type LocalApi } from "../../lara-sida/src/applet-api.ts";
import { syncRound } from "../../lara-sida/src/applet-boot.ts";
import { LogBoard, MemoryBoardCache } from "../../lara-sida/src/log-board.ts";
import { LogInk } from "../../lara-sida/src/log-ink.ts";
import { createTransport } from "../../lara-sida/src/transport.ts";
import { createCanvasStore } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { createDeviceRegistry } from "./devices.ts";
import { createPageStore } from "./pages.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { createSectionStore } from "./sections.ts";
import { createStrokeStore } from "./store.ts";
import { checkEntry, hasSignature, verifyApiRequest } from "./sync.ts";
import { counterIds, memoryDeviceFiles, memoryLogFiles } from "./test-fakes.ts";

const strokeJson = (id: string, x = 1) => JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x, y: 2, t: 0, pressure: 0.5 }, { x: x + 5, y: 9, t: 8, pressure: 0.6 }] }));

function world(options: { now?: () => number } = {}) {
  let clock = 1_700_000_000_000;
  const now = options.now ?? (() => (clock += 1000));
  const host = createFakeHost({ server: () => new Response("{}", { status: 200 }), now });
  const cache = new MemoryBoardCache();
  const board = new LogBoard({ host, cache });
  const api = createLocalApi({ board, blobs: host.blobs });
  const ink = new LogInk({ page: "p1", board, api, level: () => "default", kv: host.kv });
  return { host, cache, board, api, ink };
}

/** The entries of the fake host's log as the server's /sync/push would get them. */
async function hostEntries(host: FakeHost): Promise<Entry[]> {
  const page = await host.log.since(0, 500);
  return page.entries.map((e) => ({ id: e.id, device: e.device, seq: e.seq, time: e.time, kind: e.kind, payload: e.payload as Json }));
}

const call = async (api: LocalApi, method: string, path: string, body?: unknown) => {
  const res = await api.answer(method, path, body === undefined ? undefined : JSON.stringify(body));
  if (res === null) throw new Error("not a local route: " + method + " " + path);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const addOp = (...strokes: ReturnType<typeof strokeJson>[]): Op => ({ kind: "add", strokes: strokes.map((s) => ({ stroke: strokeFromJson(s) })) });

/** Every kind of change the page makes inside Zephium, written through the page's own paths. */
async function writeEverything(w: ReturnType<typeof world>): Promise<void> {
  await w.ink.open();
  await w.ink.keepNow(addOp(strokeJson("s1"), strokeJson("s2", 40)));
  await w.ink.keepNow({ kind: "remove", strokes: [{ stroke: strokeFromJson(strokeJson("s2", 40)) }] });
  await w.ink.keepNow(addOp(strokeJson("s3", 80)));
  expect((await call(w.api, "POST", "/api/pages", { title: "Algebra" })).status).toBe(200);
  expect((await call(w.api, "POST", "/api/pages/p1/rename", { title: "Page one" })).status).toBe(200);
  expect((await call(w.api, "POST", "/api/pages/nowhere/rename", { title: "No page" })).status).toBe(404);
  const region = { id: "r1", rect: { x: 0, y: 0, w: 100, h: 50 }, strokeIds: ["s1"] };
  expect((await call(w.api, "PUT", "/api/canvas/region", { page: "p1", region })).status).toBe(200);
  expect((await call(w.api, "PUT", "/api/canvas/region", { page: "p1", region: { ...region, strokeIds: ["s1", "s3"] } })).status).toBe(200);
  expect((await call(w.api, "POST", "/api/canvas/region/r1/result", { page: "p1", result: { kind: "text", text: "x = 2" } })).status).toBe(200);
  expect((await call(w.api, "PUT", "/api/canvas/region", { page: "p1", region: { id: "r2", rect: { x: 200, y: 0, w: 10, h: 10 }, strokeIds: [] } })).status).toBe(200);
  expect((await call(w.api, "DELETE", "/api/canvas/region/r2?page=p1")).status).toBe(200);
  const portal = { id: "q1", from: { x: 1, y: 1 }, to: { page: "p1", x: 500, y: 500 }, by: "person" };
  expect((await call(w.api, "PUT", "/api/canvas/portal", { page: "p1", portal })).status).toBe(200);
  expect((await call(w.api, "PUT", "/api/canvas/portal", { page: "p1", portal: { ...portal, id: "q2" } })).status).toBe(200);
  expect((await call(w.api, "DELETE", "/api/canvas/portal/q2?page=p1")).status).toBe(200);
  expect((await call(w.api, "PUT", "/api/canvas/view", { page: "p1", view: { x: 10, y: 20, zoom: 1.5 } })).status).toBe(200);
  expect((await call(w.api, "PUT", "/api/settings", { patch: { chrome: { mode: "standard" } } })).status).toBe(200);
  expect((await call(w.api, "POST", "/api/sections", { page: "p1", section: { id: "t1", kind: "text", text: { blocks: [{ kind: "text", text: "notes" }] } } })).status).toBe(200);
  expect((await call(w.api, "POST", "/api/sections/t1", { page: "p1", patch: { show: { as: "hand" } } })).status).toBe(200);
  expect((await call(w.api, "POST", "/api/sections", { page: "p1", section: { id: "t2", kind: "text", text: { blocks: [] } } })).status).toBe(200);
  expect((await call(w.api, "DELETE", "/api/sections/t2?page=p1")).status).toBe(200);
  expect((await call(w.api, "PUT", "/api/hand", { hand: { format: "handstil.hand", v: 1, glyphs: {} }, progress: { format: "handstil.trainer", v: 1, done: [] } })).status).toBe(200);
}

test("every change the page writes inside Zephium is one log entry the server's /sync/push takes", async () => {
  const w = world();
  await writeEverything(w);
  const entries = await hostEntries(w.host);
  const kinds = new Set(entries.map((e) => e.kind));
  for (const k of ["stroke.add", "stroke.hide", "page.create", "canvas.region.set", "canvas.region.state", "canvas.region.remove", "canvas.portal.set", "canvas.portal.remove", "canvas.view.set", "settings.set", "section.add", "section.set", "section.remove", "hand.save"]) expect(kinds.has(k)).toBe(true);
  for (const e of entries) {
    // As the push body carries it: validated, then checked by the server's own reader.
    expect(() => checkEntry(validateEntry(e))).not.toThrow();
  }
  // The hand's bytes are blobs, named by the payload.
  const save = entries.find((e) => e.kind === "hand.save")!.payload as { hand: string; progress: string };
  expect(await w.host.blobs.get(save.hand)).not.toBeNull();
  expect(await w.host.blobs.get(save.progress)).not.toBeNull();
  const hand = await call(w.api, "GET", "/api/hand");
  expect(hand.body).toEqual({ hand: { format: "handstil.hand", v: 1, glyphs: {} }, progress: { format: "handstil.trainer", v: 1, done: [] } });
});

test("a payload the server would refuse never reaches the log", async () => {
  const w = world();
  const bad = await call(w.api, "PUT", "/api/canvas/region", { page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: -1, h: 5 }, strokeIds: [] } });
  expect(bad.status).toBe(400);
  expect(await hostEntries(w.host)).toEqual([]);
  await expect(w.board.append("stroke.add", { v: 1, page: "p1", stroke: { v: 1, id: "x" } })).rejects.toThrow();
  expect(await hostEntries(w.host)).toEqual([]);
});

/** The server's stores over a log holding these entries. */
async function serverOver(entries: readonly Entry[]) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  await log.append(entries);
  const opts = { log, now: () => 1, newId: counterIds() };
  return { log, strokes: createStrokeStore(opts), canvas: createCanvasStore(opts), sections: createSectionStore(opts), pages: createPageStore(opts) };
}

test("the same change list folded on the page and on the server gives the same board", async () => {
  const w = world();
  await writeEverything(w);
  const s = await serverOver(await hostEntries(w.host));
  expect((await call(w.api, "GET", "/api/canvas?page=p1")).body).toEqual(JSON.parse(JSON.stringify(await s.canvas.get("p1"))));
  expect((await call(w.api, "GET", "/api/strokes?page=p1")).body.strokes).toEqual(JSON.parse(JSON.stringify((await s.strokes.list("p1")).strokes)));
  expect((await call(w.api, "GET", "/api/settings")).body).toEqual(JSON.parse(JSON.stringify(await s.canvas.settings())));
  expect((await call(w.api, "GET", "/api/sections?page=p1")).body.sections).toEqual(JSON.parse(JSON.stringify(await s.sections.list("p1"))));
  expect((await call(w.api, "GET", "/api/pages")).body.pages).toEqual(JSON.parse(JSON.stringify(await s.pages.list())));
});

test("what the Mac writes, pulled into the host's log, folds on the page as the server shows it", async () => {
  const s = await serverOver([]);
  await s.strokes.add("p1", JSON.stringify(strokeJson("m1")));
  await s.strokes.add("p1", JSON.stringify(strokeJson("m2", 30)));
  await s.strokes.hide("p1", JSON.stringify({ ids: ["m2"] }));
  await s.canvas.setRegion("p1", { id: "r9", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: ["m1"] });
  await s.canvas.setState("p1", "r9", { state: "converted", result: { kind: "latex", latex: "x^2" }, by: "reader" });
  await s.sections.add("p1", { id: "a", kind: "text", text: { blocks: [] } });
  await s.pages.ensureFirst();
  const w = world();
  w.host.pull((await s.log.all()).map((l) => l.entry));
  await w.board.open();
  expect((await call(w.api, "GET", "/api/canvas?page=p1")).body).toEqual(JSON.parse(JSON.stringify(await s.canvas.get("p1"))));
  expect((await call(w.api, "GET", "/api/strokes?page=p1")).body.strokes).toEqual(JSON.parse(JSON.stringify((await s.strokes.list("p1")).strokes)));
  expect((await call(w.api, "GET", "/api/sections?page=p1")).body.sections).toEqual(JSON.parse(JSON.stringify(await s.sections.list("p1"))));
  expect((await call(w.api, "GET", "/api/pages")).body.pages).toEqual(JSON.parse(JSON.stringify(await s.pages.list())));
  // m1 is the ink of a converted section shown as its result: kept out of the page's load, counted, fetched on asking.
  const opened = await w.ink.open();
  expect(opened.visible.map((x) => x.meta.id)).toEqual([]);
  expect(w.ink.held).toEqual([{ region: "r9", count: 1, bytes: expect.any(Number) }]);
  expect((await w.ink.sectionInk("r9", ["m1", "m2"])).map((x) => x.meta.id)).toEqual(["m1"]);
});

test("losing the IndexedDB cache loses nothing: the board is read again from the host's log", async () => {
  const w = world();
  await writeEverything(w);
  await w.board.refresh();
  const before = (await call(w.api, "GET", "/api/canvas?page=p1")).body;
  // A new page load with the cache gone.
  const board = new LogBoard({ host: w.host, cache: new MemoryBoardCache() });
  const api = createLocalApi({ board, blobs: w.host.blobs });
  expect((await board.open()).fromCache).toBe(false);
  expect((await call(api, "GET", "/api/canvas?page=p1")).body).toEqual(before);
  const ink = new LogInk({ page: "p1", board, api, level: () => "default", kv: w.host.kv });
  // s1 and s3 are the ink of r1, converted to text: counted, not loaded, and there when asked for.
  expect((await ink.open()).visible.map((s) => s.meta.id)).toEqual([]);
  expect(ink.held).toEqual([{ region: "r1", count: 2, bytes: expect.any(Number) }]);
  expect((await ink.sectionInk("r1", ["s1", "s3"])).map((s) => s.meta.id)).toEqual(["s1", "s3"]);
  // A cache whose cursor is not the kept one is not trusted either.
  const stale = new MemoryBoardCache();
  stale.value = { cursor: 1, entries: [] };
  const again = new LogBoard({ host: w.host, cache: stale });
  expect((await again.open()).fromCache).toBe(false);
  expect(again.entries().length).toBe(board.entries().length);
});

test("an open resumes from the kept cursor and reads only what came after it", async () => {
  const w = world();
  await writeEverything(w);
  await w.board.refresh();
  const cursor = w.board.cursor;
  expect(await w.host.kv.get("lara.board.cursor")).toBe(cursor);
  const asked: number[] = [];
  const spy = { ...w.host, log: { append: w.host.log.append, since: (o?: number, l?: number) => (asked.push(o ?? 0), w.host.log.since(o, l)) } };
  const board = new LogBoard({ host: spy, cache: w.cache });
  expect((await board.open()).fromCache).toBe(true);
  expect(asked).toEqual([cursor]);
  // Another device's stroke arrives by a sync round; a refresh reads it, and only it.
  w.host.pull([{ id: "bbbbbbbb-0000-4000-8000-000000000001", device: "other", seq: 1, time: 5, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: strokeJson("o1", 300) } }]);
  expect(await board.refresh()).toBe(1);
  expect(asked.at(-1)).toBe(cursor);
  expect(await board.refresh()).toBe(0);
});

test("ink written inside Zephium shows again after a reload, and a pull brings another device's", async () => {
  const w = world();
  await w.ink.open();
  await w.ink.keepNow(addOp(strokeJson("a1")));
  w.host.pull([{ id: "cccccccc-0000-4000-8000-000000000001", device: "other", seq: 1, time: 5, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: strokeJson("o1", 300) } }]);
  const pulled = await w.ink.pull();
  expect(pulled?.add.map((s) => s.meta.id)).toEqual(["o1"]);
  w.host.pull([{ id: "cccccccc-0000-4000-8000-000000000002", device: "other", seq: 2, time: 6, kind: "stroke.hide", payload: { v: 1, page: "p1", ids: ["a1"] } }]);
  expect((await w.ink.pull())?.hide).toEqual(["a1"]);
  const fresh = world();
  const board = new LogBoard({ host: w.host, cache: new MemoryBoardCache() });
  const ink = new LogInk({ page: "p1", board, api: createLocalApi({ board, blobs: w.host.blobs }), level: () => "default", kv: fresh.host.kv });
  expect((await ink.open()).visible.map((s) => s.meta.id)).toEqual(["o1"]);
});

test("with the Mac unreachable, writing goes on and the Mac's actions say so at once", async () => {
  const w = world();
  w.host.setReachable(false);
  await w.ink.open();
  await w.ink.keepNow(addOp(strokeJson("off1")));
  expect((await call(w.api, "PUT", "/api/canvas/region", { page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 9, h: 9 }, strokeIds: ["off1"] } })).status).toBe(200);
  expect((await w.host.sync.status()).pendingEntries).toBe(2);
  // A conversion first needs a sync round; the Mac does not answer, so it fails as fetch does.
  expect(await syncRound(w.host, 1000)).toBe(false);
  const api = createLocalApi({ board: w.board, blobs: w.host.blobs, syncFirst: () => syncRound(w.host, 1000) });
  await expect(api.answer("POST", "/api/canvas/region/r1/convert", "{}")).rejects.toThrow(TypeError);
  // Through the transport: the board's paths answer, the Mac's path rejects and marks the Mac away.
  const t = createTransport({ host: () => w.host, local: () => api.answer, fetch: () => Promise.reject(new Error("no fetch inside Zephium")), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as number) });
  expect((await t.send("/api/canvas?page=p1")).status).toBe(200);
  await expect(t.send("/api/tutor")).rejects.toThrow(TypeError);
  expect(t.macReachable()).toBe(false);
  // Back on: the round sends what waited, and the conversion may go.
  w.host.setReachable(true);
  expect(await syncRound(w.host, 1000)).toBe(true);
  expect((await w.host.sync.status()).pendingEntries).toBe(0);
  expect(await api.answer("POST", "/api/canvas/region/r1/convert", "{}")).toBeNull();
});

test("a change that arrives both by an /api/ call and by sync, under one id, is kept once", async () => {
  for (const apiFirst of [true, false]) {
    const s = await serverOver([]);
    await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] });
    const id = "dddddddd-0000-4000-8000-000000000001";
    const viaSync: Entry = { id, device: "ipad", seq: 1, time: 9, kind: "canvas.region.state", payload: { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "mine" }, by: "person" } };
    const viaApi = () => s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "mine" }, by: "person" }, { entryId: id });
    if (apiFirst) {
      await viaApi();
      expect((await s.log.append([viaSync])).have).toEqual([id]);
    } else {
      await s.log.append([viaSync]);
      expect((await viaApi())?.result?.text).toBe("mine");
    }
    expect(s.log.rows().filter((r) => r.id === id).length).toBe(1);
    expect(s.log.rows().filter((r) => r.kind === "canvas.region.state").length).toBe(1);
  }
});

test("an /api/ call through the host is checked by its device's signature; an unsigned call is not touched", async () => {
  let clock = 1_700_000_000_000;
  const devices = createDeviceRegistry({ files: memoryDeviceFiles() });
  const { link } = await devices.pair({ label: "ipad", base: "https://mac.tail1.ts.net", randomBytes: (k) => new Uint8Array(k).map((_, i) => (i * 13 + k) & 255), now: () => clock });
  const me = parsePairLink(link);
  const deps = { devices, nonces: createNonceMemory(), floor: await openReplayFloor({ files: memoryDeviceFiles() }), now: () => clock };
  const body = new TextEncoder().encode(JSON.stringify({ page: "p1" }));
  const signed = async (nonce: string, bytes = body) =>
    new Request("https://mac.tail1.ts.net/api/canvas/view", {
      method: "PUT",
      headers: { ...(await signedHeaders({ secret: me.secret, device: me.device, method: "PUT", pathWithQuery: "/api/canvas/view", nowSeconds: clock / 1000, nonce, body })), "content-type": "application/json" },
      body: bytes,
    });
  const ok = await verifyApiRequest(deps, await signed("nonce-one-123"));
  expect(ok.ok).toBe(true);
  if (ok.ok) expect(await ok.request.text()).toBe(JSON.stringify({ page: "p1" }));
  expect((await verifyApiRequest(deps, await signed("nonce-one-123"))).ok).toBe(false);
  expect((await verifyApiRequest(deps, await signed("nonce-two-456", new TextEncoder().encode("{}")))).ok).toBe(false);
  const old = await signed("nonce-three-789");
  clock += 10 * 60 * 1000;
  expect((await verifyApiRequest(deps, old)).ok).toBe(false);
  expect(hasSignature(new Request("https://mac.tail1.ts.net/api/canvas", { method: "GET" }))).toBe(false);
});
