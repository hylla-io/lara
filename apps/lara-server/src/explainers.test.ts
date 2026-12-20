import { describe, expect, test } from "bun:test";
import type { Graph } from "karta";
import { COURSE_NOT_BUILT, TUTOR_OFF } from "lara-delat";
import { fakeModel, type FakeStep, ModelError, type Request } from "uttag";
import { type ApiDeps, handleApi } from "./api.ts";
import { courseGraph } from "./course-fixture.ts";
import {
  API_EXPLAINERS, API_EXPLAINERS_GRAPH, API_EXPLAINERS_MAKE, createExplainersRoute, EXPLAINER_SYSTEM_LINES, explainerContext, explainerMeaningText, explainerSearchDocs, type ExplainerFiles, NOT_MADE, parseRecord,
} from "./explainers.ts";
import { explainerSearch } from "./search.ts";

/** Explainer files in memory. */
function memoryFiles(): ExplainerFiles & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    ids: async () => [...map.keys()],
    read: async (id) => map.get(id) ?? null,
    write: async (id, text) => void map.set(id, text),
    remove: async (id) => map.delete(id),
  };
}

const good = (over: Record<string, unknown> = {}) => ({
  lara: "explainer", v: 1, title: "What a limit is", concepts: ["c/limit"], gist: "A limit is the value a function heads for.",
  steps: [
    { idea: "Watch the values of $2x$ as $x$ comes close to 3.", scene: { kind: "graph", x: [0, 5], curves: [{ fn: "2x" }], points: [{ x: 3, label: "P" }] } },
    { idea: "They head for 6, whether or not $x$ ever equals 3.", math: "\\lim_{x \\to 3} 2x = 6" },
  ],
  newIdeas: [{ name: "Epsilon-delta definition", why: "the exact form of the idea" }],
  ...over,
});
const answer = (v: unknown): FakeStep => ({ text: JSON.stringify(v), json: v });
const userText = (r: Request): string => r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n---\n");

function setup(script: FakeStep[], over: { graph?: Graph | null; model?: null } = {}) {
  const files = memoryFiles();
  const model = fakeModel(script, { id: "fake-tutor" });
  let n = 0;
  const changed: number[] = [];
  const logs: string[] = [];
  const graph = over.graph === undefined ? courseGraph() : over.graph;
  const route = createExplainersRoute({
    files, model: over.model === null ? null : model, graph: async () => graph, now: () => 1000 + n, newId: () => "x" + ++n,
    unit: async (id) => (id === "unit/calculus-1/1" ? { id, title: "Limits", concepts: ["c/function", "c/limit"], problems: ["p/limit-1"] } : null),
    changed: () => changed.push(1), log: (l) => logs.push(l),
  });
  const make = async (body: unknown) => {
    const res = (await route.post(API_EXPLAINERS_MAKE, JSON.stringify(body)))!;
    return { status: res.status, body: (await res.json()) as any };
  };
  const get = async (path: string, q: Record<string, string> = {}) => {
    const res = (await route.get(path, new URLSearchParams(q)))!;
    return { status: res.status, body: (await res.json()) as any };
  };
  return { files, model, route, make, get, changed, logs };
}

describe("making an explainer", () => {
  test("from a concept: one call with the short prompt, the format and the concept's own data; kept, listed and linked", async () => {
    const s = setup([answer(good())]);
    const r = await s.make({ concept: "c/limit" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ on: true, explainer: { id: "x1", title: "What a limit is", steps: 2, concepts: [{ id: "c/limit", title: "Limit" }] } });
    const req = s.model.requests[0]!;
    expect(req.system).toContain(EXPLAINER_SYSTEM_LINES[0]);
    expect(req.system).toContain('"lara":"explainer"');
    expect(req.tag).toBe("explainer");
    const asked = userText(req);
    expect(asked).toContain("Explain the concept c/limit: Limit.");
    expect(asked).toContain("In his book A Calculus Book");
    expect(asked).toContain("- c/function: Function.");
    expect(asked).toContain("Explain this to him.");
    // Kept as one file with when, by which model, and for what.
    const kept = JSON.parse(s.files.map.get("x1")!);
    expect(kept).toMatchObject({ v: 1, id: "x1", madeAt: 1001, model: "fake-tutor", for: { place: { concept: "c/limit" }, question: null } });
    expect(s.changed.length).toBe(1);
    expect((await s.get(API_EXPLAINERS)).body.explainers.map((e: { id: string }) => e.id)).toEqual(["x1"]);
    expect((await s.get(API_EXPLAINERS, { concept: "c/limit" })).body.explainers.length).toBe(1);
    expect((await s.get(API_EXPLAINERS, { concept: "c/function" })).body.explainers.length).toBe(0);
    const one = await s.get(API_EXPLAINERS + "/x1");
    expect(one.body.explainer.doc.newIdeas).toEqual([{ name: "Epsilon-delta definition", why: "the exact form of the idea" }]);
    expect((await s.get(API_EXPLAINERS_GRAPH)).body).toEqual({ v: 1, nodes: [{ id: "explainer:x1", kind: "explainer", title: "What a limit is" }], edges: [{ from: "explainer:x1", to: "c/limit", kind: "explains" }] });
  });

  test("a reply that fails the check is sent back once with every problem named; the fixed one is kept", async () => {
    const s = setup([answer(good({ concepts: ["c/made-up"], steps: [{ idea: "x", scene: { kind: "graph", x: [0, 1], curves: [{ fn: "y" }] } }] })), answer(good())]);
    const r = await s.make({ concept: "c/limit", question: "Why is it 6?" });
    expect(r.status).toBe(200);
    expect(s.model.requests.length).toBe(2);
    const fix = userText(s.model.requests[1]!);
    expect(fix).toContain('concepts[0]: no course concept has the id "c/made-up"');
    expect(s.model.requests[1]!.tag).toBe("explainer-repair");
    expect(userText(s.model.requests[0]!)).toContain("His question: Why is it 6?");
  });

  test("an unknown field, a script, and an unreadable formula are refused, and after the repair round it fails plainly; nothing is kept", async () => {
    const bad = good({ html: "<script>alert(1)</script>" });
    const s = setup([answer(bad), answer({ ...good(), steps: [{ idea: "x", math: "\\frac{1}{" }] })]);
    const r = await s.make({ concept: "c/limit" });
    expect(r).toEqual({ status: 422, body: { error: "not-made", message: NOT_MADE } });
    expect(userText(s.model.requests[1]!)).toContain("html: unknown field");
    expect(s.files.map.size).toBe(0);
    expect(s.changed.length).toBe(0);
    expect(s.logs.join("\n")).toContain("steps[0].math");
  });

  test("a reply that is not JSON is named as such", async () => {
    const s = setup([{ text: "Here is your explainer!" }, answer(good())]);
    expect((await s.make({ concept: "c/limit" })).status).toBe(200);
    expect(userText(s.model.requests[1]!)).toContain("not one JSON object");
  });

  test("a new idea named as a concept of the course is linked to it, not listed as new", async () => {
    const s = setup([answer(good({ newIdeas: [{ name: "function" }, { name: "Squeeze theorem" }] }))]);
    await s.make({ concept: "c/limit" });
    const doc = JSON.parse(s.files.map.get("x1")!).doc;
    expect(doc.concepts).toEqual(["c/limit", "c/function"]);
    expect(doc.newIdeas).toEqual([{ name: "Squeeze theorem" }]);
  });

  test("new ideas match titles in any case, singular or plural; a kept explainer is matched again when it is read", async () => {
    const s = setup([answer(good({ newIdeas: [{ name: "Functions" }, { name: "The Limit" }, { name: "Squeeze theorem" }] }))]);
    await s.make({ concept: "c/limit" });
    const doc = JSON.parse(s.files.map.get("x1")!).doc;
    expect(doc.concepts).toEqual(["c/limit", "c/function"]);
    expect(doc.newIdeas).toEqual([{ name: "Squeeze theorem" }]);
    // One kept before the matching knew "function": read now, it is linked and not listed as new; the file stays.
    const old = { v: 1, id: "old1", madeAt: 5, model: "m", for: { place: null, question: "q" }, doc: good({ concepts: [], newIdeas: [{ name: "FUNCTION" }, { name: "Squeeze theorem" }] }) };
    s.files.map.set("old1", JSON.stringify(old));
    const one = await s.get(API_EXPLAINERS + "/old1");
    expect(one.body.explainer.doc.newIdeas).toEqual([{ name: "Squeeze theorem" }]);
    expect(one.body.explainer.concepts.map((c: { id: string }) => c.id)).toEqual(["c/function"]);
    expect(JSON.parse(s.files.map.get("old1")!).doc.newIdeas.length).toBe(2);
  });

  test("from a problem: its statement and concepts, never its answer, hints or solution", async () => {
    const s = setup([answer(good())]);
    expect((await s.make({ problem: "p/limit-1" })).status).toBe(200);
    const asked = userText(s.model.requests[0]!);
    expect(asked).toContain("Find the limit of 2x as x goes to 3.");
    expect(asked).toContain("do not solve it");
    const g = courseGraph();
    const p = g.problems.find((x) => x.id === "p/limit-1")!;
    for (const h of (p.hints ?? []).flat()) if ("text" in h && typeof h.text === "string") expect(asked).not.toContain(h.text);
  });

  test("from a unit, and from a question alone", async () => {
    const s = setup([answer(good()), answer(good())]);
    expect((await s.make({ unit: "unit/calculus-1/1" })).status).toBe(200);
    expect(userText(s.model.requests[0]!)).toContain('the unit "Limits"');
    expect((await s.make({ question: "Show me why a limit can exist where the function does not" })).status).toBe(200);
    expect(userText(s.model.requests[1]!)).toContain("- c/limit: Limit.");
  });

  test("off, not built, a model failure, bad bodies and unknown places each answer plainly", async () => {
    expect((await setup([], { model: null }).make({ concept: "c/limit" })).body).toEqual({ on: false, reason: TUTOR_OFF });
    expect((await setup([], { graph: null }).make({ concept: "c/limit" })).body).toEqual({ on: false, reason: COURSE_NOT_BUILT });
    const failing = setup([new ModelError({ kind: "refused-by-limits", message: "cap" })]);
    expect((await failing.make({ concept: "c/limit" })).status).toBe(503);
    const s = setup([]);
    expect((await s.make({})).status).toBe(400);
    expect((await s.make({ concept: "c/limit", problem: "p/limit-1" })).status).toBe(400);
    expect((await s.make({ concept: "c/limit", colour: "red" })).status).toBe(400);
    expect((await s.make({ question: "" })).status).toBe(400);
    expect((await s.make({ concept: "c/none" })).status).toBe(404);
    expect((await s.make({ unit: "unit/none" })).status).toBe(404);
    expect(s.model.requests.length).toBe(0);
    const listed = await setup([], { model: null }).get(API_EXPLAINERS);
    expect(listed.body).toEqual({ v: 1, on: false, reason: TUTOR_OFF, explainers: [] });
  });
});

describe("keeping", () => {
  test("delete removes it, says so to search, and a second delete is 404", async () => {
    const s = setup([answer(good())]);
    await s.make({ concept: "c/limit" });
    const del = (await s.route.delete(API_EXPLAINERS + "/x1"))!;
    expect(del.status).toBe(200);
    expect(s.changed.length).toBe(2);
    expect((await s.route.delete(API_EXPLAINERS + "/x1"))!.status).toBe(404);
    expect((await s.get(API_EXPLAINERS + "/x1")).status).toBe(404);
    expect((await s.route.delete(API_EXPLAINERS + "/..%2Fetc"))!.status).toBe(404);
  });

  test("a damaged or foreign file is left out of every list", async () => {
    expect(parseRecord("{not json")).toBeNull();
    expect(parseRecord(JSON.stringify({ v: 1, id: "a", madeAt: 1, model: "m", for: { place: null, question: null }, doc: { lara: "explainer" } }))).toBeNull();
    const s = setup([answer(good())]);
    await s.make({ concept: "c/limit" });
    s.files.map.set("broken", "{");
    expect((await s.route.records()).map((r) => r.id)).toEqual(["x1"]);
  });

  test("newest first", async () => {
    const s = setup([answer(good({ title: "First" })), answer(good({ title: "Second" }))]);
    await s.make({ concept: "c/limit" });
    await s.make({ concept: "c/limit" });
    expect((await s.get(API_EXPLAINERS)).body.explainers.map((e: { title: string }) => e.title)).toEqual(["Second", "First"]);
  });
});

describe("search", () => {
  test("a kept explainer's steps are found by their words, one hit an explainer", async () => {
    const s = setup([answer(good())]);
    await s.make({ concept: "c/limit" });
    const docs = explainerSearchDocs(await s.route.records());
    expect(docs[0]!.text).toContain("whether or not");
    const hits = explainerSearch(docs, "whether equals");
    expect(hits).toEqual([{ id: "x1", title: "What a limit is", snippet: expect.stringContaining("whether or not"), score: expect.any(Number) }]);
    expect(explainerSearch(docs, "giraffe")).toEqual([]);
  });

  test("the context lists only course ids, and says so when none is near", () => {
    const ctx = explainerContext(courseGraph(), undefined, "zebra stripes");
    expect(ctx.text).toContain("put every idea you use in newIdeas");
  });
});

describe("through handleApi", () => {
  const deps = (route: ReturnType<typeof createExplainersRoute>) => {
    const none = { get: async () => null, post: async () => null, put: async () => null, delete: async () => null };
    return { store: {}, notebook: none, study: none, hand: none, sections: none, exporter: null, log: () => undefined, explainers: route } as unknown as ApiDeps;
  };
  const call = (d: ApiDeps, method: string, path: string, headers: Record<string, string> = {}, body?: unknown) =>
    handleApi(d, new Request("http://127.0.0.1:8000" + path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), { path, host: "127.0.0.1:8000", secure: false });

  test("methods by path; a delete or a make from another origin is refused", async () => {
    const s = setup([answer(good())]);
    const d = deps(s.route);
    expect((await call(d, "GET", API_EXPLAINERS)).status).toBe(200);
    expect((await call(d, "PUT", API_EXPLAINERS)).status).toBe(405);
    expect((await call(d, "POST", API_EXPLAINERS, { "content-type": "application/json", origin: "https://evil.example" }, {})).status).toBe(403);
    expect((await call(d, "GET", API_EXPLAINERS_MAKE)).status).toBe(405);
    expect((await call(d, "POST", API_EXPLAINERS_MAKE, { "content-type": "application/json", origin: "https://evil.example" }, { concept: "c/limit" })).status).toBe(403);
    expect((await call(d, "POST", API_EXPLAINERS_MAKE, { "content-type": "application/json", origin: "http://127.0.0.1:8000" }, { concept: "c/limit" })).status).toBe(200);
    expect((await call(d, "DELETE", API_EXPLAINERS + "/x1", { origin: "https://evil.example" })).status).toBe(403);
    expect((await call(d, "DELETE", API_EXPLAINERS + "/x1", { origin: "http://127.0.0.1:8000" })).status).toBe(200);
  });
});

describe("explainers made from a note", () => {
  test("link back to the page or section in the graph, and give search by meaning their title, gist and step ideas only", async () => {
    const s = setup([answer(good()), answer(good({ title: "Of the page" }))]);
    expect((await s.make({ note: { page: "p1", section: "r1", text: "f(x) = x^2" } })).status).toBe(200);
    expect((await s.make({ note: { page: "p2", text: "The whole page" } })).status).toBe(200);
    const edges = (await s.get(API_EXPLAINERS_GRAPH)).body.edges as { from: string; to: string }[];
    expect(edges.filter((e) => e.to.startsWith("note:")).map((e) => e.from + " " + e.to).sort()).toEqual(["explainer:x1 note:p1/r1", "explainer:x2 note:p2"]);
    const docs = explainerSearchDocs(await s.route.records());
    const doc = docs.find((d) => d.id === "x1")!;
    const made = good();
    expect(doc.meaning).toBe([made.title, made.gist, ...made.steps.map((x: { idea: string }) => x.idea)].join("\n"));
    expect(explainerMeaningText(made as never)).toBe(doc.meaning!);
  });
});

describe("an explainer made on a device while the Mac was off", () => {
  const fromDevice = (over: Record<string, unknown> = {}) => ({ id: "device-mabc12-x7", madeAt: 5000, model: "device-model", question: "Why does it head for 6?", place: { concept: "c/limit" }, doc: good({ concepts: [] }), ...over });
  const send = async (route: ReturnType<typeof createExplainersRoute>, body: unknown) => {
    const res = (await route.post(API_EXPLAINERS, JSON.stringify(body)))!;
    return { status: res.status, body: (await res.json()) as any };
  };

  test("is kept on the Mac as its own, listed, in the graph and said to search; sent again it is not kept twice", async () => {
    const s = setup([]);
    const first = await send(s.route, fromDevice());
    expect(first.status).toBe(200);
    expect(first.body.kept).toBe("device-mabc12-x7");
    expect(s.changed.length).toBe(1);
    const again = await send(s.route, fromDevice());
    expect([again.status, again.body.already]).toEqual([200, true]);
    expect(s.changed.length).toBe(1);
    expect((await s.get(API_EXPLAINERS)).body.explainers.map((e: { id: string }) => e.id)).toEqual(["device-mabc12-x7"]);
    const kept = parseRecord(s.files.map.get("device-mabc12-x7")!)!;
    expect(kept.for).toEqual({ place: { concept: "c/limit" }, question: "Why does it head for 6?" });
    expect(kept.model).toBe("device-model");
    // The model was never asked: the device made it.
    expect(s.model.requests.length).toBe(0);
  });

  test("is checked as the Mac checks its own: a broken doc, an unknown concept, a foreign id or field is refused", async () => {
    const s = setup([]);
    expect((await send(s.route, fromDevice({ doc: { lara: "explainer", v: 1 } }))).status).toBe(422);
    expect((await send(s.route, fromDevice({ doc: good({ concepts: ["c/nowhere"] }) }))).status).toBe(422);
    expect((await send(s.route, fromDevice({ id: "x1" }))).status).toBe(400);
    expect((await send(s.route, fromDevice({ id: "device-../etc" }))).status).toBe(400);
    expect((await send(s.route, fromDevice({ extra: 1 }))).status).toBe(400);
    expect((await send(s.route, fromDevice({ place: { concept: 3 } }))).status).toBe(400);
    expect(s.files.map.size).toBe(0);
    // Another explainer under the same id is not overwritten.
    await send(s.route, fromDevice());
    expect((await send(s.route, fromDevice({ doc: good({ concepts: [], title: "Other" }) }))).status).toBe(409);
  });
});
