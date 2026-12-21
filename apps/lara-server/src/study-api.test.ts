import { expect, test } from "bun:test";
import { simpleScheduler } from "karta";
import { createStudy } from "./study.ts";
import { createStudyApi, learnerExpression } from "./study-api.ts";
import { cyclicGraph, smallGraph } from "./study-fixture.ts";
import { memoryTextFile } from "./test-fakes.ts";

const DAY = 86_400_000;

function setup(graph: string | null = JSON.stringify(smallGraph()), mastery: string | null = null) {
  const graphFile = memoryTextFile(graph);
  const masteryFile = memoryTextFile(mastery);
  const api = createStudyApi(createStudy({ graphFile, masteryFile, scheduler: simpleScheduler(), now: () => 3 * DAY }));
  const read = async (r: Promise<Response | null>) => {
    const res = await r;
    if (res === null) return null;
    return { status: res.status, type: res.headers.get("content-type"), body: (await res.json()) as Record<string, unknown> };
  };
  return {
    graphFile,
    masteryFile,
    get: (path: string) => read(api.get(path)),
    post: (path: string, body: unknown) => read(api.post(path, typeof body === "string" ? body : JSON.stringify(body))),
    put: (path: string, body: unknown) => read(api.put(path, typeof body === "string" ? body : JSON.stringify(body))),
  };
}

test("GET /api/graph answers the graph and the mastered list; an empty graph when none is stored", async () => {
  const none = await setup(null).get("/api/graph");
  expect(none?.status).toBe(200);
  expect((none?.body.graph as { concepts: unknown[] }).concepts).toEqual([]);
  expect(none?.body.mastered).toEqual([]);
  expect((await setup().get("/api/graph"))?.body).toEqual({ graph: smallGraph(), mastered: [] });
});

test("PUT /api/graph replaces it when the checker passes; 422 bad-graph with faults otherwise", async () => {
  const s = setup(null);
  const bad = await s.put("/api/graph", { graph: cyclicGraph() });
  expect(bad?.status).toBe(422);
  expect(bad?.body.error).toBe("bad-graph");
  expect(typeof bad?.body.message).toBe("string");
  const faults = bad?.body.faults as Array<{ id?: string; message: string }>;
  expect(faults.length).toBeGreaterThan(0);
  expect(faults.every((f) => typeof f.message === "string")).toBe(true);
  expect(s.graphFile.writes).toBe(0);
  expect((await s.put("/api/graph", { graph: { format: "karta" } }))?.status).toBe(422);
  expect((await s.put("/api/graph", "{"))?.body.error).toBe("bad-request");
  expect((await s.put("/api/graph", { other: 1 }))?.body.error).toBe("bad-request");
  const ok = await s.put("/api/graph", { graph: smallGraph() });
  expect(ok?.status).toBe(200);
  expect((await s.get("/api/graph"))?.body.graph).toEqual(smallGraph());
});

test("GET /api/concept/<id> answers karta's explanation; 404 not-found for an unknown id", async () => {
  const s = setup();
  const a = await s.get("/api/concept/a");
  expect(a?.status).toBe(200);
  const explained = a?.body.explain as { concept: { id: string }; ready: boolean; unlocks: Array<{ id: string }> };
  expect(explained.concept.id).toBe("a");
  expect(explained.ready).toBe(true);
  expect(explained.unlocks.map((u) => u.id)).toEqual(["b", "c"]);
  const missing = await s.get("/api/concept/zz");
  expect(missing?.status).toBe(404);
  expect(missing?.body.error).toBe("not-found");
  expect((await s.get("/api/concept/%E0%A4%A"))?.status).toBe(404);
  expect((await s.get("/api/concept/"))?.status).toBe(404);
});

test("GET /api/next answers the frontier with titles and one lines", async () => {
  expect((await setup().get("/api/next"))?.body).toEqual({ frontier: [{ id: "a", title: "Concept a", one_line: "What a is." }] });
});

test("POST /api/mastery records a grade and answers mastered and due", async () => {
  const s = setup();
  const r = await s.post("/api/mastery", { concept: "a", grade: "good" });
  expect(r?.status).toBe(200);
  expect(r?.body).toEqual({ mastered: ["a"], due: [{ id: "a", at: 4 * DAY }] });
  expect((await s.get("/api/graph"))?.body.mastered).toEqual(["a"]);
  for (const body of [{ concept: "a", grade: "great" }, { concept: 1, grade: "good" }, ["a"], "nope"]) {
    const bad = await s.post("/api/mastery", body === "nope" ? "{" : body);
    expect({ body, status: bad?.status, error: bad?.body.error }).toEqual({ body, status: 400, error: "bad-request" });
  }
  expect((await s.post("/api/mastery", { concept: "zz", grade: "good" }))?.status).toBe(404);
});

test("POST /api/plan answers karta's plan; bad input 400, a plan karta refuses 422", async () => {
  const s = setup();
  const r = await s.post("/api/plan", { goal: ["d"], minutesPerDay: 60, days: 1 });
  expect(r?.status).toBe(200);
  const plan = r?.body.plan as { days: Array<{ at: number; items: Array<{ conceptId: string }> }>; notReached: string[] };
  expect(plan.days[0]!.at).toBe(3 * DAY);
  expect(plan.days[0]!.items.map((i) => i.conceptId)).toEqual(["a", "b", "d"]);
  for (const body of [{ goal: "d", minutesPerDay: 60, days: 1 }, { goal: ["d"], minutesPerDay: 0, days: 1 }, { goal: ["d"], minutesPerDay: 60, days: 1.5 }, { goal: ["d"], minutesPerDay: 60, days: 400 }]) {
    expect({ body, status: (await s.post("/api/plan", body))?.status }).toEqual({ body, status: 400 });
  }
  const refused = await s.post("/api/plan", { goal: ["zz"], minutesPerDay: 60, days: 1 });
  expect(refused?.status).toBe(422);
  expect(refused?.body.error).toBe("bad-plan");
});

test("a stored file that does not read answers 500 store as JSON; a full mastery file 507 full", async () => {
  const broken = await setup("{").get("/api/graph");
  expect(broken?.status).toBe(500);
  expect(broken?.body.error).toBe("store");
  expect(broken?.type).toBe("application/json");
  const tiny = createStudyApi(createStudy({ graphFile: memoryTextFile(JSON.stringify(smallGraph())), masteryFile: memoryTextFile(), scheduler: simpleScheduler(), now: () => 0, maxMasteryBytes: 10 }));
  const full = (await tiny.post("/api/mastery", JSON.stringify({ concept: "a", grade: "good" })))!;
  expect(full.status).toBe(507);
  expect(((await full.json()) as { error: string }).error).toBe("full");
});

test("paths that are not study paths are left to others", async () => {
  const s = setup();
  expect(await s.get("/api/pages")).toBeNull();
  expect(await s.post("/api/graph", {})).toBeNull();
  expect(await s.put("/api/mastery", {})).toBeNull();
});

test("a learner's lone e is Euler's number where the stored answer has it; a name or a number with e is left as it is", () => {
  expect(learnerExpression("E**x + 1", "e^x + 1")).toBe("E^x + 1");
  expect(learnerExpression("E**x", "2e^x")).toBe("2E^x");
  expect(learnerExpression("E**x", "1e5 + exp(x) + theta*e")).toBe("1e5 + exp(x) + theta*E");
  expect(learnerExpression("E**x", "2e-3")).toBe("2e-3");
  expect(learnerExpression("x + 1", "e + 1")).toBe("e + 1");
});
