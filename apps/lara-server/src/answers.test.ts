/**
 * No GET answer carries a problem's answer value, hints or solution: those come one at a time
 * through POST /api/problem/<id>/hint, /check and /reveal. Every GET route the API has is walked.
 */
import { expect, test } from "bun:test";
import { simpleScheduler } from "karta";
import { encodeStroke } from "linje";
import { handleApi } from "./api.ts";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { createExporter } from "./export.ts";
import { createHandApi } from "./hand-api.ts";
import { createHandStore } from "./hand.ts";
import { mathDoor } from "./math.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { createReadingStore } from "./readings.ts";
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
import { createStrokeStore } from "./store.ts";
import { createStudy } from "./study.ts";
import { createStudyApi, publicGraph } from "./study-api.ts";
import { graphWithProblems } from "./study-fixture.ts";
import { counterIds, memoryBlobFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const HOST = "127.0.0.1:8000";
const SECRETS = ["42", "SECRET-EXPR", "SECRET-PROOF", "HINT-ZERO", "HINT-ONE", "SOLUTION-NUM", "SOLUTION-EXPR"];

/** Paths in a JSON value where an answer value, hints or a solution sit. */
function leaks(value: unknown, at = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => leaks(v, at + "[" + i + "]"));
  if (typeof value !== "object" || value === null) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    if (k === "hints" || k === "solution") out.push(at + "." + k);
    if (k === "answer" && typeof v === "object" && v !== null && "value" in v) out.push(at + ".answer.value");
    out.push(...leaks(v, at + "." + k));
  }
  return out;
}

async function setup() {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const newId = counterIds();
  const now = () => 5000;
  const pages = createPageStore({ log, now, newId });
  await pages.ensureFirst();
  const store = createStrokeStore({ log, now, newId });
  await store.add("p1", encodeStroke({ meta: { id: "s1", tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.5 }, { x: 3, y: 4, t: 8, pressure: 0.5 }] }));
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
  const study = createStudyApi(createStudy({ graphFile: memoryTextFile(JSON.stringify(graphWithProblems())), masteryFile: memoryTextFile(), scheduler: simpleScheduler(), now }));
  const handStore = createHandStore({ handFile: memoryTextFile(), progressFile: memoryTextFile(), blobs: await openBlobStore({ files: memoryBlobFiles() }), log, now, newId });
  const hand = createHandApi({ store: handStore, reader: { ready: false, why: "no reader in this test" }, log: (l) => lines.push(l) });
  const sectionStore = createSectionStore({ log, now, newId });
  const sections = createSectionsApi({ sections: sectionStore, log, pages });
  const deps = { store, notebook, study, hand, sections, exporter: createExporter({ pages, strokes: store, readings, sections: sectionStore, log: (l: string) => lines.push(l) }), log: (l: string) => lines.push(l) };
  const call = async (method: string, path: string, body?: string) => {
    const request = new Request("http://" + HOST + path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body }) });
    const r = await handleApi(deps, request, { path: new URL(request.url).pathname, host: HOST, secure: false });
    return { status: r.status, text: await r.text() };
  };
  return { call };
}

test("no GET route sends a problem's answer value, hints or solution", async () => {
  const s = await setup();
  const concepts = graphWithProblems().concepts.map((c) => "/api/concept/" + encodeURIComponent(c.id));
  const routes = ["/api/graph", "/api/next", ...concepts, "/api/pages", "/api/config", "/api/readings?page=p1", "/api/strokes?page=p1", "/api/export", "/api/export?page=p1", "/api/hand", "/api/sections?page=p1", "/api/search?q=x"];
  for (const path of routes) {
    const r = await s.call("GET", path);
    expect({ path, status: r.status }).toEqual({ path, status: 200 });
    const docs = r.text.trim().split("\n").map((l) => JSON.parse(l) as unknown);
    expect({ path, leaks: docs.flatMap((d) => leaks(d)) }).toEqual({ path, leaks: [] });
    for (const secret of SECRETS) expect({ path, secret, found: r.text.includes(secret) }).toEqual({ path, secret, found: false });
  }
});

test("GET /api/graph keeps each problem's public part, and PUT /api/graph answers the same", async () => {
  const s = await setup();
  const got = JSON.parse((await s.call("GET", "/api/graph")).text) as { graph: { problems: Array<Record<string, unknown>> } };
  expect(got.graph.problems.map((p) => [p.id, p.hintCount, (p.answer as { kind: string }).kind])).toEqual([
    ["p-num", 2, "number"],
    ["p-expr", 0, "expr"],
    ["p-choice", 0, "choice"],
    ["p-proof", 0, "proof"],
  ]);
  const put = await s.call("PUT", "/api/graph", JSON.stringify({ graph: graphWithProblems() }));
  expect(put.status).toBe(200);
  expect(leaks(JSON.parse(put.text))).toEqual([]);
  for (const secret of SECRETS) expect(put.text.includes(secret)).toBe(false);
});

test("publicGraph also strips the problems a merge record keeps", () => {
  const g = graphWithProblems();
  g.merges = [{ canonical: "a", members: [], placedAfter: [], pairs: [], edges: [], problems: g.problems, lessons: [], tours: [] }];
  const text = JSON.stringify(publicGraph(g));
  expect(leaks(JSON.parse(text))).toEqual([]);
  for (const secret of SECRETS) expect(text.includes(secret)).toBe(false);
});
