import { expect, test } from "bun:test";
import { emptyStyle, type StyleSheet } from "blicka";
import { jsonlLedger, memoryLedger, type Spawn, type SpawnRequest } from "uttag";
import { openChangeLog } from "./changelog.ts";
import { mathDoor } from "./math.ts";
import { createNotebook } from "./notebook.ts";
import { createPageStore } from "./pages.ts";
import { makeReader, type Reader, type ReaderKind, spent, todayLedger } from "./reader.ts";
import { createReadingStore } from "./readings.ts";
import { counterIds, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const KEY = "sk-or-test-key-never-shown";
const REPLY_BLOCKS = [{ kind: "math", text: null, latex: "2+z=4", label: null, box: null, doubt: 0, doubts: [], why: null }];

/** A fake OpenRouter: answers every call with the given text, and records what it was sent. */
function fakeOpenRouter(content: string, cost = 0.001) {
  const sent: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, auth: new Headers(init.headers).get("authorization"), body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify({ model: "vendor/reader-1", choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20, cost } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, sent };
}

async function setup(options: { env?: Record<string, string>; content?: string; readModel?: string | null; maxUsdPerDay?: number; mathFetch?: (url: string, init: RequestInit) => Promise<Response>; kind?: ReaderKind; spawn?: Spawn } = {}) {
  const env = options.env ?? { OPENROUTER_API_KEY: KEY };
  let clock = Date.UTC(2026, 5, 1, 12);
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const newId = counterIds();
  const lines: string[] = [];
  const inner = memoryLedger();
  const ledger = todayLedger({ ledger: inner, now: () => clock, dayOf: (ms) => String(Math.floor(ms / 86_400_000)) });
  const openRouter = fakeOpenRouter(options.content ?? JSON.stringify({ blocks: REPLY_BLOCKS }));
  const reader: Reader = makeReader({
    ...(options.kind ? { kind: options.kind } : {}),
    ...(options.spawn ? { spawn: options.spawn } : {}),
    env: (n) => env[n],
    readModel: options.readModel === undefined ? "vendor/reader-1" : options.readModel,
    providers: ["wafer"],
    maxUsdPerDay: options.maxUsdPerDay ?? 1,
    estimateUsdPerCall: 0.05,
    ledger,
    now: () => clock,
    onLedgerError: () => lines.push("ledger"),
    fetch: openRouter.fetch,
  });
  const aborts: AbortController[] = [];
  const style = memoryTextFile();
  const pages = createPageStore({ log, now: () => clock, newId });
  await pages.ensureFirst();
  const notebook = createNotebook({
    pages,
    readings: createReadingStore({ log, now: () => clock, newId }),
    reader,
    math: mathDoor({
      url: "http://127.0.0.1:8791/",
      env: (n) => env[n],
      fetch: options.mathFetch ?? (async () => new Response('{"sympy":"1","latex":"1"}', { status: 200 })),
      timeout: () => {
        const c = new AbortController();
        aborts.push(c);
        return c.signal;
      },
      now: () => clock,
    }),
    style,
    maxUsdPerDay: options.maxUsdPerDay ?? 1,
    spentToday: async () => spent(await ledger.entries()),
    log: (l) => lines.push(l),
  });
  const get = async (path: string) => {
    const url = new URL("http://127.0.0.1" + path);
    const r = (await notebook.get(url.pathname, url.searchParams))!;
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const post = async (path: string, value: unknown) => {
    const r = (await notebook.post(path, typeof value === "string" ? value : JSON.stringify(value)))!;
    return { status: r.status, text: await r.text() };
  };
  return { get, post, style, lines, openRouter, aborts, inner, reader, tick: (ms: number) => (clock += ms) };
}

const READ = { page: "p1", strokeIds: ["s1", "s2"], image: { mediaType: "image/png", data: "iVBORw0KGgo=" }, box: { x: 10, y: 20, w: 300, h: 80 } };

test("config without a key: the reader is not ready and says why; never a key", async () => {
  const s = await setup({ env: {} });
  const c = await s.get("/api/config");
  expect(c.body).toEqual({
    reader: { ready: false, kind: "openrouter", why: "OPENROUTER_API_KEY is not set in the server's environment" },
    math: { ready: false, why: "FUNDERA_SECRET is not set in the server's environment" },
    limits: { maxUsdPerDay: 1, spentUsdToday: 0 },
  });
  const r = await s.post("/api/read", READ);
  expect(r.status).toBe(503);
  expect(JSON.parse(r.text).error).toBe("no-reader");
});

test("config with a key but no model: not ready, no model invented", async () => {
  const s = await setup({ readModel: null });
  expect((await s.get("/api/config")).body.reader).toEqual({ ready: false, kind: "openrouter", why: "no model is named: start the server with --read-model <OpenRouter model id>" });
});

test("a reading is made, stored and listed; the key goes only in the model call", async () => {
  const s = await setup();
  const c = await s.get("/api/config");
  // OpenRouter's prices are in no table here: one read's price is said to be not known, never made up.
  expect(c.body.reader).toEqual({ ready: true, kind: "openrouter", model: "vendor/reader-1", providers: ["wafer"], perRead: { kind: "unknown" } });
  expect(JSON.stringify(c.body)).not.toContain(KEY);
  const r = await s.post("/api/read", READ);
  expect(r.status).toBe(200);
  const made = JSON.parse(r.text) as { id: string; reading: { blocks: Array<{ latex: string }>; model: string } };
  expect(made.reading.blocks[0]!.latex).toBe("2+z=4");
  expect(s.openRouter.sent[0]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(s.openRouter.sent[0]!.auth).toBe("Bearer " + KEY);
  expect(s.openRouter.sent[0]!.body.provider).toEqual({ order: ["wafer"], only: ["wafer"], allow_fallbacks: false });
  const list = await s.get("/api/readings?page=p1");
  expect(list.body.readings).toEqual([{ id: made.id, page: "p1", strokeIds: ["s1", "s2"], box: READ.box, reading: made.reading, time: Date.UTC(2026, 5, 1, 12) }]);
  expect((await s.get("/api/config")).body.limits).toEqual({ maxUsdPerDay: 1, spentUsdToday: 0.001 });
  expect((await s.get("/api/readings?page=p2")).body.readings).toEqual([]);
});

test("the spending cap answers 402 before any call; a new day starts again", async () => {
  const s = await setup({ maxUsdPerDay: 0.04 });
  const r = await s.post("/api/read", READ);
  expect(r.status).toBe(402);
  expect(JSON.parse(r.text).error).toBe("limit");
  expect(s.openRouter.sent.length).toBe(0);
  const big = await setup({ maxUsdPerDay: 0.06 });
  big.openRouter.sent.length = 0;
  expect((await big.post("/api/read", READ)).status).toBe(200);
  await big.inner.record({ at: Date.UTC(2026, 5, 1, 13), model: "m", inputTokens: 0, outputTokens: 0, costUsd: 0.06, outcome: "ok" });
  expect((await big.post("/api/read", READ)).status).toBe(402);
  big.tick(86_400_000);
  expect((await big.post("/api/read", READ)).status).toBe(200);
});

test("a reader that fails answers 502 with a fixed message, never the model's words", async () => {
  const s = await setup({ content: "SECRET MODEL WORDS not json" });
  const r = await s.post("/api/read", READ);
  expect(r.status).toBe(502);
  expect(JSON.parse(r.text)).toEqual({ error: "reader-failed", message: "the reader could not read this; try again" });
  expect(r.text + s.lines.join("\n")).not.toContain("SECRET MODEL WORDS");
});

test("read refuses bad input with 400", async () => {
  const s = await setup();
  const bad: Array<[string, unknown]> = [
    ["page", { ...READ, page: "Bad Page" }],
    ["media type", { ...READ, image: { mediaType: "image/jpeg", data: "AAAA" } }],
    ["base64", { ...READ, image: { mediaType: "image/png", data: "not base64!" } }],
    ["box", { ...READ, box: { x: 0, y: 0, w: -1, h: 1 } }],
    ["stroke ids", { ...READ, strokeIds: [1] }],
    ["not json", "{"],
  ];
  for (const [name, body] of bad) expect({ name, status: (await s.post("/api/read", body)).status }).toEqual({ name, status: 400 });
});

test("a misread correction teaches the style sheet; my own change does not", async () => {
  const s = await setup();
  const { id } = JSON.parse((await s.post("/api/read", READ)).text) as { id: string };
  const fixed = [{ kind: "math", latex: "2+2=4", doubt: 0, doubts: [] }];
  const misread = await s.post("/api/readings/" + id + "/correct", { blocks: fixed, reason: "misread" });
  expect(misread.status).toBe(200);
  expect(JSON.parse(misread.text).reading.corrected).toEqual({ blocks: fixed });
  expect(s.style.writes).toBe(1);
  const sheet = JSON.parse(s.style.text!) as StyleSheet;
  expect(sheet.corrections.map((c) => [c.read, c.was])).toEqual([["z", "2"]]);

  // The person then changes their own result: kept, but it teaches nothing.
  const mineBlocks = [{ kind: "math", latex: "2+2=5", doubt: 0, doubts: [] }];
  const mine = await s.post("/api/readings/" + id + "/correct", { blocks: mineBlocks, reason: "my-change" });
  expect(mine.status).toBe(200);
  expect(s.style.writes).toBe(1);
  expect(JSON.parse(s.style.text!)).toEqual(sheet);
  const list = (await s.get("/api/readings?page=p1")).body.readings as Array<{ corrected: unknown }>;
  expect(list[0]!.corrected).toEqual({ blocks: mineBlocks });

  // The style sheet goes to the model with the next reading.
  await s.post("/api/read", READ);
  const before = JSON.stringify(s.openRouter.sent[0]!.body);
  const after = JSON.stringify(s.openRouter.sent.at(-1)!.body);
  expect(before).not.toContain('\\"z\\"');
  expect(after).toContain('\\"z\\"');

  expect((await s.post("/api/readings/nope/correct", { blocks: fixed, reason: "misread" })).status).toBe(404);
  expect((await s.post("/api/readings/" + id + "/correct", { blocks: fixed, reason: "other" })).status).toBe(400);
  expect((await s.post("/api/readings/" + id + "/correct", { blocks: [{ kind: "poem", doubt: 0, doubts: [] }], reason: "misread" })).status).toBe(400);
});

test("a style sheet that does not read is not overwritten by a lesson", async () => {
  const s = await setup();
  s.style.text = "{broken";
  const { id } = JSON.parse((await s.post("/api/read", READ)).text) as { id: string };
  expect((await s.post("/api/readings/" + id + "/correct", { blocks: [{ kind: "math", latex: "2+2=4", doubt: 0, doubts: [] }], reason: "misread" })).status).toBe(200);
  expect(s.style.text).toBe("{broken");
  expect(emptyStyle().corrections).toEqual([]);
});

test("pages: list, make, rename", async () => {
  const s = await setup();
  const made = await s.post("/api/pages", { title: "Algebra" });
  const page = JSON.parse(made.text).page as { id: string };
  expect((await s.post("/api/pages/" + page.id + "/rename", { title: "Algebra 2" })).status).toBe(200);
  expect((await s.post("/api/pages/zzz/rename", { title: "x" })).status).toBe(404);
  expect((await s.post("/api/pages/" + page.id + "/rename", {})).status).toBe(400);
  const list = (await s.get("/api/pages")).body.pages as Array<{ id: string; title: string }>;
  expect(list.map((p) => p.title).sort()).toEqual(["Algebra 2", "Page 1"]);
});

test("the math door: listed ops only, the secret in a header, 503 when absent or silent", async () => {
  const seen: Array<{ url: string; secret: string | null; body: string }> = [];
  let mode: "answer" | "hang" | "refuse" = "answer";
  const s = await setup({
    env: { FUNDERA_SECRET: "f".repeat(40) },
    mathFetch: (url, init) => {
      seen.push({ url, secret: new Headers(init.headers).get("x-fundera-secret"), body: String(init.body) });
      if (mode === "refuse") return Promise.resolve(new Response('{"error":"secret"}', { status: 401 }));
      if (mode === "answer") return Promise.resolve(new Response('{"verdict":"equal"}', { status: 200 }));
      return new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    },
  });
  const ok = await s.post("/api/math/equal", { a: "x", b: "x" });
  expect(ok).toEqual({ status: 200, text: '{"verdict":"equal"}' });
  expect(seen[0]).toEqual({ url: "http://127.0.0.1:8791/equal", secret: "f".repeat(40), body: '{"a":"x","b":"x"}' });
  expect((await s.post("/api/math/plot-data", {})).status).toBe(404);
  expect((await s.post("/api/math/lean/check", {})).status).toBe(404);
  expect((await s.post("/api/math/simplify", "x".repeat(256 * 1024 + 1))).status).toBe(413);
  mode = "hang";
  const pending = s.post("/api/math/simplify", { expr: "x" });
  await Promise.resolve();
  s.aborts.at(-1)!.abort();
  const silent = await pending;
  expect(silent.status).toBe(503);
  expect(JSON.parse(silent.text).error).toBe("no-math");
  mode = "refuse";
  expect((await s.post("/api/math/simplify", { expr: "x" })).status).toBe(503);
  expect((await s.get("/api/config")).body.math).toEqual({ ready: false, why: "the math service refused this server; check FUNDERA_SECRET" });
  mode = "answer";
  s.tick(30_000);
  expect((await s.get("/api/config")).body.math).toEqual({ ready: true });
  expect(seen.at(-1)!.url).toBe("http://127.0.0.1:8791/health");

  const none = await setup({ env: {} });
  const r = await none.post("/api/math/simplify", { expr: "x" });
  expect(r.status).toBe(503);
  expect(JSON.parse(r.text).error).toBe("no-math");
});

test("a picture too large to read answers 413 too-large, before any model call", async () => {
  const s = await setup();
  const big = await s.post("/api/read", { ...READ, image: { mediaType: "image/png", data: "A".repeat(8 * 1024 * 1024 + 4) } });
  expect(big.status).toBe(413);
  expect(JSON.parse(big.text).error).toBe("too-large");
  expect(s.openRouter.sent.length).toBe(0);
});

test("check-steps answers only each pair's verdict: no reason or counterexample reaches the page", async () => {
  const full = {
    pairs: [{ from: 0, to: 1, verdict: "not-equal", method: "symbolic", reason: "x = -2 solves only the earlier equation", counterexample: { point: { x: "-2" } } }],
    all_follow: false,
    first_failure: 1,
  };
  let reply = new Response(JSON.stringify(full), { status: 200 });
  const s = await setup({ env: { FUNDERA_SECRET: "f".repeat(40) }, mathFetch: async () => reply });
  const r = await s.post("/api/math/check-steps", { steps: ["x^2 = 4", "x = 2"], syntax: "latex" });
  expect(r).toEqual({ status: 200, text: JSON.stringify({ pairs: [{ from: 0, to: 1, verdict: "not-equal" }] }) });
  reply = new Response("not json", { status: 200 });
  expect(JSON.parse((await s.post("/api/math/check-steps", { steps: [] })).text).error).toBe("no-math");
  reply = new Response('{"error":"bad step"}', { status: 422 });
  expect((await s.post("/api/math/check-steps", { steps: [] })).status).toBe(422);
  // Whatever the status, a body the service sends is never passed on: only a fixed one.
  const leaky = JSON.stringify({ detail: "the right line is x = -2", pairs: [{ from: 0, to: 1, verdict: "not-equal", reason: "x = -2" }] });
  for (const [status, want, error] of [[400, 422, "bad-steps"], [413, 422, "bad-steps"], [422, 422, "bad-steps"], [404, 503, "no-math"], [500, 503, "no-math"], [502, 503, "no-math"], [201, 503, "no-math"]] as const) {
    reply = new Response(leaky, { status });
    const got = await s.post("/api/math/check-steps", { steps: ["x^2 = 4", "x = 2"], syntax: "latex" });
    expect({ status, got: got.status, error: JSON.parse(got.text).error, leaks: got.text.includes("x = -2") }).toEqual({ status, got: want, error, leaks: false });
  }
});

/** A fake claude program: answers each run with a stream-json result giving the blocks and a reported cost. */
function fakeClaude(costUsd: number) {
  const runs: SpawnRequest[] = [];
  const spawn: Spawn = async (request) => {
    runs.push(request);
    const result = { type: "result", subtype: "success", is_error: false, result: "", structured_output: { blocks: REPLY_BLOCKS }, total_cost_usd: costUsd, usage: { input_tokens: 10, output_tokens: 5 }, modelUsage: { "claude-haiku": { provider: "firstParty" } } };
    const lines = [{ type: "assistant", message: { model: "claude-haiku", content: [] } }, result].map((l) => JSON.stringify(l)).join("\n");
    return { exitCode: 0, stdout: lines + "\n", stderr: "" };
  };
  return { spawn, runs };
}

test("--reader claude-code: ready with no key, in safe-mode with no tools, haiku by default, and /api/config says so", async () => {
  const claude = fakeClaude(0.002);
  const s = await setup({ env: {}, kind: "claude-code", readModel: null, spawn: claude.spawn });
  expect((await s.get("/api/config")).body.reader).toEqual({ ready: true, kind: "claude-code", model: "haiku", providers: [], perRead: { kind: "subscription" } });
  const r = await s.post("/api/read", READ);
  expect(r.status).toBe(200);
  expect((JSON.parse(r.text) as { reading: { blocks: Array<{ latex: string }> } }).reading.blocks[0]!.latex).toBe("2+z=4");
  expect(s.openRouter.sent.length).toBe(0);
  const args = claude.runs[0]!.args;
  expect(claude.runs[0]!.cmd).toBe("claude");
  expect(args).toContain("--safe-mode");
  expect(args.slice(args.indexOf("--tools"), args.indexOf("--tools") + 2)).toEqual(["--tools", ""]);
  expect(args.slice(args.indexOf("--model"), args.indexOf("--model") + 2)).toEqual(["--model", "haiku"]);
  // The reported cost is what the ledger counts.
  expect((await s.get("/api/config")).body.limits).toEqual({ maxUsdPerDay: 1, spentUsdToday: 0.002 });
  const named = await setup({ env: {}, kind: "claude-code", readModel: "sonnet", spawn: fakeClaude(0).spawn });
  expect(((await named.get("/api/config")).body.reader as { model: string }).model).toBe("sonnet");
});

test("--reader claude-code keeps the spending cap, by the cost the program reports", async () => {
  const claude = fakeClaude(0.98);
  const s = await setup({ env: {}, kind: "claude-code", readModel: null, spawn: claude.spawn, maxUsdPerDay: 1 });
  expect((await s.post("/api/read", READ)).status).toBe(200);
  // 0.98 spent and a 0.05 estimate pass the 1 dollar cap, so the next read is refused unsent.
  const refused = await s.post("/api/read", READ);
  expect(refused.status).toBe(402);
  expect(JSON.parse(refused.text).error).toBe("limit");
  expect(claude.runs.length).toBe(1);
});

test("today's ledger keeps the file's key, so its reservations are shared with every other ledger over that file", () => {
  const inner = jsonlLedger({ path: "/data/ledger.jsonl", file: { append: async () => {}, read: async () => null } });
  expect(todayLedger({ ledger: inner, now: () => 0 }).key).toBe(inner.key!);
  expect(todayLedger({ ledger: memoryLedger(), now: () => 0 }).key).toBeUndefined();
});
