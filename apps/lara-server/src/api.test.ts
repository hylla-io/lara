import { expect, test } from "bun:test";
import { READING_VERSION, type Reading } from "blicka";
import { encodeStroke } from "linje";
import { handleApi, MAX_BODY } from "./api.ts";
import { openChangeLog } from "./changelog.ts";
import { createExporter } from "./export.ts";
import { mathDoor } from "./math.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { createReadingStore } from "./readings.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";
import { simpleScheduler } from "karta";
import { createStudy } from "./study.ts";
import { createStudyApi } from "./study-api.ts";
import { createHandApi } from "./hand-api.ts";
import { createHandStore } from "./hand.ts";
import { memoryBlobFiles } from "./test-fakes.ts";
import { openBlobStore } from "./blobs.ts";
import { smallGraph } from "./study-fixture.ts";

const HOST = "127.0.0.1:8000";
const stroke = (id: string): string =>
  encodeStroke({
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" },
    samples: [
      { x: 1, y: 2, t: 0, pressure: 0.4 },
      { x: 3, y: 4, t: 8, pressure: 0.6 },
    ],
  });
const READING: Reading = { version: READING_VERSION, blocks: [{ kind: "math", latex: "x=1", doubt: 0, doubts: [] }], usage: { inputTokens: 1, outputTokens: 1 }, model: "m" };

async function setup(maxPages = 100, options: { exportEnabled?: boolean } = {}) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles(), caps: { maxPages, maxBytes: 1024 * 1024, otherBytes: () => 0 } });
  const newId = counterIds();
  const now = () => 5000;
  const pages = createPageStore({ log, now, newId });
  await pages.ensureFirst();
  const store = createStrokeStore({ log, now, newId });
  const readings = createReadingStore({ log, now, newId });
  const lines: string[] = [];
  const notebook = createNotebook({
    pages,
    readings,
    reader: { ready: false, why: "no reader in this test" },
    math: mathDoor({ url: "http://127.0.0.1:8791", env: () => undefined, fetch: () => Promise.reject(new Error("no network")), timeout: () => new AbortController().signal, now }),
    style: memoryTextFile(),
    maxUsdPerDay: 1,
    spentToday: async () => 0,
    log: (l) => lines.push(l),
  });
  const study = createStudyApi(createStudy({ graphFile: memoryTextFile(), masteryFile: memoryTextFile(), scheduler: simpleScheduler(), now }));
  const exporter = options.exportEnabled === false ? null : createExporter({ pages, strokes: store, readings, log: (l: string) => lines.push(l) });
  const handStore = createHandStore({ handFile: memoryTextFile(), progressFile: memoryTextFile(), blobs: await openBlobStore({ files: memoryBlobFiles() }), log, now, newId });
  const hand = createHandApi({ store: handStore, reader: { ready: false, why: "no reader in this test" }, log: (l: string) => lines.push(l) });
  const deps = { store, notebook, study, hand, exporter, log: (l: string) => lines.push(l) };
  const call = async (method: string, path: string, body?: string, headers: Record<string, string> = { "content-type": "application/json" }) => {
    const request = new Request("http://" + HOST + path, { method, headers, ...(body === undefined ? {} : { body }) });
    const r = await handleApi(deps, request, { path: new URL(request.url).pathname, host: HOST, secure: false });
    return { status: r.status, type: r.headers.get("content-type") ?? "", text: await r.text(), disposition: r.headers.get("content-disposition") };
  };
  return { call, store, readings, lines };
}

test("a request too large answers 413 too-large as JSON, a stroke too", async () => {
  const s = await setup();
  const big = "x".repeat(MAX_BODY + 1);
  const read = await s.call("POST", "/api/read", big);
  expect(read.status).toBe(413);
  expect(JSON.parse(read.text).error).toBe("too-large");
  const strokes = await s.call("POST", "/api/strokes?page=p1", big);
  expect(strokes.status).toBe(413);
  expect(strokes.type).toBe("application/json");
  expect(JSON.parse(strokes.text)).toEqual({ error: "too-large", message: "the request is larger than " + MAX_BODY + " bytes" });
});

test("the stroke endpoints answer every refusal as JSON { error, message }", async () => {
  const s = await setup();
  const cases: Array<[string, string, string | undefined, Record<string, string> | undefined, number, string]> = [
    ["GET", "/api/strokes?page=Bad", undefined, undefined, 400, "bad-request"],
    ["POST", "/api/strokes?page=p1", "{not json", undefined, 400, "bad-request"],
    ["POST", "/api/strokes/hide?page=p1", '{"ids":7}', undefined, 400, "bad-request"],
    ["POST", "/api/strokes/show?page=p1", '{"ids":[]}', { "content-type": "text/plain" }, 415, "content-type"],
    ["POST", "/api/strokes?page=p1", stroke("a"), { "content-type": "application/json", origin: "http://evil.example" }, 403, "origin"],
    ["PUT", "/api/strokes?page=p1", "{}", undefined, 405, "method"],
  ];
  for (const [method, path, body, headers, status, error] of cases) {
    const r = await s.call(method, path, body, headers);
    const got = JSON.parse(r.text) as { error: string; message: unknown };
    expect({ path, status: r.status, type: r.type, error: got.error, message: typeof got.message }).toEqual({ path, status, type: "application/json", error, message: "string" });
  }
});

test("storage full answers 507 full as JSON, for the notebook and for strokes", async () => {
  const s = await setup(1);
  const page = await s.call("POST", "/api/pages", "{}");
  expect(page.status).toBe(507);
  expect(JSON.parse(page.text).error).toBe("full");
  const strokes = await s.call("POST", "/api/strokes?page=p2", stroke("a"));
  expect(strokes.status).toBe(507);
  expect(strokes.type).toBe("application/json");
  const got = JSON.parse(strokes.text) as { error: string; message: string };
  expect(got.error).toBe("full");
  expect(got.message).toContain("cap of 1 pages");
});

test("writes need the page's origin and JSON; export is GET only", async () => {
  const s = await setup();
  const foreign = await s.call("POST", "/api/pages", "{}", { "content-type": "application/json", origin: "http://evil.example" });
  expect(foreign.status).toBe(403);
  expect(JSON.parse(foreign.text).error).toBe("origin");
  const form = await s.call("POST", "/api/pages", "{}", { "content-type": "text/plain" });
  expect(form.status).toBe(415);
  expect(JSON.parse(form.text).error).toBe("content-type");
  expect((await s.call("POST", "/api/export", "{}")).status).toBe(405);
  expect((await s.call("PUT", "/api/strokes?page=p1", "{}")).status).toBe(405);
});

test("export of one page: the page, its visible strokes and its readings", async () => {
  const s = await setup();
  await s.store.add("p1", stroke("a"));
  await s.store.add("p1", stroke("b"));
  await s.store.hide("p1", '{"ids":["a"]}');
  const reading = await s.readings.add({ page: "p1", strokeIds: ["b"], box: { x: 0, y: 0, w: 10, h: 10 }, reading: READING });
  const r = await s.call("GET", "/api/export?page=p1");
  expect(r.status).toBe(200);
  expect(r.disposition).toBe('attachment; filename="lara-p1.json"');
  const doc = JSON.parse(r.text) as { v: number; page: { id: string; title: string }; strokes: Array<{ id: string }>; readings: Array<{ id: string }> };
  expect(doc.v).toBe(1);
  expect(doc.page).toMatchObject({ id: "p1", title: "Page 1", strokes: 1 });
  expect(doc.strokes.map((x) => x.id)).toEqual(["b"]);
  expect(doc.readings.map((x) => x.id)).toEqual([reading.id]);
  expect((await s.call("GET", "/api/export?page=nope")).status).toBe(404);
  expect((await s.call("GET", "/api/export?page=Bad Page")).status).toBe(400);
});

test("export of every page is JSON lines, one page a line", async () => {
  const s = await setup();
  await s.store.add("p2", stroke("c"));
  const r = await s.call("GET", "/api/export");
  expect(r.status).toBe(200);
  expect(r.type).toStartWith("application/jsonl");
  const docs = r.text.trim().split("\n").map((l) => JSON.parse(l) as { page: { id: string }; strokes: Array<{ id: string }> });
  expect(docs.map((d) => d.page.id).sort()).toEqual(["p1", "p2"]);
  expect(docs.find((d) => d.page.id === "p2")!.strokes.map((x) => x.id)).toEqual(["c"]);
});

test("with the export turned off, GET /api/export answers 403 export-off and nothing else changes", async () => {
  const s = await setup(100, { exportEnabled: false });
  for (const path of ["/api/export", "/api/export?page=p1"]) {
    const r = await s.call("GET", path);
    expect({ path, status: r.status, error: JSON.parse(r.text).error }).toEqual({ path, status: 403, error: "export-off" });
  }
  expect((await s.call("GET", "/api/pages")).status).toBe(200);
});

test("the study endpoints are reached through the API: PUT /api/graph needs the origin and JSON; POST to it is 405", async () => {
  const s = await setup();
  const body = JSON.stringify({ graph: smallGraph() });
  expect((await s.call("PUT", "/api/graph", body, { "content-type": "application/json", origin: "http://evil.example" })).status).toBe(403);
  expect((await s.call("PUT", "/api/graph", body, { "content-type": "text/plain" })).status).toBe(415);
  expect(JSON.parse((await s.call("POST", "/api/graph", body)).text).error).toBe("method");
  expect((await s.call("PUT", "/api/graph", body)).status).toBe(200);
  expect(JSON.parse((await s.call("GET", "/api/next")).text).frontier.map((c: { id: string }) => c.id)).toEqual(["a"]);
  const graded = await s.call("POST", "/api/mastery", JSON.stringify({ concept: "a", grade: "easy" }));
  expect(JSON.parse(graded.text).mastered).toEqual(["a"]);
  expect((await s.call("GET", "/api/concept/b")).status).toBe(200);
});

test("the hand routes: GET and PUT /api/hand, POST trace and advise; other methods 405", async () => {
  const s = await setup();
  expect(JSON.parse((await s.call("GET", "/api/hand")).text)).toEqual({ hand: null, progress: null });
  const hand = { format: "handstil.hand", version: 1, name: "mine", glyphs: {} };
  expect((await s.call("PUT", "/api/hand", JSON.stringify({ hand }))).text).toBe('{"ok":true}');
  expect(JSON.parse((await s.call("GET", "/api/hand")).text).hand).toEqual(hand);
  expect((await s.call("POST", "/api/hand", "{}")).status).toBe(405);
  expect(JSON.parse((await s.call("POST", "/api/hand/trace", "{}")).text).error).toBe("no-reader");
  expect(JSON.parse((await s.call("POST", "/api/hand/advise", '{"say":"x"}')).text).error).toBe("no-reader");
  expect((await s.call("PUT", "/api/hand", JSON.stringify({ hand }), { "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
});
