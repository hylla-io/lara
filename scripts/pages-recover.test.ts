import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { testTmpBase } from "./test-tmp.ts";
import { join } from "node:path";
// scripts/ is no workspace package: linje by its path, as the server it starts reads it.
import { encodeStroke } from "../packages/linje/src/index.ts";
import { ACCEPT_FORMAT } from "../apps/lara-delat/src/format.ts";
import { type RunningServer, startServer } from "../apps/lara-server/src/index.ts";
import { loopbackBase, run } from "./pages-recover.ts";

const strokeJson = (id: string, x = 1) => JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x, y: 2, t: 0, pressure: 0.5 }, { x: x + 5, y: 9, t: 8, pressure: 0.6 }] }));

let dataDir = "";
let server: RunningServer;
let base = "";
const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify(body) });

beforeAll(async () => {
  dataDir = await mkdtemp(join(testTmpBase(), "lara-pages-recover-"));
  server = await startServer({ port: 0, tailscale: false, allowHosts: [], dev: false, dataDir, log: () => undefined, env: () => undefined });
  base = "http://127.0.0.1:" + server.port;
});
afterAll(async () => {
  server.stop();
  await rm(dataDir, { recursive: true, force: true });
});

async function tool(...argv: string[]): Promise<{ code: number; lines: string[] }> {
  const lines: string[] = [];
  const code = await run([...argv, "--server", base], { fetch: (u, i) => fetch(u, i), out: (l) => void lines.push(l) });
  return { code, lines };
}

const pages = async () => (await (await fetch(base + "/api/pages")).json()) as { pages: { id: string }[]; removed: { id: string }[] };
const strokes = async (id: string) => ((await (await fetch(base + "/api/strokes?page=" + id)).json()) as { strokes: { id: string }[] }).strokes.map((s) => s.id);

test("list, restore and show-strokes go through the running server; a dry run writes nothing", async () => {
  const id = ((await (await post("/api/pages", { title: "Lost work" })).json()) as { page: { id: string } }).page.id;
  await post("/api/ops", { page: id, ops: [{ op: "add", stroke: strokeJson("w1") }, { op: "add", stroke: strokeJson("w2", 20) }, { op: "add", stroke: strokeJson("w3", 40) }] });
  await post("/api/ops", { page: id, ops: [{ op: "hide", id: "w2" }, { op: "hide", id: "w3" }] });
  await post("/api/pages/" + id + "/remove", {});

  const list = await tool("list");
  expect(list.code).toBe(0);
  const row = list.lines.find((l) => l.startsWith(id + "\t"))!.split("\t");
  expect(row.slice(0, 4)).toEqual([id, '"Lost work"', "1", "0"]);
  // No ink, no text: only ids, titles, counts and times.
  expect(list.lines.join("\n")).not.toContain("samples");

  // Erased ink of a deleted page waits for the restore.
  expect((await tool("show-strokes", id, "--last", "1")).code).toBe(1);
  const dry = await tool("restore", id, "--dry-run");
  expect([dry.code, dry.lines]).toEqual([0, [id + ': would restore "Lost work" (1 strokes)']]);
  expect((await pages()).removed.map((p) => p.id)).toContain(id);
  const done = await tool("restore", id);
  expect(done.code).toBe(0);
  expect((await pages()).pages.map((p) => p.id)).toContain(id);
  expect((await tool("restore", id)).code).toBe(1);

  expect((await tool("show-strokes", id, "--last", "1", "--dry-run")).lines[0]).toContain("would bring back 1 strokes");
  expect(await strokes(id)).toEqual(["w1"]);
  expect((await tool("show-strokes", id, "--last", "2")).code).toBe(0);
  expect((await strokes(id)).sort()).toEqual(["w1", "w2", "w3"]);
});

test("a note deleted for good comes back within the 30 days as a new note: what it held, what came late from a device, and the talk about it", async () => {
  const id = ((await (await post("/api/pages", { title: "Gone for good" })).json()) as { page: { id: string } }).page.id;
  await post("/api/ops", { page: id, ops: [{ op: "add", stroke: strokeJson("g1") }, { op: "add", stroke: strokeJson("g2", 20) }, { op: "add", stroke: strokeJson("g3", 40) }, { op: "hide", id: "g2" }] });
  await fetch(base + "/api/canvas/region", { method: "PUT", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ page: id, region: { id: "sec-1", rect: { x: 0, y: 0, w: 9, h: 9 }, strokeIds: ["g1"] } }) });
  await post("/api/canvas/region/sec-1/result", { page: id, result: { kind: "text", text: "typed words" } });
  await mkdir(join(dataDir, "tutor"), { recursive: true });
  await writeFile(join(dataDir, "tutor", "session.json"), JSON.stringify({ format: "lara-tutor-session", version: 1, learner: "me", turns: [{ at: 1, question: "Why?", blocks: [{ kind: "text", text: "Because." }], problemId: null, hintLevel: 0, gaveAnswer: false, askedForSolution: false, where: { kind: "note", page: id, section: "sec-1", text: "typed words" } }], hints: {} }));
  await post("/api/pages/" + id + "/remove", {});
  expect((await tool("list-purged")).lines).toEqual(["No safety copy holds a note deleted for good."]);
  expect((await tool("recover", id)).code).toBe(1);
  expect((await post("/api/pages/" + id + "/purge", {})).status).toBe(200);
  // A stroke sent late, as a page that was away sends it: refused, not shown, and kept.
  const late = await fetch(base + "/api/ops", { method: "POST", headers: { "Content-Type": "application/json", Accept: ACCEPT_FORMAT, Origin: base }, body: JSON.stringify({ page: id, ops: [{ op: "add", stroke: strokeJson("late-1", 60) }] }) });
  expect([late.status, ((await late.json()) as { error: string }).error]).toEqual([409, "page-purged"]);
  expect(await strokes(id)).toEqual([]);

  const listed = await tool("list-purged");
  expect(listed.lines[1]!.split("\t").slice(0, 3)).toEqual([id, '"Gone for good"', "4"]);
  expect((await tool("recover", id, "--dry-run")).lines).toEqual([id + ': would bring back "Gone for good" (4 strokes) as a new note']);
  const before = (await pages()).pages.length;
  // The talk is cleared a moment after the purge is answered: it is in the copy once the session no longer holds it.
  while ((await readFile(join(dataDir, "tutor", "session.json"), "utf8")).includes("Because.")) await Bun.sleep(5);
  const done = await tool("recover", id);
  expect(done.code).toBe(0);
  const now = (await pages()) as { pages: { id: string; title: string }[]; removed: { id: string }[]; purged: string[] };
  expect(now.pages).toHaveLength(before + 1);
  const back = now.pages.find((p) => p.title === "Gone for good")!;
  expect(back.id).not.toBe(id);
  expect(done.lines).toEqual([id + ': brought back "Gone for good" (4 strokes, 1 tutor questions) as ' + back.id]);
  expect(now.purged).toContain(id);
  expect((await strokes(back.id)).sort()).toEqual(["g1", "g3", "late-1"]);
  const canvas = (await (await fetch(base + "/api/canvas?page=" + back.id)).json()) as { regions: { id: string; state: string; result: { text: string } }[] };
  expect(canvas.regions.map((r) => [r.id, r.state, r.result.text])).toEqual([["sec-1", "converted", "typed words"]]);
  // What was rubbed out is under its Erased ink; the talk is the new note's.
  expect((await tool("show-strokes", back.id, "--last", "1")).code).toBe(0);
  expect((await strokes(back.id)).sort()).toEqual(["g1", "g2", "g3", "late-1"]);
  expect(await readFile(join(dataDir, "tutor", "session.json"), "utf8")).toContain('"page":"' + back.id + '"');
});

test("refused: a server not on this Mac, a server too old to say what was removed, no server, and bad arguments", async () => {
  expect(loopbackBase("http://127.0.0.1:8790")).toBe("http://127.0.0.1:8790");
  expect(loopbackBase("https://mac.example.ts.net:8790")).toBeNull();
  expect(loopbackBase("http://100.64.0.1:8790")).toBeNull();
  const lines: string[] = [];
  const out = (l: string) => void lines.push(l);
  expect(await run(["list", "--server", "http://100.64.0.1:8790"], { fetch: () => Promise.reject(new Error("must not be called")), out })).toBe(2);
  const old = async () => new Response(JSON.stringify({ pages: [] }), { status: 200 });
  expect(await run(["restore", "p1"], { fetch: old, out })).toBe(1);
  expect(lines.at(-1)).toContain("older than this tool");
  expect(await run(["list"], { fetch: () => Promise.reject(new TypeError("connection refused")), out })).toBe(1);
  expect(lines.at(-1)).toContain("no lara-server answered");
  expect(await run(["restore"], { fetch: old, out })).toBe(2);
  expect(await run(["show-strokes", "p1"], { fetch: old, out })).toBe(2);
  expect(await run(["restore", "Not An Id"], { fetch: old, out })).toBe(2);
});
