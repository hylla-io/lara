import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { createCanvasStore } from "./canvas.ts";
import { createCanvasApi } from "./canvas-api.ts";
import { openChangeLog } from "./changelog.ts";
import { createConverter } from "./convert.ts";
import { mathDoor } from "./math.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { createReadingStore } from "./readings.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";
import { openBlobStore } from "./blobs.ts";

/** Entry ids of their own, so the stroke store's entries are not taken for the canvas's. */
const strokeIds = (): (() => string) => {
  let n = 0;
  return () => "00000000-0000-4000-9000-" + String(++n).padStart(12, "0");
};

const ALIGNED = "\\begin{aligned} x^2 - 4 &= 0 \\\\ x^2 &= 4 \\\\ x &= 3 \\end{aligned}";

async function setup(options: { mathStatus?: number; secret?: boolean } = {}) {
  const files = memoryLogFiles();
  let reads = 0;
  const readRange = files.readRange.bind(files);
  files.readRange = async (path, start, end) => {
    reads += 1;
    return readRange(path, start, end);
  };
  const log = await openChangeLog({ dir: "/data", files });
  const newId = counterIds();
  let clock = 5000;
  const now = () => clock++;
  const pages = createPageStore({ log, now, newId });
  await pages.ensureFirst();
  const readings = createReadingStore({ log, now, newId });
  const sent: string[] = [];
  // The service's answer carries a reason and a counterexample; neither may reach the page or the region.
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    sent.push(String(init.body));
    const pairs = [
      { from: 0, to: 1, verdict: "equal", reason: "add 4" },
      { from: 1, to: 2, verdict: "not-equal", counterexample: "x = 2" },
    ];
    return new Response(JSON.stringify({ pairs }), { status: options.mathStatus ?? 200 });
  };
  const math = mathDoor({ url: "http://127.0.0.1:8791", env: (n) => (options.secret === false ? undefined : n === "FUNDERA_SECRET" ? "s" : undefined), fetch, timeout: () => new AbortController().signal, now });
  const style = memoryTextFile();
  const lines: string[] = [];
  const notebook = createNotebook({ pages, readings, reader: { ready: false, why: "none" }, math, style, maxUsdPerDay: 1, spentToday: async () => 0, log: (l) => lines.push(l) });
  const canvas = createCanvasStore({ log, now, newId });
  const converter = createConverter({ canvas, model: null, math, log: (l) => lines.push(l) });
  const api = createCanvasApi({ canvas, converter, blobs: await openBlobStore({ files: memoryBlobFiles() }), readerReady: () => false, math, correct: notebook.correctRegion, log: (l) => lines.push(l) });
  const post = async (path: string, body: unknown) => {
    const r = (await api.post(path, JSON.stringify(body)))!;
    return { status: r.status, json: (await r.json()) as Record<string, unknown> };
  };
  await api.put("/api/canvas/region", JSON.stringify({ page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] } }));
  return { api, post, canvas, log, style, sent, converter, readings, reads: () => reads, lines };
}

test("check my steps splits the region's LaTeX, asks the math service, and keeps only the verdicts on the result", async () => {
  const s = await setup();
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: ALIGNED } });
  const r = await s.post("/api/canvas/region/r1/check-steps", { page: "p1" });
  const pairs = [
    { from: 0, to: 1, verdict: "equal" },
    { from: 1, to: 2, verdict: "not-equal" },
  ];
  expect(r.status).toBe(200);
  expect(r.json.pairs).toEqual(pairs);
  expect(r.json.lines).toEqual(["x^2 - 4 = 0", "x^2 = 4", "x = 3"]);
  expect(JSON.parse(s.sent[0]!)).toEqual({ steps: ["x^2 - 4 = 0", "x^2 = 4", "x = 3"], syntax: "latex" });
  expect(JSON.stringify(r.json)).not.toContain("x = 2");
  // Kept on the region, so it shows after a reload.
  expect((await s.canvas.region("p1", "r1"))!.result).toEqual({ kind: "latex", latex: ALIGNED, steps: pairs });
});

test("check my steps refuses a region without LaTeX lines, a busy region, and passes the math service's failures as the notebook does", async () => {
  const s = await setup();
  expect((await s.post("/api/canvas/region/r1/check-steps", { page: "p1" })).json.error).toBe("no-latex");
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "text", text: "notes" } });
  expect((await s.post("/api/canvas/region/r1/check-steps", { page: "p1" })).status).toBe(409);
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "x = 1" } });
  expect((await s.post("/api/canvas/region/r1/check-steps", { page: "p1" })).json.error).toBe("no-latex");
  expect((await s.post("/api/canvas/region/none/check-steps", { page: "p1" })).status).toBe(404);
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: ALIGNED } });
  s.converter.claim("p1", "r1");
  expect((await s.post("/api/canvas/region/r1/check-steps", { page: "p1" })).json.error).toBe("busy");
  s.converter.release("p1", "r1");
  const bad = await setup({ mathStatus: 422 });
  await bad.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: ALIGNED } });
  expect(await bad.post("/api/canvas/region/r1/check-steps", { page: "p1" })).toMatchObject({ status: 422, json: { error: "bad-steps" } });
  const none = await setup({ secret: false });
  await none.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: ALIGNED } });
  expect(await none.post("/api/canvas/region/r1/check-steps", { page: "p1" })).toMatchObject({ status: 503, json: { error: "no-math" } });
  expect((await none.canvas.region("p1", "r1"))!.result!.steps).toBeUndefined();
});

test("changed LaTeX drops the steps that were checked on the old LaTeX", async () => {
  const s = await setup();
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: ALIGNED } });
  const checked = await s.post("/api/canvas/region/r1/check-steps", { page: "p1" });
  const steps = checked.json.pairs;
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: ALIGNED, steps, note: "same" } });
  expect((await s.canvas.region("p1", "r1"))!.result!.steps).toEqual(steps as never);
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "y", steps } });
  expect((await s.canvas.region("p1", "r1"))!.result!.steps).toBeUndefined();
});

test("a corrected result is kept as a reading.correct with the page's reason, and a misread teaches the style sheet", async () => {
  const s = await setup();
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "a + b" }, reason: "misread" });
  // The first result has nothing before it to correct.
  expect(s.log.rows().filter((r) => r.kind === "reading.correct")).toEqual([]);
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "a + 6" }, reason: "misread" });
  const fixes = await s.log.select((r) => r.kind === "reading.correct");
  expect(fixes.map((e) => e.entry.payload)).toEqual([
    { v: 1, page: "p1", reading: "r1", blocks: [{ kind: "math", latex: "a + 6", doubt: 0, doubts: [] }], reason: "misread", meta: { seen: expect.any(String) } },
  ] as never);
  expect(s.style.writes).toBe(1);
  expect((JSON.parse(s.style.text!) as { corrections: unknown[] }).corrections.length).toBeGreaterThan(0);
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "a + 7" }, reason: "my-change" });
  expect(s.log.rows().filter((r) => r.kind === "reading.correct").length).toBe(2);
  expect(s.style.writes).toBe(1);
  // A page built before reasons sends none: the result is set, nothing is taught.
  await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "a + 8" } });
  expect(s.log.rows().filter((r) => r.kind === "reading.correct").length).toBe(2);
  expect(await s.post("/api/canvas/region/r1/result", { page: "p1", result: { kind: "latex", latex: "a + 9" }, reason: "oops" })).toMatchObject({ status: 400, json: { error: "bad-request" } });
  // The region's corrections do not show as readings of the page.
  expect(await s.readings.list("p1")).toEqual([]);
});

test("asking whether ink is stored, as every stroke write does, reads nothing once the settings are known", async () => {
  const s = await setup();
  await s.api.put("/api/settings", JSON.stringify({ patch: { ink: { keep: "keep" } } }));
  expect(await s.api.inkStored()).toBe(true);
  const strokes = createStrokeStore({ log: s.log, now: () => 1, newId: strokeIds() });
  const reads = s.reads();
  for (let i = 0; i < 5; i++) {
    await strokes.applyOps("p1", [{ op: "add", stroke: JSON.parse(encodeStroke({ meta: { id: "s" + i, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.5 }] })) }], { inkStored: true });
    expect(await s.api.inkStored()).toBe(true);
  }
  expect(s.reads() - reads).toBe(0);
  // "never-store" is retired: kept by an old device, it reads as keep, so no ink is refused (or dropped) because of it.
  await s.api.put("/api/settings", JSON.stringify({ patch: { ink: { keep: "never-store" } } }));
  expect(await s.api.inkStored()).toBe(true);
});

test("reading a region reads none of the page's strokes", async () => {
  const s = await setup();
  const strokes = createStrokeStore({ log: s.log, now: () => 1, newId: strokeIds() });
  for (let i = 0; i < 20; i++) {
    await strokes.add("p1", encodeStroke({ meta: { id: "s" + i, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.5 }] }));
  }
  const reads = s.reads();
  expect((await s.canvas.region("p1", "r1"))!.id).toBe("r1");
  // One entry: the region's own set.
  expect(s.reads() - reads).toBe(1);
});
