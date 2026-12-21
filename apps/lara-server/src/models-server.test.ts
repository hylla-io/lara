/**
 * The model choices on a running server, on a free loopback port with a temporary data folder and a
 * fetch that answers nothing: a saved choice changes what reads and what the tutor says it sends to,
 * at once; it is kept in data/models.json (mode 0600, no key) and in the shared log; a provider
 * outside Lära's list is refused. No model is called.
 */
import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile, rm, stat } from "node:fs/promises";

import { join } from "node:path";
import { type RunningServer, startServer } from "./index.ts";

afterAll(removeTempDirs);

const KEY = "test-key-not-real";
let dir = "";
let server: RunningServer;
let base = "";
/** What each model call asked for: the model and the provider list; nothing is answered. */
const asked: { model: unknown; provider: unknown }[] = [];

const env: Record<string, string> = { OPENROUTER_API_KEY: KEY, LARA_TUTOR: "openrouter:vendor/tutor-1", LARA_TUTOR_PROVIDERS: "wafer" };

beforeAll(async () => {
  dir = await tempDir("lara-models-server-");
  server = await startServer({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: dir,
    log: () => undefined,
    env: (name) => env[name],
    fetch: (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: unknown; provider?: unknown };
      asked.push({ model: body.model, provider: body.provider });
      // A refusal that is not tried again: nothing waits, and no model answers.
      return new Response(JSON.stringify({ error: { message: "refused by the test" } }), { status: 400 });
    }) as unknown as typeof fetch,
    readModel: "vendor/reader-1",
    providers: ["wafer"],
  });
  base = "http://127.0.0.1:" + server.port;
});

afterAll(async () => {
  server.stop();
  await rm(dir, { recursive: true, force: true });
});

const put = (patch: unknown) => fetch(base + "/api/models", { method: "PUT", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ patch }) });
const get = async (path: string) => (await fetch(base + path)).json() as Promise<Record<string, unknown>>;
type Job = { job: string; model: string | null; providers?: string[]; saved: boolean };
const jobOf = (v: Record<string, unknown>, j: string): Job => (v.jobs as Job[]).find((x) => x.job === j)!;

describe("model choices on a running server", () => {
  test("at the start every job is as the flags and LARA_TUTOR say", async () => {
    const v = await get("/api/models");
    expect(jobOf(v, "read")).toMatchObject({ model: "vendor/reader-1", providers: ["wafer"], saved: false });
    expect(jobOf(v, "tutor")).toMatchObject({ model: "vendor/tutor-1", providers: ["wafer"] });
    expect(JSON.stringify(v)).not.toContain(KEY);
  });

  test("a saved reading choice is used at once, kept in models.json and in the log", async () => {
    const res = await put({ read: { route: "openrouter", model: "vendor/reader-2", providers: ["together", "wafer"] } });
    expect(res.status).toBe(200);
    const config = await get("/api/config");
    expect(config.reader).toEqual({ ready: true, kind: "openrouter", model: "vendor/reader-2", providers: ["together", "wafer"], perRead: { kind: "unknown" } });
    const path = join(dir, "models.json");
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const kept = await readFile(path, "utf8");
    expect(JSON.parse(kept).models).toEqual({ read: { route: "openrouter", model: "vendor/reader-2", providers: ["together", "wafer"] } });
    expect(kept).not.toContain(KEY);
    const settings = await get("/api/settings");
    expect(settings.models).toEqual({ read: { route: "openrouter", model: "vendor/reader-2", providers: ["together", "wafer"] } });
  });

  test("a new tutor model is named at once in what the tutor says it sends to", async () => {
    expect(((await put({ tutor: { route: "openrouter", model: "vendor/tutor-2", providers: ["sail-research"] } })) as Response).status).toBe(200);
    const t = await get("/api/tutor");
    expect(t.who).toBe("Tutor 2, through OpenRouter on Sail Research");
  });

  test("a provider outside Lära's list is refused with a plain reason, and nothing changes", async () => {
    const res = await put({ read: { route: "openrouter", model: "vendor/reader-3", providers: ["deepinfra"] } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "provider-not-allowed", message: "Model calls go only to wafer, sail-research and together. deepinfra is not allowed." });
    expect(((await get("/api/config")).reader as { model: string }).model).toBe("vendor/reader-2");
  });

  test("a device that keeps its own choice is answered with it; the others keep the shared one", async () => {
    const mine = { "x-lara-models": JSON.stringify({ read: { route: "claude-code", model: "haiku" }, tutor: { route: "openrouter", model: "vendor/mine", providers: ["together"] } }) };
    const own = (await (await fetch(base + "/api/config", { headers: mine })).json()) as { reader: unknown };
    expect(own.reader).toEqual({ ready: true, kind: "claude-code", model: "haiku", providers: [], perRead: { kind: "subscription" } });
    const who = ((await (await fetch(base + "/api/tutor", { headers: mine })).json()) as { who: string }).who;
    expect(who).toBe("Mine, through OpenRouter on Together");
    expect(((await get("/api/config")).reader as { model: string }).model).toBe("vendor/reader-2");
  });

  test("a reading asked by that device goes to its own model and providers", async () => {
    asked.length = 0;
    const mine = { "x-lara-models": JSON.stringify({ read: { route: "openrouter", model: "vendor/device-model", providers: ["together"] } }) };
    const read = { page: "p1", strokeIds: ["s1"], image: { mediaType: "image/png", data: "iVBORw0KGgo=" }, box: { x: 0, y: 0, w: 10, h: 10 } };
    const res = await fetch(base + "/api/read", { method: "POST", headers: { "content-type": "application/json", origin: base, ...mine }, body: JSON.stringify(read) });
    expect(res.status).toBe(502);
    expect(asked[0]).toEqual({ model: "vendor/device-model", provider: { order: ["together"], only: ["together"], allow_fallbacks: false } });
  });

  test("a device's choice naming a provider outside the list is not used", async () => {
    const bad = { "x-lara-models": JSON.stringify({ read: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } }) };
    const answer = (await (await fetch(base + "/api/config", { headers: bad })).json()) as { reader: { model: string } };
    expect(answer.reader.model).toBe("vendor/reader-2");
  });

  test("inside ro, whose bridge drops every other header, the same choice comes as the lara-models query field", async () => {
    const field = (v: unknown): string => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
    const mine = field({ read: { route: "claude-code", model: "haiku" }, tutor: { route: "openrouter", model: "vendor/mine", providers: ["together"] } });
    const own = (await (await fetch(base + "/api/config?lara-models=" + mine)).json()) as { reader: unknown };
    expect(own.reader).toEqual({ ready: true, kind: "claude-code", model: "haiku", providers: [], perRead: { kind: "subscription" } });
    const who = ((await (await fetch(base + "/api/tutor?lara-models=" + mine)).json()) as { who: string }).who;
    expect(who).toBe("Mine, through OpenRouter on Together");
    // The header wins over the field.
    const header = { "x-lara-models": JSON.stringify({ read: { route: "openrouter", model: "vendor/from-header", providers: ["together"] } }) };
    expect((((await (await fetch(base + "/api/config?lara-models=" + mine, { headers: header })).json()) as { reader: { model: string } }).reader.model)).toBe("vendor/from-header");
    // Checked the same way: a provider outside the list, a field that is not base64url, or not JSON, is not used.
    for (const bad of [field({ read: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } }), "not*base64", field("{") + "!", Buffer.from("{nope", "utf8").toString("base64url"), "A".repeat(6000)]) {
      const answer = (await (await fetch(base + "/api/config?lara-models=" + encodeURIComponent(bad))).json()) as { reader: { model: string } };
      expect({ bad: bad.slice(0, 20), model: answer.reader.model }).toEqual({ bad: bad.slice(0, 20), model: "vendor/reader-2" });
    }
    // Every other device keeps the shared choice.
    expect(((await get("/api/config")).reader as { model: string }).model).toBe("vendor/reader-2");
  });

  test("a write from another origin is refused", async () => {
    const res = await fetch(base + "/api/models", { method: "PUT", headers: { "content-type": "application/json", origin: "https://elsewhere.example" }, body: JSON.stringify({ patch: { fix: { model: "none" } } }) });
    expect(res.status).toBe(403);
  });
});
