import { expect, test } from "bun:test";
import { strokeToJson } from "linje";
import { type FetchLike, httpTransport, parsePull, parseResults } from "./canvas-transport.ts";
import { line } from "./test-strokes.ts";

/** A fetch that answers from a table of path prefixes and records every call. */
function fakeFetch(table: Record<string, { status: number; body: unknown } | "throw">): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (path, init) => {
    calls.push(init.method + " " + path);
    const key = Object.keys(table).find((k) => path.startsWith(k));
    const hit = key === undefined ? { status: 404, body: { error: "not-found" } } : table[key]!;
    if (hit === "throw") throw new TypeError("Load failed");
    return { status: hit.status, text: async () => JSON.stringify(hit.body) };
  };
  return { fetch, calls };
}

const body = JSON.stringify({ page: "p1", ops: [{ op: "add", stroke: strokeToJson(line({ id: "a", from: [0, 0], to: [5, 5] })) }, { op: "hide", id: "z" }] });

test("POST /api/ops answers are read in order", async () => {
  const { fetch } = fakeFetch({ "/api/ops": { status: 200, body: { results: [{ id: "a", ok: true }, { id: "z", ok: false, error: "bad-request", message: "no" }] } } });
  expect(await httpTransport(fetch).postOps("p1", body)).toEqual({ kind: "results", results: [{ id: "a", ok: true }, { id: "z", ok: false, error: "bad-request", message: "no" }] });
});

test("no answer, a 5xx and a full store wait; a 413 asks for a smaller batch; a 400 is a refusal", async () => {
  const cases: [Parameters<typeof fakeFetch>[0][string], string][] = [
    ["throw", "unreachable"],
    [{ status: 502, body: "" }, "unreachable"],
    [{ status: 507, body: { error: "full" } }, "full"],
    [{ status: 413, body: { error: "too-large" } }, "too-large"],
    [{ status: 400, body: { error: "bad-request", message: "bad page" } }, "refused"],
  ];
  for (const [answer, kind] of cases) expect((await httpTransport(fakeFetch({ "/api/ops": answer }).fetch).postOps("p1", body)).kind).toBe(kind as never);
});

test("a server with no /api/ops is reached by the one-stroke routes, and is remembered", async () => {
  const { fetch, calls } = fakeFetch({ "/api/strokes/hide": { status: 200, body: { hidden: 1 } }, "/api/strokes?": { status: 200, body: { stored: true, id: "a" } } });
  const t = httpTransport(fetch);
  expect(await t.postOps("p1", body)).toEqual({ kind: "results", results: [{ id: "a", ok: true }, { id: "z", ok: true }] });
  expect(calls).toEqual(["POST /api/ops", "POST /api/strokes?page=p1", "POST /api/strokes/hide?page=p1"]);
  await t.postOps("p1", body);
  expect(calls.filter((c) => c === "POST /api/ops").length).toBe(1);
});

test("the old routes' never-store answer and refusals read as op results", async () => {
  const { fetch } = fakeFetch({ "/api/ops": { status: 404, body: {} }, "/api/strokes/hide": { status: 400, body: { error: "bad-request", message: "bad ids" } }, "/api/strokes?": { status: 409, body: { error: "ink-not-stored" } } });
  expect(await httpTransport(fetch).postOps("p1", body)).toEqual({
    kind: "results",
    results: [{ id: "a", ok: false, error: "ink-not-stored" }, { id: "z", ok: false, error: "bad-request", message: "bad ids" }],
  });
});

test("by the old routes too, a change for notes in a newer form waits: it is not refused", async () => {
  const { fetch } = fakeFetch({ "/api/ops": { status: 404, body: {} }, "/api/strokes": { status: 409, body: { error: "older", message: "This Lära is older than your notes. Update it." } } });
  expect(await httpTransport(fetch).postOps("p1", body)).toEqual({ kind: "unreachable" });
});

test("the pull sends the cursor, and a 400 to a cursor means ask again without it", async () => {
  const { fetch, calls } = fakeFetch({ "/api/strokes?page=p1&held=count&since=": { status: 400, body: { error: "bad-request" } }, "/api/strokes?page=p1": { status: 200, body: { page: "p1", strokes: [], hidden: ["x"], cursor: "1.4", held: [{ region: "r1", count: 6, bytes: 12000 }, { region: 3 }] } } });
  const t = httpTransport(fetch);
  expect(await t.pullStrokes("p1", "1.9")).toEqual({ kind: "bad-cursor" });
  // The ink a converted section keeps out of sight comes as counts only.
  expect(await t.pullStrokes("p1", null)).toEqual({ kind: "ok", strokes: [], hidden: ["x"], cursor: "1.4", held: [{ region: "r1", count: 6, bytes: 12000 }] });
  expect(calls).toEqual(["GET /api/strokes?page=p1&held=count&since=1.9", "GET /api/strokes?page=p1&held=count"]);
});

test("one section's ink is asked for on its own; an answer that does not read is none", async () => {
  const a = strokeToJson(line({ id: "a", from: [0, 0], to: [5, 5] }));
  const { fetch, calls } = fakeFetch({ "/api/strokes/section?page=p1&region=r1": { status: 200, body: { page: "p1", region: "r1", strokes: [a] } }, "/api/strokes/section?page=p1&region=r2": { status: 404, body: {} } });
  const t = httpTransport(fetch);
  expect(await t.sectionInk!("p1", "r1")).toEqual([a]);
  expect(await t.sectionInk!("p1", "r2")).toBeNull();
  expect(await httpTransport(fakeFetch({ "/api/strokes/section": "throw" }).fetch).sectionInk!("p1", "r1")).toBeNull();
  expect(calls).toEqual(["GET /api/strokes/section?page=p1&region=r1", "GET /api/strokes/section?page=p1&region=r2"]);
});

test("answers that do not read are not taken for results", () => {
  expect(parseResults({ results: [{ id: "a" }] })).toBeUndefined();
  expect(parseResults({})).toBeUndefined();
  expect(parsePull({ strokes: "no" })).toBeUndefined();
  expect(parsePull({ strokes: [] })).toEqual({ kind: "ok", strokes: [], hidden: [], cursor: null });
});
