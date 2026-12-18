import { expect, test } from "bun:test";
import { encodeStroke, type Sample } from "linje";
import { handleApi, MAX_OPS_BODY } from "./api.ts";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { createHandApi } from "./hand-api.ts";
import { createHandStore } from "./hand.ts";
import { mathDoor } from "./math.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { createReadingStore } from "./readings.ts";
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
import { createStrokeStore, foldEntries } from "./store.ts";
import { createStudy } from "./study.ts";
import { createStudyApi } from "./study-api.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";
import { simpleScheduler } from "karta";

const HOST = "127.0.0.1:8000";
/** A stroke as the page sends it in an op: linje's JSON form as an object. */
const strokeOf = (id: string, samples = 2, x = 1): Record<string, unknown> => {
  const list: Sample[] = Array.from({ length: samples }, (_, i) => ({ x: x + i, y: 2 + i, t: i * 8, pressure: 0.5 }));
  return JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: list })) as Record<string, unknown>;
};

async function setup() {
  const files = memoryLogFiles();
  // Counts every read of an entry from the file, so a test can say how much a request read.
  let reads = 0;
  const readRange = files.readRange.bind(files);
  files.readRange = async (path, start, end) => {
    reads += 1;
    return readRange(path, start, end);
  };
  const log = await openChangeLog({ dir: "/data", files });
  const newId = counterIds();
  const now = () => 5000;
  const pages = createPageStore({ log, now, newId });
  await pages.ensureFirst();
  const store = createStrokeStore({ log, now, newId });
  const readings = createReadingStore({ log, now, newId });
  const math = mathDoor({ url: "http://127.0.0.1:8791", env: () => undefined, fetch: () => Promise.reject(new Error("no network")), timeout: () => new AbortController().signal, now });
  const notebook = createNotebook({ pages, readings, reader: { ready: false, why: "none" }, math, style: memoryTextFile(), maxUsdPerDay: 1, spentToday: async () => 0, log: () => undefined });
  const study = createStudyApi(createStudy({ graphFile: memoryTextFile(), masteryFile: memoryTextFile(), scheduler: simpleScheduler(), now }));
  const sections = createSectionsApi({ sections: createSectionStore({ log, now, newId }), log, pages });
  const hand = createHandApi({ store: createHandStore({ handFile: memoryTextFile(), progressFile: memoryTextFile(), blobs: await openBlobStore({ files: memoryBlobFiles() }), log, now, newId }), reader: { ready: false, why: "none" }, log: () => undefined });
  const deps = { store, notebook, study, hand, sections, exporter: null, log: () => undefined };
  const call = async (method: string, path: string, body?: unknown) => {
    const request = new Request("http://" + HOST + path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
    const r = await handleApi(deps, request, { path: new URL(request.url).pathname, host: HOST, secure: false });
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  return { call, store, log, files, reads: () => reads };
}

test("200 strokes of 60 samples are one append and no read: the batch is checked, written once and answered", async () => {
  const s = await setup();
  const ops = Array.from({ length: 200 }, (_, i) => ({ op: "add", stroke: strokeOf("s" + i, 60) }));
  const appends = s.files.appends;
  const reads = s.reads();
  const r = await s.call("POST", "/api/ops", { page: "p1", ops });
  expect(r.status).toBe(200);
  const results = r.json.results as { id: string; ok: boolean }[];
  expect(results).toEqual(ops.map((_, i) => ({ id: "s" + i, ok: true })));
  expect(s.files.appends - appends).toBe(1);
  expect(s.reads() - reads).toBe(0);
  expect((await s.store.list("p1")).strokes.length).toBe(200);
});

test("ops are idempotent by stroke id: the same add is already there, a different one is a conflict and the stored one stays", async () => {
  const s = await setup();
  const a = strokeOf("a");
  expect((await s.call("POST", "/api/ops", { page: "p1", ops: [{ op: "add", stroke: a }] })).json.results).toEqual([{ id: "a", ok: true }]);
  const appends = s.files.appends;
  const again = await s.call("POST", "/api/ops", { page: "p1", ops: [{ op: "add", stroke: a }, { op: "add", stroke: strokeOf("a", 3, 9) }] });
  expect(again.json.results).toEqual([
    { id: "a", ok: true, already: true },
    { id: "a", ok: false, error: "conflict", message: "a different stroke a is already stored; the stored one stays" },
  ]);
  expect(s.files.appends).toBe(appends);
  const twins = await s.call("POST", "/api/ops", { page: "p1", ops: [{ op: "add", stroke: strokeOf("b") }, { op: "add", stroke: strokeOf("b") }, { op: "add", stroke: strokeOf("b", 4) }] });
  expect((twins.json.results as { ok: boolean; already?: boolean; error?: string }[]).map((x) => [x.ok, x.already ?? x.error ?? null])).toEqual([
    [true, null],
    [true, true],
    [false, "conflict"],
  ]);
  const listed = (await s.store.list("p1")).strokes;
  expect(listed.map((x) => x.id)).toEqual(["a", "b"]);
  expect(JSON.stringify(listed[0])).toBe(JSON.stringify(a));
});

test("one bad op never fails the batch, and every op is answered in order", async () => {
  const s = await setup();
  const ops = [7, { op: "add", stroke: { v: 1, id: "x" } }, { op: "add", stroke: strokeOf("ok") }, { op: "erase", id: "q" }, { op: "hide", id: "" }, { op: "hide", id: "ok" }, { op: "add", stroke: { ...strokeOf("v3"), v: 3 } }];
  const r = await s.call("POST", "/api/ops", { page: "p1", ops });
  const results = r.json.results as { id: string; ok: boolean; error?: string }[];
  expect(results.map((x) => [x.id, x.ok, x.error ?? null])).toEqual([
    ["", false, "bad-request"],
    ["x", false, "bad-request"],
    ["ok", true, null],
    ["q", false, "bad-request"],
    ["", false, "bad-request"],
    ["ok", true, null],
    ["v3", false, "bad-request"],
  ]);
  expect((await s.store.list("p1")).strokes).toEqual([]);
});

test("hides and shows in a row are one entry; the whole batch is one append", async () => {
  const s = await setup();
  await s.call("POST", "/api/ops", { page: "p1", ops: ["a", "b", "c"].map((id) => ({ op: "add", stroke: strokeOf(id) })) });
  const before = s.log.rows().length;
  const appends = s.files.appends;
  const r = await s.call("POST", "/api/ops", { page: "p1", ops: [{ op: "hide", id: "a" }, { op: "hide", id: "b" }, { op: "show", id: "a" }, { op: "add", stroke: strokeOf("d") }, { op: "hide", id: "c" }] });
  expect((r.json.results as { ok: boolean }[]).every((x) => x.ok)).toBe(true);
  expect(s.files.appends - appends).toBe(1);
  expect(s.log.rows().slice(before).map((row) => row.kind)).toEqual(["stroke.hide", "stroke.show", "stroke.add", "stroke.hide"]);
  expect((await s.store.list("p1")).strokes.map((x) => x.id)).toEqual(["a", "d"]);
});

test("never-store refuses the adds alone; a hide that came first (by sync) does not count as the stroke being there", async () => {
  const s = await setup();
  expect(await s.store.applyOps("p1", [{ op: "add", stroke: strokeOf("a") }, { op: "hide", id: "z" }], { inkStored: false })).toEqual([
    { id: "a", ok: false, error: "ink-not-stored", message: "the settings say ink is never stored on the server" },
    { id: "z", ok: true },
  ]);
  expect(await s.store.applyOps("p1", [{ op: "add", stroke: strokeOf("z") }], { inkStored: true })).toEqual([{ id: "z", ok: true }]);
  expect(s.log.rows().at(-1)!.kind).toBe("stroke.add");
});

test("a stroke larger than one change may be is refused on its own", async () => {
  const s = await setup();
  const [big] = await s.store.applyOps("p1", [{ op: "add", stroke: strokeOf("big", 40000) }], { inkStored: true });
  expect(big).toMatchObject({ id: "big", ok: false, error: "too-large" });
});

test("POST /api/ops refuses a batch it cannot take as a whole: not JSON, no page, no list, too many ops, too large, another method", async () => {
  const s = await setup();
  const tooMany = { page: "p1", ops: Array.from({ length: 201 }, (_, i) => ({ op: "hide", id: "s" + i })) };
  const cases: Array<[string, unknown, number, string]> = [
    ["POST", "{not json", 400, "bad-request"],
    ["POST", { ops: [] }, 400, "bad-request"],
    ["POST", { page: "Bad", ops: [] }, 400, "bad-request"],
    ["POST", { page: "p1", ops: {} }, 400, "bad-request"],
    ["POST", tooMany, 413, "too-large"],
    ["POST", "x".repeat(MAX_OPS_BODY + 1), 413, "too-large"],
    ["GET", undefined, 405, "method"],
  ];
  for (const [method, body, status, error] of cases) {
    const r = await s.call(method, "/api/ops", body);
    expect({ status: r.status, error: r.json.error }).toEqual({ status, error });
  }
});

test("GET /api/strokes with since answers only what is new, and without it everything as before, with the cursor", async () => {
  const s = await setup();
  await s.store.applyOps("p1", ["a", "b", "c"].map((id) => ({ op: "add", stroke: strokeOf(id) })), { inkStored: true });
  await s.store.applyOps("p1", [{ op: "hide", id: "b" }], { inkStored: true });
  const all = await s.call("GET", "/api/strokes?page=p1");
  const fold = foldEntries(await s.log.entriesOfPage("p1"), "p1");
  expect(all.json).toEqual({ page: "p1", strokes: fold.strokes as unknown as Record<string, unknown>[], hidden: ["b"], cursor: "1." + s.log.head() });
  const cursor = all.json.cursor as string;
  const nothing = await s.call("GET", "/api/strokes?page=p1&since=" + cursor);
  expect(nothing.json).toEqual({ page: "p1", strokes: [], hidden: [], cursor });
  await s.store.applyOps("p1", [{ op: "add", stroke: strokeOf("d") }, { op: "hide", id: "a" }, { op: "show", id: "b" }, { op: "add", stroke: strokeOf("e") }, { op: "hide", id: "e" }], { inkStored: true });
  await s.store.applyOps("p2", [{ op: "add", stroke: strokeOf("other") }], { inkStored: true });
  const reads = s.reads();
  const next = await s.call("GET", "/api/strokes?page=p1&since=" + cursor);
  expect({ strokes: (next.json.strokes as { id: string }[]).map((x) => x.id), hidden: next.json.hidden, cursor: next.json.cursor }).toEqual({ strokes: ["b", "d"], hidden: ["a", "e"], cursor: "1." + s.log.head() });
  // Only the two strokes it sends are read from the file.
  expect(s.reads() - reads).toBe(2);
  for (const bad of ["x", "1.999999", "2.1"]) expect((await s.call("GET", "/api/strokes?page=p1&since=" + bad)).json.error).toBe("bad-request");
});
