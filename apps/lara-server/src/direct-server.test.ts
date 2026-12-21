/**
 * The direct routes on a running server, on a free loopback port with a temporary data folder and fake keys: the
 * fetch records each call and answers 400 (so nothing waits and nothing is tried again). No real call is made.
 */
import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { type RunningServer, startServer } from "./index.ts";

afterAll(removeTempDirs);

const ANTHROPIC_KEY = "fake-anthropic-key";
const OPENAI_KEY = "fake-openai-key";
let dir = "";
let server: RunningServer;
let base = "";
const logs: string[] = [];
const asked: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
const env: Record<string, string> = { ANTHROPIC_API_KEY: ANTHROPIC_KEY, OPENAI_API_KEY: OPENAI_KEY, LARA_TUTOR: "claude-code:opus" };

beforeAll(async () => {
  dir = await tempDir("lara-direct-server-");
  server = await startServer({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: dir,
    log: (line) => void logs.push(line),
    env: (name) => env[name],
    fetch: (async (url: string, init?: RequestInit) => {
      asked.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
      return new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "refused by the test" } }), { status: 400 });
    }) as unknown as typeof fetch,
    readModel: null,
  });
  base = "http://127.0.0.1:" + server.port;
});

afterAll(async () => {
  server.stop();
  await rm(dir, { recursive: true, force: true });
});

const put = (patch: unknown) => fetch(base + "/api/models", { method: "PUT", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ patch }) });
const text = async (path: string) => (await fetch(base + path)).text();

describe("the direct routes on a running server", () => {
  test("both are offered with their keys set, and no key is in any answer", async () => {
    const body = await text("/api/models");
    const read = (JSON.parse(body) as { jobs: { job: string; routes: { route: string; words: string }[] }[] }).jobs.find((j) => j.job === "read")!;
    expect(read.routes.map((r) => [r.route, r.words])).toEqual([
      ["claude-code", "On your Mac, through Claude Code"],
      ["anthropic", "On your Mac, straight to Anthropic"],
      ["openai", "On your Mac, straight to OpenAI"],
    ]);
    for (const k of [ANTHROPIC_KEY, OPENAI_KEY]) expect(body).not.toContain(k);
  });

  test("reading straight to Anthropic sends the picture in its shape, and the tutor straight to OpenAI is named at once", async () => {
    expect((await put({ read: { route: "anthropic", model: "claude-opus-5-6" }, tutor: { route: "openai", model: "gpt-6-luna" } })).status).toBe(200);
    const config = JSON.parse(await text("/api/config")) as { reader: unknown };
    // Straight to Anthropic, one read's price is said before converting: the table's figure at a typical read's size.
    expect(config.reader).toEqual({ ready: true, kind: "anthropic", model: "claude-opus-5-6", providers: [], perRead: { kind: "list", usd: (2000 * 4 + 400 * 20) / 1_000_000 } });
    expect((JSON.parse(await text("/api/tutor")) as { who: string }).who).toBe("GPT-6 Luna, straight to OpenAI");
    asked.length = 0;
    const read = { page: "p1", strokeIds: ["s1"], image: { mediaType: "image/png", data: "iVBORw0KGgo=" }, box: { x: 0, y: 0, w: 10, h: 10 } };
    const res = await fetch(base + "/api/read", { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(read) });
    const answer = await res.text();
    expect(asked[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(asked[0]!.headers["x-api-key"]).toBe(ANTHROPIC_KEY);
    const content = (asked[0]!.body.messages as { content: { type: string; source?: { type: string; media_type: string } }[] }[])[0]!.content;
    expect(content.find((c) => c.type === "image")?.source).toMatchObject({ type: "base64", media_type: "image/png" });
    // Opus 5.6 always thinks: nothing about thinking is sent.
    expect("thinking" in asked[0]!.body).toBe(false);
    for (const k of [ANTHROPIC_KEY, OPENAI_KEY]) expect(answer).not.toContain(k);
  });

  test("a key never reaches a log line, models.json or a ledger", async () => {
    const files = (await readdir(dir)).filter((f) => f.endsWith(".json") || f.endsWith(".jsonl"));
    expect(files).toContain("models.json");
    const kept = (await Promise.all(files.map((f) => readFile(join(dir, f), "utf8")))).join("\n");
    for (const k of [ANTHROPIC_KEY, OPENAI_KEY]) {
      expect(kept).not.toContain(k);
      expect(logs.join("\n")).not.toContain(k);
    }
  });

  test("without its key a route is refused, and is no longer offered", async () => {
    delete env.ANTHROPIC_API_KEY;
    const res = await put({ tutor: { route: "anthropic", model: "claude-haiku-5-5" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad-request", message: "Anthropic has no key on this Mac, so it cannot be chosen." });
    const read = (JSON.parse(await text("/api/models")) as { jobs: { job: string; routes: { route: string }[] }[] }).jobs.find((j) => j.job === "read")!;
    expect(read.routes.map((r) => r.route)).toEqual(["claude-code", "openai"]);
    env.ANTHROPIC_API_KEY = ANTHROPIC_KEY;
  });
});
