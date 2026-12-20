import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";

import { join } from "node:path";
import { readLedger } from "./budget.ts";
import { createVoiceEngine } from "./engine.ts";
import type { Joiner } from "./join.ts";
import { accessCheck, createNarrationApi, type NarrationApiOptions } from "./narration-api.ts";
import { audioResponse, envWith, fakeFetch, fakeMacRunner, fixedClock } from "./testing/fakes.ts";

afterAll(removeTempDirs);

const HOST = "127.0.0.1:4556";
const SECRET = "sk-or-not-a-real-key-0123";
const SCENES = [{ title: "Unit circle", sentences: ["Here is the unit circle.", "A point travels around it."] }];
const KOKORO = "openrouter:hexgrad/kokoro-82m:af_heart";

async function setup(env: Record<string, string> = { OPENROUTER_API_KEY: SECRET }, capUsd = 1, extra: Partial<NarrationApiOptions> = {}) {
  const dir = await tempDir("rost-api-");
  const fetch = fakeFetch(() => audioResponse());
  const base = await createVoiceEngine({ macVoices: true, run: fakeMacRunner({ seconds: 1.5 }), fetch, env: envWith(env), clock: fixedClock, dir, runId: "t", capUsd });
  const joined: string[] = [];
  const joiner: Joiner = async (parts, format) => {
    joined.push(format);
    return { audio: new Uint8Array([parts.length, 7]), mediaType: "audio/mpeg", seconds: 1.5 * parts.length, partSeconds: parts.map(() => 1.5) };
  };
  const engine = { ...base, join: joiner };
  let n = 0;
  const options: NarrationApiOptions = {
    engine,
    dataDir: dir,
    check: accessCheck({ host: "127.0.0.1", port: 4556 }),
    clock: fixedClock,
    scenes: SCENES,
    newId: () => `n-test-000${(n += 1)}`,
    ...extra,
  };
  return { dir, fetch, engine, options, joined, api: createNarrationApi(options) };
}

const get = (path: string, host = HOST) => new Request(`http://${host}${path}`, { headers: { host } });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://${HOST}${path}`, { method: "POST", headers: { host: HOST, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function call(api: (r: Request) => Promise<Response | null>, request: Request): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await api(request);
  if (r === null) throw new Error("not handled");
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function finished(api: (r: Request) => Promise<Response | null>, id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 200; i += 1) {
    const { body } = await call(api, get(`/api/narration/${id}`));
    if (body.state !== "making") return body;
    await new Promise((r) => setTimeout(r, 0));
  }
  throw new Error("never finished");
}

test("other paths fall through; a wrong Host or Origin is refused", async () => {
  const { api } = await setup();
  expect(await api(get("/"))).toBe(null);
  expect(await api(get("/make"))).toBe(null);
  expect((await call(api, get("/api/voices", "evil.example:4556"))).status).toBe(421);
  expect((await call(api, post("/api/narration/plan", { scene: 0 }, { origin: "http://evil.example" }))).status).toBe(403);
  expect((await call(api, post("/api/narration/plan", { scene: 0 }, { origin: `http://${HOST}` }))).status).toBe(200);
});

test("voices: keys by name only, today's spend and the cap, and the scenes", async () => {
  const { api } = await setup();
  const r = await api(get("/api/voices"));
  const text = await (r as Response).text();
  expect(text).not.toContain(SECRET);
  const body = JSON.parse(text) as { keys: unknown; capUsd: number; spentTodayUsd: number; scenes: unknown[] };
  expect(body.keys).toEqual([
    { variable: "OPENAI_API_KEY", set: false },
    { variable: "OPENROUTER_API_KEY", set: true },
  ]);
  expect([body.capUsd, body.spentTodayUsd, body.scenes.length]).toEqual([1, 0, 1]);
  expect((body as { chosen?: unknown }).chosen).toBe(null);
});

test("voices: names the voice chosen on the chooser, so the make page shows it first", async () => {
  const { api } = await setup(undefined, 1, { chosenVoice: async () => "openrouter:hexgrad/kokoro-82m:af_heart" });
  const body = JSON.parse(await ((await api(get("/api/voices"))) as Response).text()) as { chosen: unknown; recommended: string[] };
  expect(body.chosen).toBe("openrouter:hexgrad/kokoro-82m:af_heart");
  // The reader's ranked voices, for the make page to show first; never more than the page shows on open.
  expect(body.recommended[0]).toBe("openrouter:hexgrad/kokoro-82m:af_heart");
  expect(body.recommended.length).toBeGreaterThan(0);
  expect(body.recommended.length).toBeLessThanOrEqual(9);
});

test("a Mac voice is made without a confirm: progress per sentence, a joined file served as a clip, and a receipt", async () => {
  const { api, fetch, options } = await setup({});
  const started = await call(api, post("/api/narration/make", { scene: 0, voice: "mac:Samantha" }));
  expect(started.status).toBe(202);
  const job = await finished(api, started.body.id as string);
  expect(job.state).toBe("done");
  expect((job.progress as unknown[]).length).toBe(2);
  const made = job.made as { narration: { audio: { src: string; marks: unknown[] } }; receipt: Record<string, unknown> };
  expect(made.receipt).toMatchObject({ clipsMade: 2, clipsReused: 0, chargedUsd: 0, chargedBasis: "free", secondsOfAudio: 3 });
  expect(made.narration.audio.marks.length).toBe(2);
  const clip = await api(get(`/api/narration/clip/${made.narration.audio.src}`));
  expect([clip?.status, clip?.headers.get("content-type")]).toEqual([200, "audio/mp4"]);
  expect((await call(api, get("/api/narration/clip/../ledger.jsonl"))).status).toBe(404);
  expect(fetch.requests.length).toBe(0);
  // A server started again reads the narration from disk.
  const again = createNarrationApi(options);
  expect((await call(again, get(`/api/narration/${started.body.id as string}`))).body).toMatchObject({ state: "done" });
});

test("a clip answers a byte range with 206, as iOS's player asks for it, and HEAD gives its length", async () => {
  const { api } = await setup({});
  const sample = await call(api, post("/api/narration/sample", { voice: "mac:Samantha", text: "Hello there." }));
  expect(sample.status).toBe(200);
  const path = sample.body.audio as string;
  const whole = await api(get(path));
  const length = (await whole?.arrayBuffer())?.byteLength ?? 0;
  expect(length).toBeGreaterThan(2);
  expect([whole?.status, whole?.headers.get("accept-ranges"), whole?.headers.get("content-length")]).toEqual([200, "bytes", String(length)]);
  const part = await api(new Request(`http://${HOST}${path}`, { headers: { host: HOST, range: "bytes=0-1" } }));
  expect([part?.status, part?.headers.get("content-range"), part?.headers.get("content-length"), part?.headers.get("x-content-type-options")]).toEqual([206, `bytes 0-1/${length}`, "2", "nosniff"]);
  expect((await part?.arrayBuffer())?.byteLength).toBe(2);
  const past = await api(new Request(`http://${HOST}${path}`, { headers: { host: HOST, range: `bytes=${length}-` } }));
  expect([past?.status, past?.headers.get("content-range")]).toEqual([416, `bytes */${length}`]);
  const head = await api(new Request(`http://${HOST}${path}`, { method: "HEAD", headers: { host: HOST } }));
  expect([head?.status, head?.headers.get("content-length")]).toEqual([200, String(length)]);
});

test("a paid voice needs the estimate it was shown; a second make reuses every clip and sends nothing", async () => {
  const { api, fetch, dir } = await setup();
  const plan = await call(api, post("/api/narration/plan", { scene: 0 }));
  const row = (plan.body.rows as { voice: string; estimateUsd: number }[]).find((r) => r.voice === KOKORO);
  const est = row?.estimateUsd ?? -1;
  expect(est).toBeGreaterThan(0);
  expect((await call(api, post("/api/narration/make", { scene: 0, voice: KOKORO }))).body).toMatchObject({ reason: "needs-confirm", estimateUsd: est });
  const changed = await call(api, post("/api/narration/make", { scene: 0, voice: KOKORO, confirm: { estimateUsd: est + 0.01 } }));
  expect([changed.status, changed.body.reason]).toEqual([409, "estimate-changed"]);
  expect(fetch.requests.length).toBe(0);

  const ok = await call(api, post("/api/narration/make", { scene: 0, voice: KOKORO, confirm: { estimateUsd: est } }));
  expect(ok.status).toBe(202);
  const job = await finished(api, ok.body.id as string);
  expect(job.made).toMatchObject({ receipt: { clipsMade: 2, clipsReused: 0, chargedBasis: "estimate", estimateShownUsd: est } });
  expect(fetch.requests.length).toBe(2);
  const ledger = await readLedger(join(dir, "ledger.jsonl"));
  expect(ledger.length).toBe(2);

  // Now cached: the plan says so, the estimate is 0, and confirming 0 makes it again from the cache.
  const replan = await call(api, post("/api/narration/plan", { scene: 0 }));
  const cached = (replan.body.rows as { voice: string; estimateUsd: number; cachedSentences: number }[]).find((r) => r.voice === KOKORO);
  expect([cached?.estimateUsd, cached?.cachedSentences]).toEqual([0, 2]);
  const stale = await call(api, post("/api/narration/make", { scene: 0, voice: KOKORO, confirm: { estimateUsd: est } }));
  expect(stale.body.reason).toBe("estimate-changed");
  const again = await call(api, post("/api/narration/make", { scene: 0, voice: KOKORO, confirm: { estimateUsd: 0 } }));
  const job2 = await finished(api, again.body.id as string);
  expect(job2.made).toMatchObject({ receipt: { clipsMade: 0, clipsReused: 2, chargedUsd: 0 } });
  expect(fetch.requests.length).toBe(2);
});

test("refused before any call: a missing key, by its name, and a make that would pass the day's cap", async () => {
  const noKey = await setup({});
  const r = await call(noKey.api, post("/api/narration/make", { scene: 0, voice: "openai:tts-1:nova", confirm: { estimateUsd: 0.0008 } }));
  expect([r.status, r.body.reason, r.body.variable]).toEqual([400, "missing-key", "OPENAI_API_KEY"]);
  const capped = await setup({ OPENROUTER_API_KEY: SECRET }, 0);
  const plan = await call(capped.api, post("/api/narration/plan", { sentences: ["One sentence."] }));
  const est = (plan.body.rows as { voice: string; estimateUsd: number }[]).find((x) => x.voice === KOKORO)?.estimateUsd;
  const c = await call(capped.api, post("/api/narration/make", { sentences: ["One sentence."], voice: KOKORO, confirm: { estimateUsd: est } }));
  expect([c.status, c.body.reason]).toEqual([402, "cap"]);
  expect(capped.fetch.requests.length + noKey.fetch.requests.length).toBe(0);
});

test("a paid sample follows the same confirm rule; a Mac sample is free", async () => {
  const { api, fetch } = await setup();
  expect((await call(api, post("/api/narration/sample", { voice: KOKORO, text: "Hello." }))).body.reason).toBe("needs-confirm");
  const ok = await call(api, post("/api/narration/sample", { voice: KOKORO, text: "Hello.", confirm: { estimateUsd: 0.0001 } }));
  expect(ok.status).toBe(200);
  expect(ok.body.audio).toMatch(/^\/api\/narration\/clip\/[0-9a-f]{64}\.mp3$/);
  expect(fetch.requests.length).toBe(1);
  expect((await call(api, post("/api/narration/sample", { voice: "mac:Samantha", text: "Hello." }))).status).toBe(200);
  expect((await call(api, post("/api/narration/sample", { voice: "mac:Samantha", text: "x".repeat(301) }))).status).toBe(400);
});

test("prices are refreshed only through the injected get; a changed price changes the estimate a make must carry", async () => {
  const off = await setup();
  expect((await call(off.api, post("/api/prices/refresh", {}))).status).toBe(404);
  const asked: string[] = [];
  const { api } = await setup(undefined, 1, {
    get: async (url) => {
      asked.push(url);
      return Response.json({ data: [{ id: "hexgrad/kokoro-82m", pricing: { input_characters: "0.00001" } }] });
    },
  });
  const before = await call(api, post("/api/narration/plan", { scene: 0 }));
  const est = (before.body.rows as { voice: string; estimateUsd: number }[]).find((r) => r.voice === KOKORO)?.estimateUsd;
  const refreshed = await call(api, post("/api/prices/refresh", {}));
  expect(refreshed.body.updated).toEqual(["hexgrad/kokoro-82m"]);
  expect(asked.length).toBe(1);
  const r = await call(api, post("/api/narration/make", { scene: 0, voice: KOKORO, confirm: { estimateUsd: est } }));
  expect(r.body.reason).toBe("estimate-changed");
});

test("bad bodies are refused plainly", async () => {
  const { api } = await setup();
  expect((await call(api, post("/api/narration/plan", { scene: 9 }))).status).toBe(400);
  expect((await call(api, post("/api/narration/plan", { sentences: [] }))).status).toBe(400);
  expect((await call(api, post("/api/narration/plan", { scene: 0, speed: 9 }))).status).toBe(400);
  const r = await api(new Request(`http://${HOST}/api/narration/plan`, { method: "POST", headers: { host: HOST, "content-type": "text/plain" }, body: "x" }));
  expect(r?.status).toBe(415);
  expect((await call(api, get("/api/narration/not-an-id-$"))).status).toBe(404);
});

test("a paid voice is sent the spoken words of a caption's mathematics, in a sample and in a make, at the price shown", async () => {
  const { api, fetch } = await setup();
  const captions = ["Here is the graph of $y = x^2$."];
  const plan = await call(api, post("/api/narration/plan", { sentences: captions }));
  expect(plan.body.spoken).toEqual(["Here is the graph of y equals x squared."]);
  const est = ((plan.body.rows as { voice: string; estimateUsd: number }[]).find((r) => r.voice === KOKORO) as { estimateUsd: number }).estimateUsd;
  const started = await call(api, post("/api/narration/make", { sentences: captions, voice: KOKORO, confirm: { estimateUsd: est } }));
  expect(started.status).toBe(202);
  const job = await finished(api, started.body.id as string);
  expect(job.state).toBe("done");
  const sample = await call(api, post("/api/narration/sample", { voice: KOKORO, text: "The slope is $\\frac{1}{2}$.", confirm: { estimateUsd: 0.0001 } }));
  expect(sample.status).toBe(200);
  const texts = fetch.requests.map((r) => JSON.stringify(r.body));
  expect(texts).toHaveLength(2);
  expect(texts[0]).toContain("y equals x squared");
  expect(texts[1]).toContain("The slope is a half.");
  for (const t of texts) expect(t).not.toMatch(/[$]|\\\\/);
});
