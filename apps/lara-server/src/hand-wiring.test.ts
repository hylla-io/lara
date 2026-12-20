/**
 * The hand's wiring on a running server (free loopback port, temporary data folder, no network):
 * "Tell the agent" answers through the agent on the page's model with what it cost, and a section
 * read for a device that writes in all caps reads large capitals as capitals and small ones as
 * small letters. Fake models only; nothing leaves the Mac.
 */
import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import type { Model as BlickaModel } from "blicka";
import { BUILTIN_HAND, withScript, write } from "handstil";
import { strokeToJson } from "linje";
import { fakeModel, type FakeStep } from "uttag";
import { type RunningServer, startServer } from "./index.ts";
import { pngBytes, toBase64 } from "./test-fakes.ts";

afterAll(removeTempDirs);

let dir = "";
let server: RunningServer;
let base = "";
const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const read = (text: string): FakeStep => ({ text: JSON.stringify({ ...empty, kind: "text", text }), json: { ...empty, kind: "text", text } });
const readerModel = fakeModel([read("MIXED CASE"), read("MIXED CASE")]);
const tweakReply = { explain: "Your a is flatter.", tweaks: [{ glyph: "a", tweak: "rounder", steps: -1 }] };
const agentModel = fakeModel([{ text: JSON.stringify(tweakReply), json: tweakReply, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.0042 } }]);

beforeAll(async () => {
  dir = await tempDir("lara-hand-wiring-");
  server = await startServer({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: dir, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in this test");
    }) as unknown as typeof fetch,
    reader: { ready: true, model: readerModel as unknown as BlickaModel, modelName: "fake-reader", providers: [] },
    agentModel: agentModel as unknown as BlickaModel,
  });
  base = "http://127.0.0.1:" + server.port;
});

afterAll(async () => {
  server.stop();
  await rm(dir, { recursive: true, force: true });
});

const send = async (method: string, path: string, body: unknown) => {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json().catch(() => null)) as Record<string, unknown> | null };
};

test("Tell the agent: words become tweaks through the agent on the page, and the cost is said", async () => {
  const r = await send("POST", "/api/hand/tweak", { say: "the a is too round", hand: BUILTIN_HAND, glyph: "a" });
  expect(r.status).toBe(200);
  expect(r.json!.tweaks).toEqual(tweakReply.tweaks);
  expect(r.json!.cost).toEqual({ usd: 0.0042, calls: 1, unknownCalls: 0, kind: "reported" });
  expect(agentModel.requests.length).toBe(1);
});

test("without an agent mounted, the tweak path is not found; the hand's other paths are unchanged", async () => {
  const { createHandApi } = await import("./hand-api.ts");
  const api = createHandApi({ store: { get: async () => ({ hand: null, progress: null }), put: async () => undefined }, reader: { ready: false, why: "x" }, log: () => undefined });
  expect(await api.post("/api/hand/tweak", "{}")).toBeNull();
});

/** "Mixed Case" written in all caps, a capital large and a small letter as a smaller capital, as stroke JSON. */
function capsInk(): unknown[] {
  const caps = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
  const w = write("Mixed Case", caps, { seed: 4, x: 10, y: 200, size: 100, settings: { jitterScale: 0.3 } });
  return w.strokes.map((s, i) => strokeToJson({ ...s, meta: { ...s.meta, id: "caps-" + i, device: "pencil" } }));
}

async function readSection(id: string, allCaps: boolean): Promise<Record<string, unknown>> {
  const ink = capsInk();
  const ops = await send("POST", "/api/ops", { page: "p1", ops: ink.map((stroke) => ({ op: "add", stroke: { ...(stroke as object), id: id + "-" + (stroke as { id: string }).id } })) });
  expect(ops.status).toBe(200);
  const ids = ink.map((s) => id + "-" + (s as { id: string }).id);
  expect((await send("PUT", "/api/canvas/region", { page: "p1", region: { id, rect: { x: 0, y: 50, w: 900, h: 200 }, strokeIds: ids } })).status).toBe(200);
  const png = pngBytes(40, 16);
  const c = await send("POST", "/api/canvas/region/" + id + "/convert", { page: "p1", want: "text", png: toBase64(png), width: 40, height: 16, ...(allCaps ? { allCaps: true } : {}) });
  expect(c.status).toBe(202);
  for (let i = 0; i < 100; i++) {
    const regions = ((await (await fetch(base + "/api/canvas?page=p1")).json()) as { regions: Record<string, unknown>[] }).regions;
    const r = regions.find((x) => x.id === id);
    if (r?.state === "converted") return r;
    await Bun.sleep(20);
  }
  throw new Error("the section was not read");
}

test("a device that writes in all caps gets ordinary case: large capitals stay capitals, small ones become small letters", async () => {
  const r = await readSection("caps-on", true);
  expect(r.result).toMatchObject({ kind: "text", text: "Mixed Case" });
});

test("a device that does not write in all caps gets the reader's text as it came", async () => {
  const r = await readSection("caps-off", false);
  expect(r.result).toMatchObject({ kind: "text", text: "MIXED CASE" });
});
