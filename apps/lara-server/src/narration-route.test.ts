import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { join } from "node:path";
import { createVoiceEngine } from "lara-rost";
import { audioResponse, envWith, fakeFetch, fakeMacRunner, fixedClock } from "../../lara-rost/src/testing/fakes.ts";
import {
  API_EXPLAINER_CHOOSE,
  API_EXPLAINER_NEW,
  API_EXPLAINER_VOICE,
  API_EXPLAINER_VOICES,
  CAPTIONS_GO,
  createNarrationRoute,
  DEFAULT_VOICE,
  isNarrationPath,
  NOT_SET_UP,
  priceWords,
  AUTO_UPDATE_USD,
  type ExplainerVoiceStore,
  olderFit,
  VOICE_KEPT_SINCE,
  TYPICAL_SENTENCE_CHARS,
  TYPICAL_SENTENCES,
  typicalSentences,
  type VoiceRef,
  realAverageUsd,
} from "./narration-route.ts";

afterAll(removeTempDirs);

const KEY = { OPENROUTER_API_KEY: "sk-or-not-a-real-key-0123" };
const SENTENCES = ["Here is the unit circle.", "A point travels around it."];
const EMMA = "openrouter:hexgrad/kokoro-82m:bf_emma";
const ALBERT = "mac:Albert";

async function setup(env: Record<string, string> = KEY, dir?: string) {
  const folder = dir ?? (await tempDir("lara-narration-"));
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
      return createVoiceEngine({ macVoices: true, run, fetch, env: envWith(env), clock: fixedClock, dir: folder, runId: "t", capUsd: 1 });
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
    expect(body).toEqual({ setUp: false, voice: { id: DEFAULT_VOICE, name: "Heart" }, message: NOT_SET_UP });
    expect(t.run.calls).toHaveLength(0);
    expect(t.fetch.requests).toHaveLength(0);
    expect(t.engines()).toBe(0);
    expect((await t.call(API_EXPLAINER_CHOOSE, { voice: EMMA })).status).toBe(409);
  });

  test("with the key: his voice, its price for these sentences, and where the captions go", async () => {
    const t = await setup();
    const { body } = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(body.setUp).toBe(true);
    expect(body.voice).toEqual({ id: DEFAULT_VOICE, name: "Heart" });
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
    // Each row is shown by the voice's name; the id stays in voice.
    expect(body.rows[0].name).toBe("Heart");
    expect(body.rows.some((r: { name: string }) => r.name.includes("_"))).toBe(false);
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
    expect(chosen.body).toEqual({ voice: { id: EMMA, name: "Emma" } });
    const kept = JSON.parse(await readFile(join(t.dir, "voice.json"), "utf8"));
    expect(kept.voice).toBe(EMMA);
    expect(kept.speed).toBe(1);
    const { body } = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    expect(body.voice.name).toBe("Emma");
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

describe("a made voice stays with its explainer", () => {
  /** A memory store: one explainer "x1" with or without a kept narration. */
  const memoryStore = (ref: VoiceRef | null = null, madeAt = 0) => {
    const kept = new Map<string, VoiceRef | null>([["x1", ref]]);
    const writes: VoiceRef[] = [];
    const store: ExplainerVoiceStore = {
      async read(id) {
        return kept.has(id) ? { ref: kept.get(id) ?? null, madeAt } : null;
      },
      async write(id, r) {
        writes.push(r);
        kept.set(id, r);
      },
      async voiced() {
        return [...kept.values()].filter((r): r is VoiceRef => r !== null).map((r) => r.sentences);
      },
    };
    return { store, kept, writes };
  };

  async function setupWith(store: ExplainerVoiceStore, env: Record<string, string> = KEY, dir?: string) {
    const folder = dir ?? (await tempDir("lara-narration-"));
    const fetch = fakeFetch(() => audioResponse());
    let n = 0;
    const route = createNarrationRoute({
      dir: folder,
      env: envWith(env),
      clock: fixedClock,
      log: () => undefined,
      explainers: store,
      newId: () => "n-test-" + String((n += 1)).padStart(4, "0") + "-" + Math.random().toString(16).slice(2, 6),
      engine: async () => createVoiceEngine({ macVoices: true, run: fakeMacRunner({ seconds: 1.5 }), fetch, env: envWith(env), clock: fixedClock, dir: folder, runId: "t", capUsd: 1 }),
    });
    const call = async (path: string, body?: unknown) => {
      const init: RequestInit = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
      const r = await route(new Request("http://127.0.0.1" + path, init));
      return { status: r.status, body: (await r.json()) as any };
    };
    const finish = async (id: string) => {
      for (let i = 0; i < 400; i += 1) {
        const job = await call("/api/narration/" + id);
        if (job.body.state !== "making") return job.body;
        await Bun.sleep(1);
      }
      throw new Error("never finished");
    };
    return { dir: folder, fetch, call, finish };
  }

  test("a narration that fits is kept with its explainer, once", async () => {
    const m = memoryStore();
    const t = await setupWith(m.store);
    const state = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    const started = await t.call("/api/narration/make", { voice: DEFAULT_VOICE, sentences: SENTENCES, confirm: { estimateUsd: state.body.estimateUsd } });
    await t.finish(started.body.id);
    const made = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    expect(made.body.narration.id).toBe(started.body.id);
    expect(m.writes).toEqual([{ narration: started.body.id, voice: DEFAULT_VOICE, sentences: SENTENCES }]);
    await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    expect(m.writes).toHaveLength(1);
  });

  test("sentences cut another way: the cached ones are reused, the missing one is made without asking (under a cent), and nothing is dropped", async () => {
    const m = memoryStore();
    const t = await setupWith(m.store);
    const state = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    const first = await t.call("/api/narration/make", { voice: DEFAULT_VOICE, sentences: SENTENCES, confirm: { estimateUsd: state.body.estimateUsd } });
    await t.finish(first.body.id);
    await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    const paidBefore = t.fetch.requests.length;
    // The explainer's narration now has one more sentence: the old narration no longer fits as it is.
    const recut = [...SENTENCES, "Its height is the sine."];
    const s1 = await t.call(API_EXPLAINER_VOICE, { sentences: recut, explainer: "x1" });
    expect(s1.body.narration).toBe(null);
    expect(s1.body.updating).toMatchObject({ total: 3 });
    expect(s1.body.estimateUsd).toBeLessThan(AUTO_UPDATE_USD);
    // A second look while it is made starts nothing new.
    const s2 = await t.call(API_EXPLAINER_VOICE, { sentences: recut, explainer: "x1" });
    if (s2.body.updating !== undefined) expect(s2.body.updating.id).toBe(s1.body.updating.id);
    const job = await t.finish(s1.body.updating.id);
    expect(job.state).toBe("done");
    // Only the new sentence was spoken by the paid voice; the two before came from the cache.
    expect(t.fetch.requests.length - paidBefore).toBe(1);
    const done = await t.call(API_EXPLAINER_VOICE, { sentences: recut, explainer: "x1" });
    expect(done.body.narration.id).toBe(s1.body.updating.id);
    expect(m.kept.get("x1")).toEqual({ narration: s1.body.updating.id, voice: DEFAULT_VOICE, sentences: recut });
  });

  test("when the new sentences cost a cent or more, it says the voice is older and makes nothing", async () => {
    const m = memoryStore({ narration: "n-old-00000001", voice: DEFAULT_VOICE, sentences: ["An old sentence."] });
    const t = await setupWith(m.store);
    const long = Array.from({ length: 6 }, (_, i) => "Sentence " + (i + 1) + " " + "is long enough to cost something real. ".repeat(13).trim());
    const s = await t.call(API_EXPLAINER_VOICE, { sentences: long, explainer: "x1" });
    expect(s.body).toMatchObject({ setUp: true, narration: null, older: true });
    expect(s.body.estimateUsd).toBeGreaterThanOrEqual(AUTO_UPDATE_USD);
    expect(s.body.updating).toBeUndefined();
    expect(t.fetch.requests).toHaveLength(0);
  });

  test("an explainer that never had a voice is only offered one; one in another voice is not remade in this one", async () => {
    const t = await setupWith(memoryStore().store);
    const s = await t.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    expect(s.body.updating).toBeUndefined();
    expect(s.body.older).toBeUndefined();
    const u = await setupWith(memoryStore({ narration: "n-old-00000001", voice: EMMA, sentences: SENTENCES }).store);
    const s2 = await u.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "x1" });
    expect(s2.body.updating).toBeUndefined();
    expect(u.fetch.requests).toHaveLength(0);
    const bad = await u.call(API_EXPLAINER_VOICE, { sentences: SENTENCES, explainer: "../x" });
    expect(bad.status).toBe(400);
  });

  test("migration: an explainer voiced before narrations were kept finds its older narration at the first play", async () => {
    // Made with no explainer named (as before), then the sentences were cut another way.
    const folder = await tempDir("lara-narration-");
    const plain = await setupWith(memoryStore().store, KEY, folder);
    const state = await plain.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    const first = await plain.call("/api/narration/make", { voice: DEFAULT_VOICE, sentences: SENTENCES, confirm: { estimateUsd: state.body.estimateUsd } });
    await plain.finish(first.body.id);
    const m = memoryStore();
    const t = await setupWith(m.store, KEY, folder);
    const recut = [SENTENCES[0]!, SENTENCES[1]!, "And back."];
    const s = await t.call(API_EXPLAINER_VOICE, { sentences: recut, explainer: "x1" });
    expect(s.body.updating).toBeDefined();
    await t.finish(s.body.updating.id);
    const done = await t.call(API_EXPLAINER_VOICE, { sentences: recut, explainer: "x1" });
    expect(done.body.narration.id).toBe(s.body.updating.id);
    expect(m.kept.get("x1")?.narration).toBe(s.body.updating.id);
  });

  test("olderFit picks the newest narration in the voice, made after the explainer, that covers most of its sentences", () => {
    const spoken = ["a.", "b.", "c.", "d."];
    const day = (d: number) => Date.parse("2026-12-" + d + "T10:00:00Z");
    const ns = [
      { id: "n-2026-12-18-aaaaaaaa", voice: DEFAULT_VOICE, texts: ["a.", "b.", "c."], at: day(18) },
      { id: "n-2026-12-19-bbbbbbbb", voice: DEFAULT_VOICE, texts: ["a.", "x.", "y.", "z."], at: day(19) },
      { id: "n-2026-12-19-cccccccc", voice: EMMA, texts: spoken, at: day(19) },
      { id: "n-2026-12-19-dddddddd", voice: DEFAULT_VOICE, texts: spoken, at: null },
    ];
    expect(olderFit(ns, DEFAULT_VOICE, spoken, day(17))?.id).toBe("n-2026-12-18-aaaaaaaa");
    expect(olderFit(ns, EMMA, spoken, day(17))?.id).toBe("n-2026-12-19-cccccccc");
    expect(olderFit(ns, DEFAULT_VOICE, ["q."], day(17))).toBe(null);
    // Made before the explainer: another explainer's voice, never taken.
    expect(olderFit(ns, DEFAULT_VOICE, spoken, day(18) + 1)).toBe(null);
    // An explainer made since voices are kept with explainers never looks.
    expect(olderFit([{ ...ns[0]!, at: VOICE_KEPT_SINCE + 10 }], DEFAULT_VOICE, spoken, VOICE_KEPT_SINCE)).toBe(null);
  });

  test("an explainer that shares sentences with another, made after the other's voice, is not given that voice", async () => {
    const folder = await tempDir("lara-narration-");
    const plain = await setupWith(memoryStore().store, KEY, folder);
    const state = await plain.call(API_EXPLAINER_VOICE, { sentences: SENTENCES });
    const first = await plain.call("/api/narration/make", { voice: DEFAULT_VOICE, sentences: SENTENCES, confirm: { estimateUsd: state.body.estimateUsd } });
    await plain.finish(first.body.id);
    // fixedClock's moment is when the narration was made; this explainer was made a day after it.
    const t = await setupWith(memoryStore(null, fixedClock().getTime() + 86_400_000).store, KEY, folder);
    const s = await t.call(API_EXPLAINER_VOICE, { sentences: [SENTENCES[0]!, SENTENCES[1]!, "And back."], explainer: "x1" });
    expect(s.body.updating).toBeUndefined();
    expect(s.body.older).toBeUndefined();
  });
});

describe("the voice for a new explainer", () => {
  test("its price is the average of what the newest whole voices in this voice really cost; a voice partly from the cache does not count", () => {
    const at = (h: number) => Date.parse("2026-12-19T00:00:00Z") + h * 3_600_000;
    const kept = [
      { voice: DEFAULT_VOICE, at: at(1), wholeUsd: 0.0083 },
      { voice: DEFAULT_VOICE, at: at(2), wholeUsd: 0.0057 },
      { voice: DEFAULT_VOICE, at: at(3), wholeUsd: null },
      { voice: DEFAULT_VOICE, at: at(4), wholeUsd: 0.0048 },
      { voice: EMMA, at: at(5), wholeUsd: 0.02 },
      { voice: DEFAULT_VOICE, at: at(6), wholeUsd: 0.0042 },
      { voice: DEFAULT_VOICE, at: null, wholeUsd: 0.05 },
    ];
    expect(realAverageUsd(kept, DEFAULT_VOICE)).toBe(0.0049);
    expect(realAverageUsd(kept, EMMA)).toBe(0.02);
    expect(realAverageUsd([], DEFAULT_VOICE)).toBe(null);
  });

  test("typical sentences: the voiced ones' count and length, else 19 of 72 characters", () => {
    const d = typicalSentences([]);
    expect(d).toHaveLength(TYPICAL_SENTENCES);
    expect(d.every((s) => s.length === TYPICAL_SENTENCE_CHARS && s.endsWith("."))).toBe(true);
    const v = typicalSentences([["x".repeat(40), "y".repeat(40)], ["z".repeat(40), "w".repeat(40), "v".repeat(40), "u".repeat(40)]]);
    expect(v).toHaveLength(3);
    expect(v.every((s) => s.length === 40)).toBe(true);
  });

  test("off until a voice was ever chosen or made; the switch is remembered either way; the price is about a typical one", async () => {
    const t = await setup();
    const first = await t.call(API_EXPLAINER_NEW, {});
    expect(first.body).toMatchObject({ setUp: true, voice: { id: DEFAULT_VOICE, name: "Heart" }, on: false });
    expect(first.body.aboutUsd).toBeGreaterThan(0.003);
    expect(first.body.aboutUsd).toBeLessThan(0.01);
    expect(first.body.sentences).toHaveLength(TYPICAL_SENTENCES);
    expect(t.fetch.requests).toHaveLength(0);
    await makeIt(t);
    expect((await t.call(API_EXPLAINER_NEW, {})).body.on).toBe(true);
    expect((await t.call(API_EXPLAINER_NEW, { on: false })).body.on).toBe(false);
    expect((await t.call(API_EXPLAINER_NEW, {})).body.on).toBe(false);
    // Choosing another voice keeps the switch as it was.
    await t.call(API_EXPLAINER_CHOOSE, { voice: EMMA });
    const after = await t.call(API_EXPLAINER_NEW, {});
    expect(after.body).toMatchObject({ on: false, voice: { name: "Emma" } });
    expect((await t.call(API_EXPLAINER_NEW, { on: true })).body.on).toBe(true);
    expect((await t.call(API_EXPLAINER_NEW, { on: "yes" })).status).toBe(400);
  });

  test("a chosen voice turns it on by default", async () => {
    const t = await setup();
    await t.call(API_EXPLAINER_CHOOSE, { voice: EMMA });
    expect((await t.call(API_EXPLAINER_NEW, {})).body.on).toBe(true);
  });

  test("without the key it says voice is not set up, and nothing is sent", async () => {
    const t = await setup({});
    const r = await t.call(API_EXPLAINER_NEW, {});
    expect(r.body).toEqual({ setUp: false, voice: { id: DEFAULT_VOICE, name: "Heart" }, message: NOT_SET_UP });
    expect(t.fetch.requests).toHaveLength(0);
  });
});
