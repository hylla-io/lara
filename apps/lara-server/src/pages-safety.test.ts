/**
 * Deleting pages safely, against the real server code: two simulated devices (fake hosts, each with its own LogBoard and
 * local API) and the server's change log. A remove does not win over another device's write it had not seen; a removed
 * page takes no write from this server's /api/ nor from a device that holds it as removed; Restore brings it back;
 * hidden ink comes back from Erased ink. The fold ends the same on the server and on each device.
 */
import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { testTmpBase } from "./test-tmp.ts";
import { join } from "node:path";
import { encodeStroke, strokeFromJson } from "linje";
import { type Entry, foldPageListOf, type Json, type LoggedEntry } from "lara-delat";
import { createFakeHost, type FakeHost } from "../../lara-applet/src/fake-host.ts";
import { createLocalApi, type LocalApi } from "../../lara-sida/src/applet-api.ts";
import { LogBoard, MemoryBoardCache } from "../../lara-sida/src/log-board.ts";
import { type ChangeLog, openChangeLog } from "./changelog.ts";
import { startServer } from "./index.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { createStrokeStore } from "./store.ts";
import { checkEntry } from "./sync.ts";
import { counterIds, memoryLogFiles, pngBytes, toBase64 } from "./test-fakes.ts";

const strokeJson = (id: string, x = 1) => JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x, y: 2, t: 0, pressure: 0.5 }, { x: x + 5, y: 9, t: 8, pressure: 0.6 }] }));

// Near today: Erased ink offers the last 30 days by the device's own clock.
let clock = Date.now();
const now = (): number => (clock += 1000);

interface Device {
  readonly name: string;
  readonly host: FakeHost;
  readonly board: LogBoard;
  readonly api: LocalApi;
  /** Server positions already pulled. */
  pulled: number;
}

function device(name: string): Device {
  const host = createFakeHost({ server: () => new Response("{}", { status: 200 }), now, device: name });
  const board = new LogBoard({ host, cache: new MemoryBoardCache() });
  return { name, host, board, api: createLocalApi({ board, blobs: host.blobs }), pulled: 0 };
}

const call = async (api: LocalApi, method: string, path: string, body?: unknown) => {
  const res = await api.answer(method, path, body === undefined ? undefined : JSON.stringify(body));
  if (res === null) throw new Error("not a local route: " + method + " " + path);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

async function server() {
  const log = await openChangeLog({ dir: "/d", files: memoryLogFiles() });
  const guarded = guardRemovedPages(log);
  const ids = counterIds();
  return { log, pages: createPageStore({ log: guarded, now, newId: ids }), store: createStrokeStore({ log: guarded, now, newId: ids }) };
}

/** A sync round: the device's own entries not yet sent go to the server (as /sync/push checks them), and what others wrote comes back. */
async function sync(d: Device, log: ChangeLog): Promise<void> {
  const mine = (await d.host.log.since(0, 500)).entries.filter((e) => e.device === d.name);
  const own: Entry[] = mine.map((e) => ({ id: e.id, device: e.device, seq: e.seq, time: e.time, kind: e.kind, payload: e.payload as Json }));
  for (const e of own) checkEntry(e);
  await log.append(own);
  const others = (await log.all()).filter((x) => x.at > d.pulled && !own.some((o) => o.id === x.entry.id));
  d.host.pull(others.map((x) => x.entry as never));
  d.pulled = log.head();
  d.board.seen = "1." + log.head();
  await d.board.refresh();
}

const pagesOf = async (d: Device) => (await call(d.api, "GET", "/api/pages")).body as { pages: { id: string; strokes: number }[]; removed: { id: string }[] };

test("A removes a page while B writes on it unseen: after both sync, the server and both devices keep the page with B's ink", async () => {
  const s = await server();
  const a = device("aaaaaaaaaaaaaaaaaaaaaa");
  const b = device("bbbbbbbbbbbbbbbbbbbbbb");
  await a.board.open();
  await b.board.open();
  // A makes the page and writes; everyone syncs.
  const made = await call(a.api, "POST", "/api/pages", { title: "Shared" });
  const x = (made.body.page as { id: string }).id;
  await a.board.append("stroke.add", { v: 1, page: x, stroke: strokeJson("s1") });
  await sync(a, s.log);
  await sync(b, s.log);
  // Apart: A removes the page, B writes on it, neither having seen the other.
  expect((await call(a.api, "POST", "/api/pages/" + x + "/remove", {})).status).toBe(200);
  await b.board.append("stroke.add", { v: 1, page: x, stroke: strokeJson("s2", 40) });
  expect((await pagesOf(a)).pages.some((p) => p.id === x)).toBe(false);
  await sync(a, s.log);
  await sync(b, s.log);
  await sync(a, s.log);
  const onServer = await s.pages.listAll();
  expect(onServer.pages.find((p) => p.id === x)?.strokes).toBe(2);
  for (const d of [a, b]) expect((await pagesOf(d)).pages.find((p) => p.id === x)?.strokes).toBe(2);
  // The same fold over the server's arrival order and each device's local order.
  expect(foldPageListOf(await s.log.all()).pages.map((p) => p.id)).toEqual(onServer.pages.map((p) => p.id));
});

test("a remove the other device had seen still removes; that device then refuses ink on the page, and Restore brings it back for both", async () => {
  const s = await server();
  const a = device("cccccccccccccccccccccc");
  const b = device("dddddddddddddddddddddd");
  await a.board.open();
  await b.board.open();
  const x = ((await call(a.api, "POST", "/api/pages", {})).body.page as { id: string }).id;
  await a.board.append("stroke.add", { v: 1, page: x, stroke: strokeJson("s1") });
  await sync(a, s.log);
  await sync(b, s.log);
  await call(b.api, "POST", "/api/pages/" + x + "/remove", {});
  await sync(b, s.log);
  await sync(a, s.log);
  expect((await s.pages.listAll()).removed.map((p) => p.id)).toEqual([x]);
  // A holds the remove now: pen, region and text are refused on this device, in plain words.
  await expect(a.board.append("stroke.add", { v: 1, page: x, stroke: strokeJson("s9", 9) })).rejects.toThrow("This page was deleted");
  const region = await call(a.api, "PUT", "/api/canvas/region", { page: x, region: { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } });
  expect([region.status, region.body.error]).toEqual([409, "page-removed"]);
  const text = await call(a.api, "POST", "/api/sections", { page: x, section: { id: "t1", kind: "text", text: { blocks: [] } } });
  expect([text.status, text.body.error]).toEqual([409, "page-removed"]);
  expect((await pagesOf(a)).removed.map((p) => p.id)).toEqual([x]);
  // Restore on A: the page is live on A, the server and B.
  // Sent with no body, as the Mac's server takes it too.
  expect((await call(a.api, "POST", "/api/pages/" + x + "/restore")).status).toBe(200);
  expect((await call(a.api, "POST", "/api/pages/" + x + "/restore", {})).status).toBe(404);
  await sync(a, s.log);
  await sync(b, s.log);
  expect((await s.pages.listAll()).pages.some((p) => p.id === x)).toBe(true);
  expect((await pagesOf(b)).pages.find((p) => p.id === x)?.strokes).toBe(1);
  await a.board.append("stroke.add", { v: 1, page: x, stroke: strokeJson("s3", 30) });
});

test("hidden ink comes back from Erased ink, on the server and on a device", async () => {
  const s = await server();
  await s.store.add("p2", JSON.stringify(strokeJson("h1")));
  await s.store.add("p2", JSON.stringify(strokeJson("h2", 20)));
  await s.store.hide("p2", JSON.stringify({ ids: ["h1", "h2"] }));
  const erased = await s.pages.erased("p2");
  expect(erased.map((g) => g.ids.slice().sort())).toEqual([["h1", "h2"]]);
  expect(await s.pages.showStrokes("p2", ["h1"])).toBe(1);
  expect((await s.store.list("p2")).strokes.map((x) => x.id)).toEqual(["h1"]);
  expect((await s.pages.erased("p2")).map((g) => g.ids)).toEqual([["h2"]]);
  const d = device("eeeeeeeeeeeeeeeeeeeeee");
  await d.board.open();
  await d.board.append("stroke.add", { v: 1, page: "p3", stroke: strokeJson("k1") });
  await d.board.append("stroke.hide", { v: 1, page: "p3", ids: ["k1"] });
  const local = await call(d.api, "GET", "/api/pages/p3/erased");
  expect((local.body.erased as { ids: string[] }[]).map((g) => g.ids)).toEqual([["k1"]]);
  expect((await call(d.api, "POST", "/api/pages/p3/show", { ids: ["k1"] })).status).toBe(200);
  expect((await call(d.api, "GET", "/api/strokes?page=p3")).body.strokes).toHaveLength(1);
});

// ---- the server's own /api/ ---------------------------------------------------------------------------------

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

test("the server refuses stroke, region, text, rename and the agent on a removed page with a plain reason; Restore lets them in", async () => {
  const dataDir = await mkdtemp(join(testTmpBase(), "lara-pages-safety-"));
  dirs.push(dataDir);
  const running = await startServer({ port: 0, tailscale: false, allowHosts: [], dev: false, dataDir, log: () => undefined, env: () => undefined });
  try {
    const base = "http://127.0.0.1:" + running.port;
    const post = (path: string, body: unknown, method = "POST") => fetch(base + path, { method, headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) });
    const made = (await (await post("/api/pages", { title: "Gone soon" })).json()) as { page: { id: string } };
    const x = made.page.id;
    expect((await post("/api/ops", { page: x, ops: [{ op: "add", stroke: strokeJson("a1") }] })).status).toBe(200);
    // A section made before the delete: converting it, or typing its result, is refused after.
    expect((await post("/api/canvas/region", { page: x, region: { id: "r0", rect: { x: 0, y: 0, w: 40, h: 16 }, strokeIds: ["a1"] } }, "PUT")).status).toBe(200);
    expect((await post("/api/pages/" + x + "/remove", {})).status).toBe(200);
    const listed = (await (await fetch(base + "/api/pages")).json()) as { pages: { id: string }[]; removed: { id: string; strokes: number; removed: number }[] };
    expect(listed.pages.some((p) => p.id === x)).toBe(false);
    expect(listed.removed.find((p) => p.id === x)?.strokes).toBe(1);
    const refusals: [string, Response][] = [
      ["stroke", await post("/api/ops", { page: x, ops: [{ op: "add", stroke: strokeJson("a2", 30) }] })],
      ["region", await post("/api/canvas/region", { page: x, region: { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } }, "PUT")],
      ["text", await post("/api/sections", { page: x, section: { id: "t1", kind: "text", text: { blocks: [] } } })],
      ["agent", await post("/api/agent/turn", { page: x, request: "tidy", quick: "tidy" })],
      ["convert", await post("/api/canvas/region/r0/convert", { page: x, want: "image", png: toBase64(pngBytes(40, 16)), width: 40, height: 16 })],
      ["typed result", await post("/api/canvas/region/r0/result", { page: x, result: { kind: "text", text: "x" } })],
      ["rename", await post("/api/pages/" + x + "/rename", { title: "New name" })],
      ["bring back ink", await post("/api/pages/" + x + "/show", { ids: ["a1"] })],
    ];
    for (const [what, res] of refusals) {
      const body = (await res.json()) as { error?: string; message?: string };
      expect({ what, status: res.status, error: body.error }).toEqual({ what, status: 409, error: "page-removed" });
      expect(body.message).toContain("This page was deleted");
    }
    expect((await (await fetch(base + "/api/strokes?page=" + x)).json()).strokes).toHaveLength(1);
    // Restore sent with no body at all: taken, not refused as "the body is not JSON".
    expect((await fetch(base + "/api/pages/" + x + "/restore", { method: "POST", headers: { "Content-Type": "application/json", Origin: base } })).status).toBe(200);
    expect((await post("/api/ops", { page: x, ops: [{ op: "add", stroke: strokeJson("a3", 60) }] })).status).toBe(200);
    expect((await (await fetch(base + "/api/strokes?page=" + x)).json()).strokes).toHaveLength(2);
  } finally {
    running.stop();
  }
});

test("hide and show from two devices end the same on the server whichever arrives first", async () => {
  for (const flip of [false, true]) {
    const s = await server();
    await s.store.add("p9", JSON.stringify(strokeJson("z1")));
    const hide: Entry = { id: "aaaaaaaa-0000-4000-8000-000000000001", device: "aaaaaaaaaaaaaaaaaaaaaa", seq: 1, time: 10, kind: "stroke.hide", payload: { v: 1, page: "p9", ids: ["z1"] } };
    const show: Entry = { id: "aaaaaaaa-0000-4000-8000-000000000002", device: "bbbbbbbbbbbbbbbbbbbbbb", seq: 1, time: 20, kind: "stroke.show", payload: { v: 1, page: "p9", ids: ["z1"] } };
    await s.log.append(flip ? [show, hide] : [hide, show]);
    expect((await s.store.list("p9")).strokes.map((x) => x.id)).toEqual(["z1"]);
    expect((await s.store.changes("p9", null)).strokes.map((x) => x.id)).toEqual(["z1"]);
    const all: LoggedEntry[] = await s.log.all();
    expect(foldPageListOf(all).pages.find((p) => p.id === "p9")?.strokes).toBe(1);
  }
});
