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
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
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
import { BUILTIN_HAND } from "handstil";
import { MAX_HAND_BODY } from "./hand-api.ts";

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
  const sectionStore = createSectionStore({ log, now, newId });
  const sections = createSectionsApi({ sections: sectionStore, log, pages });
  const exporter = options.exportEnabled === false ? null : createExporter({ pages, strokes: store, readings, sections: sectionStore, log: (l: string) => lines.push(l) });
  const handStore = createHandStore({ handFile: memoryTextFile(), progressFile: memoryTextFile(), blobs: await openBlobStore({ files: memoryBlobFiles() }), log, now, newId });
  const hand = createHandApi({ store: handStore, reader: { ready: false, why: "no reader in this test" }, log: (l: string) => lines.push(l) });
  const deps = { store, notebook, study, hand, sections, exporter, log: (l: string) => lines.push(l) };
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
  const hand = JSON.parse(JSON.stringify(BUILTIN_HAND)) as unknown;
  expect((await s.call("PUT", "/api/hand", JSON.stringify({ hand }))).text).toBe('{"ok":true}');
  const outline = { format: "handstil.hand", version: 1, name: "mine", glyphs: {} };
  const refused = await s.call("PUT", "/api/hand", JSON.stringify({ hand: outline }));
  expect({ status: refused.status, error: JSON.parse(refused.text).error }).toEqual({ status: 422, error: "bad-hand" });
  expect(JSON.parse((await s.call("GET", "/api/hand")).text).hand).toEqual(hand);
  expect((await s.call("POST", "/api/hand", "{}")).status).toBe(405);
  expect(JSON.parse((await s.call("POST", "/api/hand/trace", "{}")).text).error).toBe("no-reader");
  expect(JSON.parse((await s.call("POST", "/api/hand/advise", '{"say":"x"}')).text).error).toBe("no-reader");
  expect((await s.call("PUT", "/api/hand", JSON.stringify({ hand }), { "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
});

test("sections: GET, POST, POST by id and DELETE, each through the API's origin check; old pages read as one ink section", async () => {
  const s = await setup();
  await s.store.add("p1", stroke("a"));
  const listed = JSON.parse((await s.call("GET", "/api/sections?page=p1")).text) as { page: string; sections: Array<{ id: string; implicit?: boolean; ink?: unknown }> };
  expect(listed).toMatchObject({ page: "p1", sections: [{ id: "all-ink", implicit: true, ink: { strokeIds: ["a"] } }] });
  const section = { id: "t1", kind: "text", text: { blocks: [{ kind: "text", text: "Momentum is conserved" }] } };
  const added = await s.call("POST", "/api/sections", JSON.stringify({ page: "p1", section }));
  expect(added.status).toBe(200);
  expect(JSON.parse(added.text).section).toMatchObject({ id: "t1", kind: "text", show: { as: "typed" } });
  expect(JSON.parse((await s.call("POST", "/api/sections", JSON.stringify({ page: "p1", section }))).text).error).toBe("exists");
  const patched = await s.call("POST", "/api/sections/t1", JSON.stringify({ page: "p1", patch: { show: { as: "hand", hand: { clean: 0.8, spelling: "corrected", seed: 5 } } } }));
  expect(JSON.parse(patched.text).section.show.as).toBe("hand");
  const cases: Array<[string, string, string | undefined, Record<string, string> | undefined, number, string]> = [
    ["GET", "/api/sections?page=Bad", undefined, undefined, 400, "bad-request"],
    ["POST", "/api/sections", "{", undefined, 400, "bad-request"],
    ["POST", "/api/sections", JSON.stringify({ page: "p1" }), undefined, 400, "bad-request"],
    ["POST", "/api/sections", JSON.stringify({ page: "p1", section: { kind: "chart" } }), undefined, 400, "bad-request"],
    ["POST", "/api/sections/t1", JSON.stringify({ page: "p1", patch: { ink: { strokeIds: [] } } }), undefined, 400, "bad-request"],
    ["POST", "/api/sections/none", JSON.stringify({ page: "p1", patch: { order: "W" } }), undefined, 404, "not-found"],
    ["POST", "/api/sections", JSON.stringify({ page: "p1", section }), { "content-type": "application/json", origin: "http://evil.example" }, 403, "origin"],
    ["DELETE", "/api/sections/t1?page=p1", undefined, { origin: "http://evil.example" }, 403, "origin"],
    ["DELETE", "/api/sections/none?page=p1", undefined, {}, 404, "not-found"],
    ["PUT", "/api/sections", "{}", undefined, 405, "method"],
    ["DELETE", "/api/sections?page=p1", undefined, {}, 405, "method"],
    ["GET", "/api/sections/t1", undefined, undefined, 405, "method"],
    ["POST", "/api/search", "{}", undefined, 405, "method"],
    ["GET", "/api/search?q=", undefined, undefined, 400, "bad-request"],
    ["GET", "/api/search?q=" + "x".repeat(201), undefined, undefined, 400, "bad-request"],
  ];
  for (const [method, path, body, headers, status, error] of cases) {
    const r = await s.call(method, path, body, headers);
    expect({ method, path, status: r.status, error: JSON.parse(r.text).error }).toEqual({ method, path, status, error });
  }
  const hits = JSON.parse((await s.call("GET", "/api/search?q=moment")).text) as { hits: Array<{ page: string; section: string; snippet: string; score: number; by: string }> };
  expect(hits.hits).toEqual([{ page: "p1", section: "t1", snippet: "Momentum is conserved", score: 1, by: "words" }]);
  expect(JSON.parse((await s.call("GET", "/api/search?q=moment")).text).meaning).toBe("off");
  const doc = JSON.parse((await s.call("GET", "/api/export?page=p1")).text) as { sections: Array<{ id: string }> };
  expect(doc.sections.map((x) => x.id)).toEqual(["all-ink", "t1"]);
  const removed = await s.call("DELETE", "/api/sections/t1?page=p1", undefined, {});
  expect(JSON.parse(removed.text)).toEqual({ removed: true });
  expect(JSON.parse((await s.call("GET", "/api/sections?page=p1")).text).sections.map((x: { id: string }) => x.id)).toEqual(["all-ink"]);
});

test("search finds a reading's text and LaTeX across pages", async () => {
  const s = await setup();
  await s.readings.add({ page: "p1", strokeIds: [], box: { x: 0, y: 0, w: 1, h: 1 }, reading: READING });
  const got = JSON.parse((await s.call("GET", "/api/search?q=X")).text) as { hits: Array<{ page: string; section: string | null; reading?: string }> };
  expect(got.hits.map((h) => [h.page, h.section, typeof h.reading])).toEqual([["p1", null, "string"]]);
});

test("PUT /api/hand takes a body over the usual 8 MiB, so a 4 MiB hand with its progress fits; past its own limit it is 413", async () => {
  const s = await setup();
  const hand = JSON.parse(JSON.stringify(BUILTIN_HAND)) as Record<string, unknown>;
  const { createTrainer, saveTrainer } = await import("handstil/trainer");
  const progress = { ...(JSON.parse(saveTrainer(createTrainer({ hand: BUILTIN_HAND }))) as Record<string, unknown>), pad: "x".repeat(MAX_BODY - 40_000) };
  const body = JSON.stringify({ hand, progress });
  expect(body.length).toBeGreaterThan(MAX_BODY);
  expect((await s.call("PUT", "/api/hand", body)).text).toBe('{"ok":true}');
  const over = await s.call("PUT", "/api/hand", "x".repeat(MAX_HAND_BODY + 1));
  expect(over.status).toBe(413);
  expect(JSON.parse(over.text)).toEqual({ error: "too-large", message: "the request is larger than " + MAX_HAND_BODY + " bytes" });
  // Other routes keep the usual limit.
  expect((await s.call("POST", "/api/pages", "x".repeat(MAX_BODY + 1))).status).toBe(413);
});
