import { expect, test } from "bun:test";
import type { Model as BlickaModel } from "blicka";
import { encodeStroke } from "linje";
import { fakeModel, type FakeStep } from "uttag";
import { handleApi, type ApiDeps } from "./api.ts";
import { openBlobStore } from "./blobs.ts";
import { createCanvasStore } from "./canvas.ts";
import { MAX_CONVERT_BODY, createCanvasApi } from "./canvas-api.ts";
import { openChangeLog } from "./changelog.ts";
import { createConverter } from "./convert.ts";
import { createExporter } from "./export.ts";
import { mathDoor } from "./math.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { createReadingStore } from "./readings.ts";
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
import { createStrokeStore } from "./store.ts";
import { createStudy } from "./study.ts";
import { createStudyApi } from "./study-api.ts";
import { createHandApi } from "./hand-api.ts";
import { createHandStore } from "./hand.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile, pngBytes, toBase64 } from "./test-fakes.ts";
import { simpleScheduler } from "karta";

const HOST = "127.0.0.1:8000";
const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const reply = (fields: Record<string, unknown>): FakeStep => ({ text: JSON.stringify({ ...empty, ...fields }), json: { ...empty, ...fields } });
const stroke = (id: string): string =>
  encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] });

async function setup(options: { script?: FakeStep[]; reader?: boolean } = {}) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const newId = counterIds();
  let clock = 5000;
  const now = () => clock++;
  const pages = createPageStore({ log, now, newId });
  await pages.ensureFirst();
  const store = createStrokeStore({ log, now, newId });
  const readings = createReadingStore({ log, now, newId });
  const lines: string[] = [];
  const math = mathDoor({ url: "http://127.0.0.1:8791", env: () => undefined, fetch: () => Promise.reject(new Error("no network")), timeout: () => new AbortController().signal, now });
  const model = fakeModel(options.script ?? []) as unknown as BlickaModel;
  const ready = options.reader !== false;
  const reader = ready ? { ready: true as const, model, modelName: "m", providers: [] } : { ready: false as const, why: "no reader in this test" };
  const notebook = createNotebook({ pages, readings, reader, math, style: memoryTextFile(), maxUsdPerDay: 1, spentToday: async () => 0, log: (l) => lines.push(l) });
  const study = createStudyApi(createStudy({ graphFile: memoryTextFile(), masteryFile: memoryTextFile(), scheduler: simpleScheduler(), now }));
  const sectionStore = createSectionStore({ log, now, newId });
  const sections = createSectionsApi({ sections: sectionStore, log, pages });
  const blobs = await openBlobStore({ files: memoryBlobFiles() });
  const canvasStore = createCanvasStore({ log, now, newId });
  const jobs: Promise<void>[] = [];
  // Jobs wait until the test settles them, so what a request sees while one runs is fixed.
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const inner = createConverter({ canvas: canvasStore, model: ready ? model : null, math, log: (l) => lines.push(l) });
  const converter = { ...inner, run: (job: Parameters<typeof inner.run>[0]) => { const p = gate.then(() => inner.run(job)); jobs.push(p); return p; } };
  let changed = 0;
  const canvas = createCanvasApi({ canvas: canvasStore, converter, blobs, readerReady: () => ready, onTextChanged: () => (changed += 1), log: (l) => lines.push(l) });
  const exporter = createExporter({ pages, strokes: store, readings, sections: sectionStore, canvas: canvasStore, log: (l) => lines.push(l) });
  const hand = createHandApi({ store: createHandStore({ handFile: memoryTextFile(), progressFile: memoryTextFile(), blobs, log, now, newId }), reader: { ready: false, why: "x" }, log: (l) => lines.push(l) });
  const deps: ApiDeps = { store, notebook, study, hand, sections, exporter, canvas, textChanged: () => (changed += 1), log: (l) => lines.push(l) };
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { "content-type": "application/json" }) => {
    const request = new Request("http://" + HOST + path, { method, headers, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });
    const r = await handleApi(deps, request, { path: new URL(request.url).pathname, host: HOST, secure: false });
    const type = r.headers.get("content-type") ?? "";
    const bytes = new Uint8Array(await r.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    return { status: r.status, type, headers: r.headers, bytes, text, json: type.startsWith("application/json") ? (JSON.parse(text) as Record<string, unknown>) : null };
  };
  const settle = async () => {
    open();
    while (jobs.length > 0) await jobs.shift();
  };
  return { call, settle, lines, log, store, changed: () => changed };
}

const region = (id: string, strokeIds: string[] = []) => ({ id, rect: { x: 10, y: 20, w: 200, h: 80 }, strokeIds });
const png = pngBytes(40, 16);
const convertBody = (want: string, page = "p1") => ({ page, want, png: toBase64(png), width: 40, height: 16 });

test("GET /api/canvas: an empty canvas, then regions, portals and the view as they are set", async () => {
  const s = await setup();
  expect((await s.call("GET", "/api/canvas?page=p1")).json).toEqual({ page: "p1", regions: [], portals: [] });
  const put = await s.call("PUT", "/api/canvas/region", { page: "p1", region: { ...region("r1", ["s1"]), title: "Newton" } });
  expect(put.status).toBe(200);
  expect(put.json!.region).toMatchObject({ id: "r1", page: "p1", state: "ink", title: "Newton", strokeIds: ["s1"] });
  const portal = await s.call("PUT", "/api/canvas/portal", { page: "p1", portal: { id: "q1", from: { x: 1, y: 2, region: "r1" }, to: { page: "p2", x: 0, y: 0 }, by: "agent" } });
  expect(portal.json!.portal).toMatchObject({ id: "q1", page: "p1", by: "agent" });
  expect((await s.call("PUT", "/api/canvas/view", { page: "p1", view: { x: 5, y: 6, zoom: 1.5 } })).json).toEqual({ ok: true });
  const got = (await s.call("GET", "/api/canvas?page=p1")).json!;
  expect([(got.regions as unknown[]).length, (got.portals as unknown[]).length, got.view]).toEqual([1, 1, { x: 5, y: 6, zoom: 1.5 }]);
  expect((await s.call("DELETE", "/api/canvas/portal/q1?page=p1")).json).toEqual({ ok: true });
  expect((await s.call("DELETE", "/api/canvas/region/r1?page=p1")).json).toEqual({ ok: true });
  expect((await s.call("DELETE", "/api/canvas/region/r1?page=p1")).status).toBe(404);
  const again = await s.call("PUT", "/api/canvas/region", { page: "p1", region: region("r1") });
  expect([again.status, again.json!.error]).toEqual([409, "removed"]);
});

test("canvas refusals are JSON { error, message }, writes need the page's Origin and JSON", async () => {
  const s = await setup();
  const cases: Array<[string, string, unknown, Record<string, string> | undefined, number, string]> = [
    ["GET", "/api/canvas?page=Bad", undefined, undefined, 400, "bad-request"],
    ["POST", "/api/canvas", {}, undefined, 405, "method"],
    ["GET", "/api/canvas/region", undefined, undefined, 405, "method"],
    ["PUT", "/api/canvas/region", { page: "p1", region: { ...region("r1"), state: "converted" } }, undefined, 400, "bad-request"],
    ["PUT", "/api/canvas/region", { page: "p1", region: { ...region("r1"), rect: { x: 0, y: 0, w: -1, h: 1 } } }, undefined, 400, "bad-request"],
    ["PUT", "/api/canvas/region", "{not json", undefined, 400, "bad-request"],
    ["PUT", "/api/canvas/region", { page: "p1", region: region("r1") }, { "content-type": "application/json", origin: "https://evil.example" }, 403, "origin"],
    ["PUT", "/api/canvas/region", { page: "p1", region: region("r1") }, { "content-type": "text/plain" }, 415, "content-type"],
    ["PUT", "/api/canvas/portal", { page: "p1", portal: { id: "q", from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, by: "person" } }, undefined, 400, "bad-request"],
    ["PUT", "/api/canvas/view", { page: "p1", view: { x: 0, y: 0, zoom: -2 } }, undefined, 400, "bad-request"],
    ["DELETE", "/api/canvas/region/r1?page=p1", undefined, { origin: "https://evil.example" }, 403, "origin"],
    ["DELETE", "/api/canvas/portal/none?page=p1", undefined, undefined, 404, "not-found"],
    ["POST", "/api/canvas/region/none/convert", convertBody("text"), undefined, 404, "not-found"],
    ["POST", "/api/canvas/region/none/result", { page: "p1", result: { kind: "text", text: "x" } }, undefined, 404, "not-found"],
    ["GET", "/api/canvas/elsewhere", undefined, undefined, 404, "not-found"],
    ["PUT", "/api/settings", { patch: { ink: { keep: "forever" } } }, undefined, 400, "bad-request"],
    ["PUT", "/api/settings", { ink: { keep: "keep" } }, undefined, 400, "bad-request"],
    ["POST", "/api/settings", {}, undefined, 405, "method"],
  ];
  for (const [method, path, body, headers, status, error] of cases) {
    const r = await s.call(method, path, body, headers);
    expect({ method, path, status: r.status, error: r.json?.error, message: typeof r.json?.message }).toEqual({ method, path, status, error, message: "string" });
  }
});

test("convert: 202 converting with the picture kept, then converted with the reader's result; search finds it", async () => {
  const s = await setup({ script: [reply({ kind: "text", text: "Momentum is conserved" })] });
  await s.call("PUT", "/api/canvas/region", { page: "p1", region: region("r1") });
  const r = await s.call("POST", "/api/canvas/region/r1/convert", convertBody("text"));
  expect(r.status).toBe(202);
  const started = r.json!.region as { state: string; image: { blob: string; width: number; height: number } };
  expect(started).toMatchObject({ state: "converting", image: { width: 40, height: 16 } });
  await s.settle();
  const done = ((await s.call("GET", "/api/canvas?page=p1")).json!.regions as Array<Record<string, unknown>>)[0]!;
  expect(done).toMatchObject({ state: "converted", result: { kind: "text", text: "Momentum is conserved" } });
  const blob = await s.call("GET", "/api/blob/" + started.image.blob);
  expect([blob.status, blob.type, blob.headers.get("x-content-type-options"), [...blob.bytes]]).toEqual([200, "image/png", "nosniff", [...png]]);
  const search = (await s.call("GET", "/api/search?q=momentum&mode=words")).json!;
  expect(search).toEqual({ hits: [{ page: "p1", section: null, region: "r1", snippet: "Momentum is conserved", score: 2, by: "words" }], concepts: [], meaning: "off", fallback: null });
});

test("convert refusals: no reader, a bad PNG, a size that is not the PNG's, a busy region, an unknown want", async () => {
  const s = await setup({ reader: false });
  await s.call("PUT", "/api/canvas/region", { page: "p1", region: region("r1") });
  const noReader = await s.call("POST", "/api/canvas/region/r1/convert", convertBody("latex"));
  expect([noReader.status, noReader.json!.error]).toEqual([503, "no-reader"]);
  const notPng = await s.call("POST", "/api/canvas/region/r1/convert", { ...convertBody("image"), png: toBase64(new TextEncoder().encode("<svg onload=alert(1)>")) });
  expect([notPng.status, notPng.json!.error]).toEqual([400, "bad-request"]);
  const wrongSize = await s.call("POST", "/api/canvas/region/r1/convert", { ...convertBody("image"), width: 41 });
  expect([wrongSize.status, wrongSize.json!.error]).toEqual([400, "bad-request"]);
  const want = await s.call("POST", "/api/canvas/region/r1/convert", convertBody("poem"));
  expect([want.status, want.json!.error]).toEqual([400, "bad-request"]);
  const big = await s.call("POST", "/api/canvas/region/r1/convert", "x".repeat(MAX_CONVERT_BODY + 1));
  expect([big.status, big.json!.error]).toEqual([413, "too-large"]);
  // "image" needs no reader: the picture is the result.
  const first = await s.call("POST", "/api/canvas/region/r1/convert", convertBody("image"));
  const busy = await s.call("POST", "/api/canvas/region/r1/convert", convertBody("image"));
  expect([first.status, busy.status, busy.json!.error]).toEqual([202, 409, "busy"]);
  await s.settle();
  expect(((await s.call("GET", "/api/canvas?page=p1")).json!.regions as Array<Record<string, unknown>>)[0]).toMatchObject({ state: "converted", result: { kind: "image" } });
});

test("a failed conversion says so in plain words; the person can set the result by hand", async () => {
  const s = await setup({ script: [{ text: "not json" }, { text: "still not json" }] });
  await s.call("PUT", "/api/canvas/region", { page: "p1", region: region("r1") });
  await s.call("POST", "/api/canvas/region/r1/convert", convertBody("auto"));
  await s.settle();
  const failed = ((await s.call("GET", "/api/canvas?page=p1")).json!.regions as Array<Record<string, unknown>>)[0]!;
  expect(failed).toMatchObject({ state: "failed", error: "The reader answered, but its answer could not be understood. Your ink is safe. Try again." });
  const before = s.changed();
  const fixed = await s.call("POST", "/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "E = mc^2" } });
  expect(fixed.json!.region).toMatchObject({ state: "converted", result: { kind: "latex", latex: "E = mc^2" } });
  expect((fixed.json!.region as Record<string, unknown>).error).toBeUndefined();
  expect(s.changed()).toBe(before + 1);
  const bad = await s.call("POST", "/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex" } });
  expect(bad.status).toBe(400);
});

test("blobs: only keys the canvas stored, and only as a PNG", async () => {
  const s = await setup();
  const other = "e".repeat(64);
  for (const path of ["/api/blob/" + other, "/api/blob/../log", "/api/blob/%E0%A4%A", "/api/blob/"]) expect({ path, status: (await s.call("GET", path)).status }).toEqual({ path, status: 404 });
});

test("settings: GET the defaults, PUT a patch; the retired drop-after-convert and never-store keep the ink (the longer keeping)", async () => {
  const s = await setup({ script: [reply({ kind: "text", text: "a" })] });
  expect((await s.call("GET", "/api/settings")).json).toEqual({ ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } });
  expect((await s.call("POST", "/api/strokes?page=p1", stroke("s1"))).status).toBe(200);
  expect((await s.call("PUT", "/api/settings", { patch: { ink: { keep: "drop-after-convert" } } })).json).toEqual({ ink: { keep: "drop-after-convert", level: "default" }, chrome: { mode: "zen", corner: "tr" } });
  await s.call("PUT", "/api/canvas/region", { page: "p1", region: region("r1", ["s1"]) });
  await s.call("POST", "/api/canvas/region/r1/convert", convertBody("text"));
  await s.settle();
  expect(((await s.call("GET", "/api/strokes?page=p1")).json!.strokes as { id: string }[]).map((x) => x.id)).toEqual(["s1"]);
  await s.call("PUT", "/api/settings", { patch: { ink: { keep: "never-store" } } });
  const kept = await s.call("POST", "/api/strokes?page=p1", stroke("s2"));
  expect(kept.status).toBe(200);
});

test("the export carries the page's regions, portals, view and the settings", async () => {
  const s = await setup();
  await s.call("PUT", "/api/canvas/region", { page: "p1", region: region("r1") });
  await s.call("PUT", "/api/canvas/portal", { page: "p1", portal: { id: "q1", from: { x: 0, y: 0 }, to: { page: "p1", x: 9, y: 9 }, by: "person" } });
  await s.call("PUT", "/api/canvas/view", { page: "p1", view: { x: 1, y: 1, zoom: 1 } });
  const doc = (await s.call("GET", "/api/export?page=p1")).text;
  const parsed = JSON.parse(doc) as Record<string, unknown>;
  expect({ regions: (parsed.regions as Array<{ id: string }>).map((r) => r.id), portals: (parsed.portals as Array<{ id: string }>).map((p) => p.id), view: parsed.view, settings: parsed.settings }).toEqual({
    regions: ["r1"],
    portals: ["q1"],
    view: { x: 1, y: 1, zoom: 1 },
    settings: { ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } },
  });
});

test("a section write tells search the text changed; a read-only request does not", async () => {
  const s = await setup();
  await s.call("GET", "/api/sections?page=p1");
  expect(s.changed()).toBe(0);
  await s.call("POST", "/api/sections", { page: "p1", section: { id: "t1", kind: "text", text: { blocks: [{ kind: "text", text: "x" }] } } });
  expect(s.changed()).toBe(1);
  expect((await s.call("GET", "/api/search?q=x&mode=sideways")).status).toBe(400);
});
