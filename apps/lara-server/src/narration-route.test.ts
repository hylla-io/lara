import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createVoiceEngine } from "lara-rost";
import { audioResponse, envWith, fakeFetch, fakeMacRunner, fixedClock } from "../../lara-rost/src/testing/fakes.ts";
import {
  API_EXPLAINER_CHOOSE,
  API_EXPLAINER_VOICE,
  API_EXPLAINER_VOICES,
  CAPTIONS_GO,
  createNarrationRoute,
  DEFAULT_VOICE,
  isNarrationPath,
  NOT_SET_UP,
  priceWords,
} from "./narration-route.ts";

const KEY = { OPENROUTER_API_KEY: "sk-or-not-a-real-key-0123" };
const SENTENCES = ["Here is the unit circle.", "A point travels around it."];
const EMMA = "openrouter:hexgrad/kokoro-82m:bf_emma";
const ALBERT = "mac:Albert";

async function setup(env: Record<string, string> = KEY, dir?: string) {
  const folder = dir ?? (await mkdtemp(join(tmpdir(), "lara-narration-")));
  const fetch = fakeFetch(() => audioResponse());
  const run = fakeMacRunner({ seconds: 1.5 });
  let made = 0;
  let n = 0;
  const route = createNarrationRoute({
    dir: folder,
    env: envWith(env),
    clock: fixedClock,
    log: () => undefined,
    newId: () => "n-test-" + String((n += 1)).padStart(4, "0") + "-" + Math.random().toString(16).slice(2, 6),
    engine: async () => {
      made += 1;
      return createVoiceEngine({ run, fetch, env: envWith(env), clock: fixedClock, dir: folder, runId: "t", capUsd: 1 });
    },
  });
  const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const init: RequestInit = body === undefined ? { headers } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) };
    const r = await route(new Request("http://127.0.0.1" + path, init));
    return { status: r.status, response: r, body: r.headers.get("content-type")?.startsWith("application/json") ? ((await r.json()) as any) : null };
  };
  return { dir: folder, fetch, run, route, call, engines: () => made };
}

async function makeIt(t: Awaited<ReturnType<typeof setup>>, voice = DEFAULT_VOICE) {
  const state = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
  const started = await t.call("/api/narration/make", { voice, sentences: SENTENCES, confirm: { estimateUsd: state.body.estimateUsd } });
  expect(started.status).toBe(202);
  for (let i = 0; i < 200; i += 1) {
    const job = await t.call("/api/narration/" + started.body.id);
    if (job.body.state !== "making") return job.body;
    await Bun.sleep(1);
  }
  throw new Error("never finished");
}

describe("narration route", () => {
  test("prices read as the page writes them", () => {
    expect(priceWords(0)).toBe("free");
    expect(priceWords(0.0012)).toBe("$0.0012");
    expect(priceWords(0.001)).toBe("$0.001");
    expect(priceWords(2)).toBe("$2.00");
  });

  test("names its paths and nothing else", () => {
    for (const p of ["/api/explainer-voice", "/api/explainer-voice/voices", "/api/voices", "/api/narration/make", "/api/narration/clip/x.mp3", "/api/prices/refresh"]) expect(isNarrationPath(p)).toBe(true);
    for (const p of ["/api/tutor", "/api/explainers", "/paj.html", "/api/course"]) expect(isNarrationPath(p)).toBe(false);
  });

  test("without the key it says voice is not set up, runs nothing and sends nothing", async () => {
    const t = await setup({});
    const { status, body } = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(status).toBe(200);
    expect(body).toEqual({ setUp: false, voice: { id: DEFAULT_VOICE, name: "af_heart" }, message: NOT_SET_UP });
    expect(t.run.calls).toHaveLength(0);
    expect(t.fetch.requests).toHaveLength(0);
    expect(t.engines()).toBe(0);
    expect((await t.call(API_EXPLAINER_CHOOSE, { voice: EMMA })).status).toBe(409);
  });

  test("with the key: his voice, its price for these sentences, and where the captions go", async () => {
    const t = await setup();
    const { body } = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(body.setUp).toBe(true);
    expect(body.voice).toEqual({ id: DEFAULT_VOICE, name: "af_heart" });
    expect(body.narration).toBe(null);
    expect(body.estimateUsd).toBeGreaterThan(0);
    expect(body.estimateUsd).toBeLessThan(0.01);
    expect(body.where).toBe("The captions are sent to OpenRouter, which passes them only to Together.");
    expect(t.fetch.requests).toHaveLength(0);
  });

  test("a made narration is found, served with byte ranges, and remembered by a new server", async () => {
    const t = await setup();
    const job = await makeIt(t);
    expect(job.state).toBe("done");
    expect(t.fetch.requests).toHaveLength(SENTENCES.length);
    const { body } = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(body.setUp).toBe(true);
    expect(body.narration.id).toBe(job.id);
    expect(body.narration.clips.map((c: { text: string }) => c.text)).toEqual(SENTENCES);
    expect(body.estimateUsd).toBe(0);
    const clip = await t.call("/api/narration/clip/" + body.narration.audio.src, undefined, { range: "bytes=0-1" });
    expect(clip.status).toBe(206);
    expect(clip.response.headers.get("content-range")).toMatch(/^bytes 0-1\//);

    // Another server on the same folder, now without the key: the made narration still plays.
    const later = await setup({}, t.dir);
    const again = await later.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(again.body.narration.id).toBe(job.id);
    // Other sentences have no narration.
    const other = await t.call(API_EXPLAINER_VOICE, { sentences: ["Something else."] });
    expect(other.body.narration).toBe(null);
  });

  test("voices: his first, the rest usable now, each priced; chips count the others", async () => {
    const t = await setup();
    const { body } = await t.call(API_EXPLAINER_VOICES, { sentences: SENTENCES });
    expect(body.chosen).toBe(DEFAULT_VOICE);
    expect(body.rows[0].voice).toBe(DEFAULT_VOICE);
    expect(body.rows[0].sceneUsd).toBeGreaterThan(0);
    expect(body.rows[0].sampleUsd).toBeGreaterThan(0);
    const ids = body.rows.map((r: { voice: string }) => r.voice);
    expect(new Set(ids).size).toBe(ids.length);
    // OpenAI's voices need a key that is not set: they are not offered.
    expect(ids.some((v: string) => v.startsWith("openai:"))).toBe(false);
    expect(ids).toContain(ALBERT);
    expect(body.rows.find((r: { voice: string }) => r.voice === ALBERT).sceneUsd).toBe(0);
    const all = body.chips.find((c: { key: string }) => c.key === "all");
    expect(all.count).toBe(body.rows.length - 1);
    expect(body.chips[0].key).toBe("rec");
    expect(body.chips.every((c: { count: number }) => c.count > 0)).toBe(true);
    expect(body.sampleText.length).toBeGreaterThan(10);
  });

  test("choose keeps the voice where lara-rost reads it; the next answer is for that voice", async () => {
    const t = await setup();
    await makeIt(t);
    const chosen = await t.call(API_EXPLAINER_CHOOSE, { voice: EMMA });
    expect(chosen.body).toEqual({ voice: { id: EMMA, name: "bf_emma" } });
    const kept = JSON.parse(await readFile(join(t.dir, "voice.json"), "utf8"));
    expect(kept.voice).toBe(EMMA);
    expect(kept.speed).toBe(1);
    const { body } = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(body.voice.name).toBe("bf_emma");
    expect(body.narration).toBe(null);
    // Back to af_heart: its narration is there again.
    await t.call(API_EXPLAINER_CHOOSE, { voice: DEFAULT_VOICE });
    expect((await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES })).body.narration).not.toBe(null);
    // A Mac voice needs no key and sends nothing.
    await t.call(API_EXPLAINER_CHOOSE, { voice: ALBERT });
    const mac = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(mac.body.estimateUsd).toBe(0);
    expect(mac.body.where).toBe(CAPTIONS_GO.mac);
  });

  test("refusals: a bad voice, an unknown one, bad sentences, a GET, not JSON", async () => {
    const t = await setup();
    expect((await t.call(API_EXPLAINER_CHOOSE, { voice: 7 })).status).toBe(400);
    expect((await t.call(API_EXPLAINER_CHOOSE, { voice: "openrouter:hexgrad/kokoro-82m:nobody" })).status).toBe(404);
    expect((await t.call(API_EXPLAINER_VOICE, { sentences: [] })).status).toBe(400);
    expect((await t.call(API_EXPLAINER_VOICE, { sentences: ["", "x"] })).status).toBe(400);
    expect((await t.call(API_EXPLAINER_VOICE)).status).toBe(405);
    expect((await t.call("/api/explainer-voice/other", { sentences: SENTENCES })).status).toBe(404);
    const r = await t.route(new Request("http://127.0.0.1" + API_EXPLAINER_VOICE, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }));
    expect(r.status).toBe(415);
    expect((await t.call("/api/narration/nothing-here-at-all")).status).toBe(404);
  });

  test("captions with mathematics are made as spoken words; a narration made from the dollar text is not reused", async () => {
    const t = await setup();
    const captions = ["Here is the graph of $y = x^2$.", "A point travels along it."];
    const said = ["Here is the graph of y equals x squared.", "A point travels along it."];
    const state = await t.call(API_EXPLAINER_VOICE, { sentences: captions });
    const started = await t.call("/api/narration/make", { voice: DEFAULT_VOICE, sentences: captions, confirm: { estimateUsd: state.body.estimateUsd } });
    expect(started.status).toBe(202);
    let job: any;
    for (let i = 0; i < 200 && (job === undefined || job.state === "making"); i += 1) {
      job = (await t.call("/api/narration/" + started.body.id)).body;
      await Bun.sleep(1);
    }
    expect(job.state).toBe("done");
    for (const r of t.fetch.requests) expect(JSON.stringify(r.body)).not.toContain("$");
    // Found from the captions and from the spoken words the page sends alike.
    for (const sentences of [captions, said]) {
      const found = (await t.call(API_EXPLAINER_VOICE, { sentences })).body;
      expect(found.narration.id).toBe(job.id);
      expect(found.narration.clips.map((c: { text: string }) => c.text)).toEqual(said);
    }
    // A narration whose clips said the dollar text, as one made before, is not played for these captions.
    const file = join(t.dir, "narrations", job.id, "narration.json");
    const kept = JSON.parse(await readFile(file, "utf8"));
    kept.clips = kept.clips.map((c: { text: string }, i: number) => ({ ...c, text: captions[i] }));
    await Bun.write(file, JSON.stringify(kept));
    expect((await t.call(API_EXPLAINER_VOICE, { sentences: captions })).body.narration).toBe(null);
  });

  test("a sample of his voice, confirmed at its price", async () => {
    const t = await setup();
    const voices = (await t.call(API_EXPLAINER_VOICES, { sentences: SENTENCES })).body;
    const row = voices.rows[0];
    const sample = await t.call("/api/narration/sample", { voice: row.voice, text: voices.sampleText, confirm: { estimateUsd: row.sampleUsd } });
    expect(sample.status).toBe(200);
    expect(sample.body.audio).toMatch(/^\/api\/narration\/clip\/[0-9a-f]{64}\.mp3$/);
    expect(t.fetch.requests).toHaveLength(1);
  });
});
