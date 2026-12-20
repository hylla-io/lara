import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { rm, writeFile } from "node:fs/promises";

import { join } from "node:path";
import { decodeIndex, emptyIndex, encodeIndex, updateIndex } from "karta";
import { EMBED_INPUT_SHAPE, type Embedder, fakeEmbedder, type LedgerEntry, memoryLedger, ModelError, openAiEmbedder } from "uttag";
import type { TextFile } from "./files.ts";
import {
  type ConceptDoc,
  conceptSearchText,
  type EmbedSettings,
  estimateUsd,
  indexFolder,
  type IndexFiles,
  isShapeRefusal,
  isTransient,
  makeEmbedder,
  MAX_PICTURE_BYTES,
  meaningSearcher,
  meaningSwitch,
  nodeIndexFiles,
  PICTURE_CAPTION,
  PICTURE_REFUSAL_TTL_MS,
  pictureRefusalReason,
  refusalHolds,
  type Schedule,
  withRetries,
  wordSearcher,
  conceptHits,
  explainerMeaning,
} from "./meaning.ts";
import type { Region } from "./canvas.ts";
import { regionDocs, type SearchDoc } from "./search.ts";

afterAll(removeTempDirs);

function memoryIndexFiles(start: { header: string; body: Uint8Array } | null = null): IndexFiles & { writes: number; held: { header: string; body: Uint8Array } | null } {
  const files = {
    writes: 0,
    held: start,
    read: async () => files.held,
    write: async (header: string, body: Uint8Array) => {
      files.held = { header, body };
      files.writes += 1;
    },
  };
  return files;
}

function memoryText(start: string | null = null): TextFile & { text: string | null } {
  const f = { text: start, read: async () => f.text, write: async (t: string) => void (f.text = t) };
  return f;
}

function manualClock() {
  const timers: Array<{ run: () => void; live: boolean; ms: number }> = [];
  const schedule: Schedule = (run, ms) => {
    const t = { run, live: true, ms };
    timers.push(t);
    return () => (t.live = false);
  };
  const fire = () => {
    for (const t of timers.splice(0)) if (t.live) t.run();
  };
  return { schedule, fire, live: () => timers.filter((t) => t.live).length, last: () => timers.at(-1)?.ms };
}

// Vectors chosen so "impulse" is near the momentum text, "slope" near the derivative concept, and
// "a sketched triangle" near the picture, each far from the rest.
const axis = (i: number, lean = 0): number[] => Array.from({ length: 8 }, (_, k) => (k === i ? 1 : k === (i + 1) % 8 ? lean : 0));
const VECTORS: Record<string, number[]> = {
  "Newton's second law: force equals mass times acceleration": axis(0),
  "Momentum is conserved": axis(1),
  impulse: axis(1, 0.1),
  force: axis(0, 0.05),
  slope: axis(4, 0.1),
  "a sketched triangle": axis(5, 0.1),
};
const PICTURE = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const PICTURE_B64 = Buffer.from(PICTURE).toString("base64");
const vectorOf = (text: string, image: { data: string } | undefined): number[] | undefined => {
  if (image?.data === PICTURE_B64) return axis(5);
  if (text.startsWith("Derivative")) return axis(4);
  return VECTORS[text];
};
const DOCS: SearchDoc[] = [
  { page: "p1", section: "s1", text: "Newton's second law: force equals mass times acceleration" },
  { page: "p2", section: null, region: "r1", text: "Momentum is conserved" },
  { page: "p3", section: null, region: "r2", image: "blob-1", text: "" },
];
const CONCEPTS: ConceptDoc[] = [
  { id: "c-derivative", title: "Derivative", gist: "The rate at which a function changes.", aliases: ["differential quotient"] },
  { id: "c-limit", title: "Limit", gist: "The value a function approaches.", aliases: [] },
];

async function searcher(options: { files?: ReturnType<typeof memoryIndexFiles>; embedder?: Embedder; on?: () => boolean; state?: TextFile; picture?: (k: string) => Promise<Uint8Array | null>; dimensions?: number; now?: () => number } = {}) {
  const clock = manualClock();
  const lines: string[] = [];
  const files = options.files ?? memoryIndexFiles();
  const embedder = options.embedder ?? fakeEmbedder({ vectorOf });
  let reads = 0;
  const s = await meaningSearcher({
    embedder,
    files,
    docs: async () => (reads++, DOCS),
    concepts: async () => CONCEPTS,
    picture: options.picture ?? (async (k) => (k === "blob-1" ? PICTURE : null)),
    ...(options.state !== undefined ? { state: options.state } : {}),
    ...(options.on !== undefined ? { enabled: async () => options.on!() } : {}),
    ...(options.dimensions !== undefined ? { dimensions: options.dimensions } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
    schedule: clock.schedule,
    log: (l) => lines.push(l),
  });
  const indexed = async () => {
    s.changed();
    clock.fire();
    await s.idle();
  };
  return { s, clock, lines, files, reads: () => reads, indexed, embedder };
}

const ask = (query: string, mode: "words" | "meaning" | "both" = "both") => ({ docs: DOCS, concepts: CONCEPTS, query, mode, limit: 10 });

test("changes are debounced on the given clock: many changes, one update, written once; notes and concepts are indexed", async () => {
  const t = await searcher();
  t.s.changed();
  t.s.changed();
  t.s.changed();
  expect([t.clock.live(), t.reads(), t.files.writes]).toEqual([1, 0, 0]);
  t.clock.fire();
  await t.s.idle();
  expect([t.reads(), t.files.writes]).toEqual([1, 1]);
  const stored = JSON.parse(t.files.held!.header) as { items: Array<{ id: string }> };
  expect(stored.items.map((i) => i.id)).toEqual(["section:p1/s1", "reading:region:p2/r1", "reading:region:p3/r2", "concept:c-derivative", "concept:c-limit"]);
  expect(t.s.status()).toEqual({ notes: 3, concepts: 2, pictures: "sent", updating: false });
});

test("search by meaning finds a region and a concept with no word in common, and names each in its group", async () => {
  const t = await searcher();
  await t.indexed();
  const meaning = await t.s.search(ask("impulse", "meaning"));
  expect(meaning.hits[0]).toMatchObject({ page: "p2", section: null, region: "r1", snippet: "Momentum is conserved", by: "meaning" });
  expect([meaning.meaning, meaning.fallback]).toEqual(["on", null]);
  expect((await t.s.search(ask("impulse", "words"))).hits).toEqual([]);
  const both = await t.s.search(ask("impulse"));
  expect(both.hits.map((h) => [h.region ?? h.section, h.by])[0]).toEqual(["r1", "meaning"]);
  const force = await t.s.search(ask("force"));
  expect(force.hits[0]).toMatchObject({ page: "p1", section: "s1", by: "both" });
  // "slope" shares no word with the derivative concept's title, gist or aliases.
  const slope = await t.s.search(ask("slope"));
  expect(slope.concepts.map((c) => [c.id, c.title, c.by])).toEqual([["c-derivative", "Derivative", "meaning"]]);
  // The query leans a little toward the picture's axis: far from the best hit, so it is left out.
  expect(slope.hits).toEqual([]);
  expect(conceptSearchText(CONCEPTS[0]!)).toBe("Derivative (also: differential quotient). The rate at which a function changes.");
});

test("a picture section is embedded with its picture as base64, found by a query of words, and its hit carries the picture's key", async () => {
  const fake = fakeEmbedder({ vectorOf });
  const t = await searcher({ embedder: fake });
  await t.indexed();
  const first = fake.requests[0]!;
  const at = first.texts.findIndex((_, i) => first.images?.[i] !== undefined);
  expect(first.images?.[at]).toEqual({ mediaType: "image/png", data: PICTURE_B64 });
  const hit = (await t.s.search(ask("a sketched triangle"))).hits[0];
  expect(hit).toMatchObject({ page: "p3", region: "r2", picture: "blob-1", by: "meaning" });
  expect(hit?.pictureLeftOut).toBeUndefined();
});

test("a picture too large or gone is left out: its caption goes instead", async () => {
  const fake = fakeEmbedder({ vectorOf });
  const t = await searcher({ embedder: fake, picture: async () => new Uint8Array(MAX_PICTURE_BYTES + 1) });
  await t.indexed();
  const first = fake.requests[0]!;
  expect(first.images).toBeUndefined();
  expect(first.texts).toContain(PICTURE_CAPTION);
  const stored = JSON.parse(t.files.held!.header) as { items: Array<{ id: string; pictureLeftOut?: true }> };
  expect(stored.items.find((i) => i.id === "reading:region:p3/r2")?.pictureLeftOut).toBe(true);
  expect(t.s.status().pictures).toBe("none");
});

/** A 400 whose own words refuse the picture. */
const pictureRefusal = () =>
  new ModelError({ kind: "provider-error", status: 400, message: "the endpoint answered 400", detail: JSON.stringify({ error: { message: "This model does not support image input." } }) });
/** OpenRouter's real answer to a list mixing bare strings and content objects. */
const UNION_400_BODY = JSON.stringify({
  error: { code: 400, message: '[{"code":"invalid_union","unionErrors":[{"issues":[{"code":"invalid_type","expected":"string","received":"object","path":["input",1],"message":"Expected string, received object"}]}],"path":["input"],"message":"Invalid input"}]' },
});
const union400 = () => new ModelError({ kind: "provider-error", status: 400, message: "the endpoint answered 400", detail: UNION_400_BODY });
const T0 = Date.UTC(2026, 11, 1);

test("only a refusal that names the picture counts: a bare 400 or a schema 400 is not a refusal", () => {
  const cases: { name: string; error: unknown; refusal: boolean; shape: boolean }[] = [
    { name: "picture words", error: pictureRefusal(), refusal: true, shape: false },
    { name: "415 naming images", error: new ModelError({ kind: "provider-error", status: 415, message: "415", detail: '{"error":"images are not supported"}' }), refusal: true, shape: false },
    { name: "union 400 (mixed list)", error: union400(), refusal: false, shape: true },
    { name: "bare 400", error: new ModelError({ kind: "provider-error", status: 400, message: "400" }), refusal: false, shape: false },
    { name: "400 about something else", error: new ModelError({ kind: "provider-error", status: 400, message: "400", detail: '{"error":{"message":"dimensions too large"}}' }), refusal: false, shape: false },
    { name: "500 naming images", error: new ModelError({ kind: "provider-error", status: 500, message: "500", detail: '{"error":"image worker down"}' }), refusal: false, shape: false },
    { name: "not a model error", error: new Error("image"), refusal: false, shape: false },
  ];
  for (const c of cases) expect([c.name, pictureRefusalReason(c.error) !== null, isShapeRefusal(c.error)]).toEqual([c.name, c.refusal, c.shape]);
  expect(pictureRefusalReason(pictureRefusal())).toBe("400: This model does not support image input.");
});

test("a saved refusal holds only for this request shape, this model and a week", () => {
  const saved = (o: Record<string, unknown> = {}) => JSON.stringify({ picturesRefused: true, reason: "400: no images", shape: EMBED_INPUT_SHAPE, model: "mm", at: T0, ...o });
  expect(refusalHolds(saved(), "mm", T0 + 1)).not.toBeNull();
  expect(refusalHolds('{"picturesRefused":true}', "mm", T0)).toBeNull();
  expect(refusalHolds(saved({ shape: EMBED_INPUT_SHAPE - 1 }), "mm", T0)).toBeNull();
  expect(refusalHolds(saved(), "other", T0)).toBeNull();
  expect(refusalHolds(saved(), "mm", T0 + PICTURE_REFUSAL_TTL_MS)).toBeNull();
  expect(refusalHolds("not json", "mm", T0)).toBeNull();
  expect(refusalHolds(null, "mm", T0)).toBeNull();
});

test("the OpenRouter 400 on a mixed batch: the batch now goes as content objects only, pictures are sent, nothing is saved as refused", async () => {
  const state = memoryText();
  const bodies: unknown[][] = [];
  // The endpoint's rule from real calls: a list of strings, or a list of content objects; a mix is 400 invalid_union.
  const openRouterLike = (async (_url: unknown, init?: RequestInit) => {
    const input = (JSON.parse(String(init?.body)) as { input: unknown[] }).input;
    bodies.push(input);
    const strings = input.filter((x) => typeof x === "string").length;
    if (strings > 0 && strings < input.length) return new Response(UNION_400_BODY, { status: 400 });
    const data = input.map((x, index) => {
      const parts = typeof x === "string" ? [{ type: "text", text: x }] : (x as { content: Array<{ type: string; text?: string; image_url?: { url: string } }> }).content;
      const picture = parts.find((p) => p.type === "image_url");
      const text = parts.find((p) => p.type === "text")?.text ?? "";
      const v = vectorOf(text, picture !== undefined ? { data: picture.image_url!.url.replace(/^data:[^,]*,/, "") } : undefined) ?? axis(7);
      return { index, embedding: v };
    });
    return new Response(JSON.stringify({ data, model: "mm", usage: { prompt_tokens: 1 } }), { status: 200 });
  }) as unknown as typeof fetch;
  const embedder = openAiEmbedder({ baseUrl: "https://openrouter.test/api/v1", model: "mm", apiKey: () => "k", fetch: openRouterLike });
  const t = await searcher({ embedder, state });
  await t.indexed();
  expect(bodies[0]!.some((x) => typeof x === "string")).toBe(false);
  expect(state.text).toBeNull();
  expect(t.s.status().pictures).toBe("sent");
  expect((await t.s.search(ask("a sketched triangle"))).hits[0]).toMatchObject({ region: "r2", picture: "blob-1" });
});

test("a schema 400 on a batch with pictures is surfaced as a bug: not retried without pictures, not saved", async () => {
  const state = memoryText();
  let calls = 0;
  const strict: Embedder = {
    id: "mm",
    async embed(r) {
      calls++;
      if (r.images?.some((i) => i !== undefined)) throw union400();
      return fakeEmbedder({ id: "mm", vectorOf }).embed(r);
    },
  };
  const t = await searcher({ embedder: strict, state });
  await t.indexed();
  expect(calls).toBe(1);
  expect(state.text).toBeNull();
  expect(t.s.status().pictures).not.toBe("left-out");
  expect(t.lines.some((l) => l.includes("turned the request's shape away (400, a schema error): a bug in lara"))).toBe(true);
});

test("a refusal saved for the old request shape is cleared on start, and pictures are sent again", async () => {
  const state = memoryText('{"picturesRefused":true}\n');
  const fake = fakeEmbedder({ id: "mm", vectorOf });
  const t = await searcher({ embedder: fake, state, now: () => T0 });
  expect(state.text).toBe("{}\n");
  expect(t.lines.some((l) => l.includes("no longer holds"))).toBe(true);
  await t.indexed();
  expect(fake.requests[0]!.images?.some((i) => i !== undefined)).toBe(true);
  expect(t.s.status().pictures).toBe("sent");
});

test("pictures refused by the service: the batch is sent again with captions, remembered, and the hits say so", async () => {
  const state = memoryText();
  let calls = 0;
  const refusing: Embedder = {
    id: "mm",
    async embed(r) {
      calls++;
      if (r.images?.some((i) => i !== undefined)) throw pictureRefusal();
      return fakeEmbedder({ id: "mm", vectorOf }).embed(r);
    },
  };
  let clock = T0;
  const t = await searcher({ embedder: refusing, state, now: () => clock });
  await t.indexed();
  expect(calls).toBe(2);
  expect(JSON.parse(state.text!)).toEqual({ picturesRefused: true, reason: "400: This model does not support image input.", shape: EMBED_INPUT_SHAPE, model: "mm", at: T0 });
  expect(t.s.status().pictures).toBe("left-out");
  expect(t.lines).toContain("lara-server: the embedding service refused pictures; notes are indexed by their text and a caption");
  const words = await t.s.search(ask("caption", "both"));
  expect(words.fallback).toBeNull();
  // A searcher opened later remembers: no picture is sent again.
  const later = await searcher({ embedder: refusing, state, files: memoryIndexFiles(), now: () => clock });
  calls = 0;
  await later.indexed();
  expect(calls).toBe(1);
  // A week on, the refusal is tried again.
  clock = T0 + PICTURE_REFUSAL_TTL_MS;
  const weekOn = await searcher({ embedder: refusing, state, files: memoryIndexFiles(), now: () => clock });
  calls = 0;
  await weekOn.indexed();
  expect(calls).toBe(2);
});

test("a concept named only by its book's label ranks below every named concept found", () => {
  const concepts: ConceptDoc[] = [
    { id: "b/thm-6-4", title: "Theorem 6.4", gist: "Every bounded monotone sequence converges.", aliases: [], numbered: true },
    { id: "b/monotone", title: "Monotone convergence", gist: "A bounded monotone sequence converges.", aliases: [] },
    { id: "b/limit", title: "Limit", gist: "The value a sequence approaches.", aliases: [] },
  ];
  // The numbered one is the best word match, yet comes after the named ones.
  const hits = conceptHits(concepts, ["b/thm-6-4", "b/monotone", "b/limit"], []);
  expect(hits.map((h) => h.id)).toEqual(["b/monotone", "b/limit", "b/thm-6-4"]);
  expect(conceptHits(concepts, ["b/thm-6-4"], [])).toHaveLength(1);
});

test("when the embedder fails at search time, words still answer and the answer says why", async () => {
  const offline = new ModelError({ kind: "unreachable", message: "offline" });
  const t = await searcher({ embedder: fakeEmbedder({ vectorOf, failOn: { 2: offline, 3: offline } }) });
  await t.indexed();
  const a = await t.s.search(ask("force"));
  expect([a.hits.map((h) => [h.section, h.by]), a.fallback]).toEqual([[["s1", "words"]], "unreachable"]);
  const spent = await searcher({ embedder: fakeEmbedder({ vectorOf, failOn: { 2: new ModelError({ kind: "refused-by-limits", message: "cap" }) } }) });
  await spent.indexed();
  expect((await spent.s.search(ask("force"))).fallback).toBe("spent");
});

test("nothing is sent while the switch is off: no index update, no query; switching on indexes at once, off stops", async () => {
  let on = false;
  const fake = fakeEmbedder({ vectorOf });
  const t = await searcher({ embedder: fake, on: () => on });
  await t.indexed();
  const off = await t.s.search(ask("impulse"));
  expect([fake.requests.length, off.meaning, off.fallback, off.hits]).toEqual([0, "off", null, []]);
  on = true;
  t.s.switched(true);
  expect(t.clock.last()).toBe(0);
  t.clock.fire();
  await t.s.idle();
  expect(fake.requests.length).toBe(1);
  expect((await t.s.search(ask("impulse"))).hits[0]?.region).toBe("r1");
  on = false;
  t.s.switched(false);
  const before = fake.requests.length;
  await t.indexed();
  await t.s.search(ask("impulse"));
  expect(fake.requests.length).toBe(before);
});

test("an empty index answers words and says it is still building", async () => {
  const t = await searcher();
  expect((await t.s.search(ask("force"))).fallback).toBe("building");
});

test("nothing is embedded twice: an unchanged update sends nothing; one changed text sends one", async () => {
  const fake = fakeEmbedder({ vectorOf });
  const t = await searcher({ embedder: fake });
  await t.indexed();
  const sent = fake.requests.flatMap((r) => r.texts).length;
  expect(sent).toBe(5);
  await t.indexed();
  expect(fake.requests.flatMap((r) => r.texts).length).toBe(5);
});

test("a stored index of another model, another size, or one that does not read, is built again; model and size name the folder", async () => {
  const other = encodeIndex({ ...emptyIndex("another-model", 8), items: [] });
  const a = await searcher({ files: memoryIndexFiles(other) });
  expect(a.lines).toEqual(["lara-server: the search index holds another model's vectors; it is built again"]);
  const small = encodeIndex({ ...emptyIndex("fake-embedder", 8), items: [] });
  const c = await searcher({ files: memoryIndexFiles(small), dimensions: 16 });
  expect(c.lines).toEqual(["lara-server: the search index holds vectors of another size; it is built again"]);
  const b = await searcher({ files: memoryIndexFiles({ header: "{", body: new Uint8Array() }) });
  expect(b.lines).toEqual(["lara-server: the search index does not read; it is built again"]);
  expect(indexFolder("google/gemini-embedding-2", 1536)).toBe("v1-google_gemini-embedding-2-1536");
  expect(indexFolder("google/gemini-embedding-2", 768)).not.toBe(indexFolder("google/gemini-embedding-2", 1536));
  expect(indexFolder("openai/text-embedding-3-small", null)).toBe("v1-openai_text-embedding-3-small-native");
});

test("a model change re-embeds everything cleanly: the new model's index holds only its own vectors", async () => {
  const first = await searcher({ embedder: fakeEmbedder({ id: "model-a", vectorOf }) });
  await first.indexed();
  const fakeB = fakeEmbedder({ id: "model-b", vectorOf });
  const second = await searcher({ embedder: fakeB, files: memoryIndexFiles(first.files.held) });
  await second.indexed();
  expect(fakeB.requests.flatMap((r) => r.texts).length).toBe(5);
  expect(decodeIndex(second.files.held!.header, second.files.held!.body)).toMatchObject({ ok: true, value: { model: "model-b" } });
});

test("dimensions are sent on every index and query call", async () => {
  const fake = fakeEmbedder();
  const t = await searcher({ embedder: fake, dimensions: 16 });
  await t.indexed();
  await t.s.search(ask("force"));
  expect(fake.requests.map((r) => r.dimensions)).toEqual([16, 16]);
});

test("index files: written whole, read back; a header beside another body is not used", async () => {
  const dir = await tempDir("lara-index-");
  try {
    const files = nodeIndexFiles(join(dir, "search"));
    expect(await files.read()).toBeNull();
    const index = (await updateIndex(undefined, [{ id: "a", kind: "section", text: "alpha" }], fakeEmbedder())).index!;
    const { header, body } = encodeIndex(index);
    await files.write(header, body);
    const back = await files.read();
    expect(decodeIndex(back!.header, back!.body).ok).toBe(true);
    await writeFile(join(dir, "search", "vectors.bin"), new Uint8Array(body.length));
    await expect(files.read()).rejects.toThrow("the index header does not name this body");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the switch: off until set, remembered in its file, and a damaged file reads as off", async () => {
  const file = memoryText();
  const s = meaningSwitch(file);
  expect(await s.get()).toBe(false);
  expect(await s.set(true)).toBe(true);
  expect([await meaningSwitch(file).get(), file.text]).toEqual([true, '{"on":true}\n']);
  expect(await meaningSwitch(memoryText("{")).get()).toBe(false);
});

// ---- makeEmbedder: the request, the cap, the price and the retries, over a fake network ----------

const GEMINI: EmbedSettings = { spec: { provider: "openrouter", model: "google/gemini-embedding-2" }, providers: ["google-vertex", "google-ai-studio"], dimensions: 1536, maxUsdPerDay: 0.5, usdPerMillionTokens: null };

interface Seen {
  url: string;
  auth: string | null;
  body: Record<string, unknown>;
}

/** Answers like OpenRouter's embeddings endpoint: one vector of the asked size per input, usage as given. */
function network(answer: (n: number) => { status?: number; usage?: Record<string, unknown> } = () => ({})) {
  const seen: Seen[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    seen.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body });
    const a = answer(seen.length);
    if (a.status !== undefined && a.status !== 200) return new Response("{}", { status: a.status });
    const input = body.input as unknown[];
    const size = (body.dimensions as number | undefined) ?? 4;
    return new Response(JSON.stringify({ object: "list", data: input.map((_, index) => ({ object: "embedding", index, embedding: axis(0).concat(Array(size).fill(0)).slice(0, size) })), model: body.model, usage: a.usage ?? { prompt_tokens: 10, total_tokens: 10, cost: 0.0001 } }), { status: 200 });
  }) as typeof globalThis.fetch;
  return { seen, fetch };
}

const setup = (settings: EmbedSettings | null, more: Partial<Parameters<typeof makeEmbedder>[0]> = {}) => ({
  settings,
  env: (n: string) => (n === "OPENROUTER_API_KEY" ? "key-made-in-memory" : undefined),
  ledger: memoryLedger(),
  now: () => 0,
  onLedgerError: () => undefined,
  sleep: async () => undefined,
  ...more,
});

test("makeEmbedder: off without settings or the key; the key is read at each call", async () => {
  expect(makeEmbedder(setup(null))).toMatchObject({ ok: false });
  expect(makeEmbedder(setup(GEMINI, { env: () => undefined }))).toEqual({ ok: false, why: "OPENROUTER_API_KEY is not set in the server's environment" });
  let key = "first-key-made-in-memory";
  const net = network();
  const made = makeEmbedder(setup(GEMINI, { env: (n) => (n === "OPENROUTER_API_KEY" ? key : undefined), fetch: net.fetch }));
  if (!made.ok) throw new Error(made.why);
  await made.embedder.embed({ texts: ["a"], dimensions: 1536 });
  key = "second-key-made-in-memory";
  await made.embedder.embed({ texts: ["b"], dimensions: 1536 });
  expect(net.seen.map((s) => s.auth)).toEqual(["Bearer first-key-made-in-memory", "Bearer second-key-made-in-memory"]);
});

test("makeEmbedder: the request names the model, pins the providers with no fallbacks, asks the size, and sends a picture as a data URI", async () => {
  const net = network();
  const made = makeEmbedder(setup(GEMINI, { fetch: net.fetch }));
  if (!made.ok) throw new Error(made.why);
  await made.embedder.embed({ texts: ["notes", "plain"], images: [{ mediaType: "image/png", data: "QUJD" }, undefined], dimensions: 1536, tag: "index" });
  expect(net.seen[0]).toEqual({
    url: "https://openrouter.ai/api/v1/embeddings",
    auth: "Bearer key-made-in-memory",
    body: {
      model: "google/gemini-embedding-2",
      input: [{ content: [{ type: "text", text: "notes" }, { type: "image_url", image_url: { url: "data:image/png;base64,QUJD" } }] }, { content: [{ type: "text", text: "plain" }] }],
      encoding_format: "float",
      dimensions: 1536,
      provider: { only: ["google-vertex", "google-ai-studio"], allow_fallbacks: false },
    },
  });
});

test("makeEmbedder: many texts go in bounded batches", async () => {
  const net = network();
  const made = makeEmbedder(setup(GEMINI, { fetch: net.fetch }));
  if (!made.ok) throw new Error(made.why);
  const texts = Array.from({ length: 70 }, (_, i) => "text " + i);
  const r = await made.embedder.embed({ texts, dimensions: 4 });
  expect(net.seen.map((s) => (s.body.input as unknown[]).length)).toEqual([32, 32, 6]);
  expect(r.vectors).toHaveLength(70);
});

test("makeEmbedder: the cost is the reply's; the cap refuses before sending", async () => {
  const net = network(() => ({ usage: { prompt_tokens: 10, total_tokens: 10, cost: 0.3 } }));
  const made = makeEmbedder(setup(GEMINI, { fetch: net.fetch }));
  if (!made.ok) throw new Error(made.why);
  await made.embedder.embed({ texts: ["a"] });
  await made.embedder.embed({ texts: ["b"] });
  await expect(made.embedder.embed({ texts: ["c"] })).rejects.toMatchObject({ kind: "refused-by-limits" });
  expect(net.seen).toHaveLength(2);
  expect([await made.meter.spentToday(), await made.meter.price()]).toEqual([0.6, "reported"]);
});

test("makeEmbedder: with no cost in the reply, the owner's price counts; with neither, the price is not known and the rest of the day is refused", async () => {
  const noCost = { usage: { prompt_tokens: 1_000, total_tokens: 1_000 } };
  const net = network(() => noCost);
  const priced = makeEmbedder(setup({ ...GEMINI, usdPerMillionTokens: 0.2 }, { fetch: net.fetch }));
  if (!priced.ok) throw new Error(priced.why);
  await priced.embedder.embed({ texts: ["a"] });
  expect([await priced.meter.spentToday(), await priced.meter.price()]).toEqual([0.0002, "from-settings"]);
  const ledger = memoryLedger();
  const net2 = network(() => noCost);
  const unpriced = makeEmbedder(setup(GEMINI, { fetch: net2.fetch, ledger }));
  if (!unpriced.ok) throw new Error(unpriced.why);
  expect(await unpriced.meter.price()).toBe("not-yet");
  await unpriced.embedder.embed({ texts: ["a"] });
  expect(await unpriced.meter.price()).toBe("not-known");
  await expect(unpriced.embedder.embed({ texts: ["b"] })).rejects.toMatchObject({ kind: "refused-by-limits" });
  expect(net2.seen).toHaveLength(1);
  // A server started again the same day reads the ledger and refuses too.
  const again = makeEmbedder(setup(GEMINI, { fetch: net2.fetch, ledger }));
  if (!again.ok) throw new Error(again.why);
  await expect(again.embedder.embed({ texts: ["c"] })).rejects.toMatchObject({ kind: "refused-by-limits" });
  expect(net2.seen).toHaveLength(1);
});

test("makeEmbedder: a passing failure is tried again (each try in the ledger); a refusal is not", async () => {
  const ledger = memoryLedger();
  const net = network((n) => (n === 1 ? { status: 503 } : {}));
  const waits: number[] = [];
  const made = makeEmbedder(setup(GEMINI, { fetch: net.fetch, ledger, sleep: async (ms) => void waits.push(ms) }));
  if (!made.ok) throw new Error(made.why);
  await made.embedder.embed({ texts: ["a"] });
  expect([net.seen.length, waits]).toEqual([2, [1_000]]);
  expect(((await ledger.entries()) as LedgerEntry[]).map((e) => e.outcome)).toEqual(["provider-error", "ok"]);
  const bad = network(() => ({ status: 400 }));
  const made2 = makeEmbedder(setup(GEMINI, { fetch: bad.fetch }));
  if (!made2.ok) throw new Error(made2.why);
  await expect(made2.embedder.embed({ texts: ["a"] })).rejects.toMatchObject({ kind: "provider-error", status: 400 });
  expect(bad.seen).toHaveLength(1);
  const down = network(() => ({ status: 529 }));
  const made3 = makeEmbedder(setup(GEMINI, { fetch: down.fetch }));
  if (!made3.ok) throw new Error(made3.why);
  await expect(made3.embedder.embed({ texts: ["a"] })).rejects.toMatchObject({ status: 529 });
  expect(down.seen).toHaveLength(3);
});

test("isTransient, withRetries and estimateUsd, case by case", async () => {
  const cases: Array<[unknown, boolean]> = [
    [new ModelError({ kind: "unreachable", message: "x" }), true],
    [new ModelError({ kind: "provider-error", status: 429, message: "x" }), true],
    [new ModelError({ kind: "provider-error", status: 401, message: "x" }), false],
    [new ModelError({ kind: "refused-by-limits", message: "x" }), false],
    [new Error("x"), false],
  ];
  for (const [e, want] of cases) expect(isTransient(e)).toBe(want);
  let n = 0;
  const flaky: Embedder = { id: "f", embed: async (r) => (++n < 3 ? Promise.reject(new ModelError({ kind: "unreachable", message: "x" })) : fakeEmbedder().embed(r)) };
  await withRetries(flaky, async () => undefined).embed({ texts: ["a"] });
  expect(n).toBe(3);
  expect(estimateUsd({ texts: ["abcd"] }, null)).toBe(0);
  expect(estimateUsd({ texts: ["abcd", ""], images: [undefined, { mediaType: "image/png", data: "x" }] }, 1)).toBeCloseTo((4 + 1_500) / 1_000_000, 12);
});

test("the word searcher answers words for notes and concepts, says meaning is off, and has nothing to update", async () => {
  const w = wordSearcher();
  const a = await w.search(ask("momentum"));
  expect(a).toEqual({ hits: [{ page: "p2", section: null, region: "r1", snippet: "Momentum is conserved", score: 2, by: "words" }], concepts: [], meaning: "off", fallback: null });
  expect((await w.search(ask("rate"))).concepts.map((c) => c.id)).toEqual(["c-derivative"]);
});

test("the embedder gets converted handwriting as text only, a kept picture as a picture, and nothing of unconverted ink", async () => {
  const ink = { blob: "ink-png", width: 120, height: 90 };
  const at = (id: string, more: Partial<Region>): Region => ({ id, page: "p9", rect: { x: 0, y: 0, w: 10, h: 10 }, state: "converted", strokeIds: ["s"], created: 0, changed: 0, ...more });
  const docs = regionDocs("p9", [
    at("latex", { image: ink, result: { kind: "latex", latex: "\\nabla \\cdot E = \\rho" } }),
    at("graph", { image: ink, result: { kind: "graph", graph: { nodes: [{ id: "a", label: "charge" }, { id: "b", label: "field" }], edges: [{ from: "a", to: "b", label: "makes" }] } } }),
    at("photo", { title: "Lab bench photo", image: { blob: "blob-1", width: 8, height: 8 }, result: { kind: "image" } }),
    at("raw", { state: "ink" }),
    at("failed", { state: "failed", image: { blob: "raw-ink", width: 8, height: 8 }, error: "the reader failed" }),
  ]);
  const asked: string[] = [];
  const fake = fakeEmbedder();
  const clock = manualClock();
  const s = await meaningSearcher({
    embedder: fake,
    files: memoryIndexFiles(),
    docs: async () => docs,
    picture: async (k) => (asked.push(k), k === "blob-1" ? PICTURE : new Uint8Array([137, 80, 78, 71, 9])),
    schedule: clock.schedule,
    log: () => undefined,
  });
  s.changed();
  clock.fire();
  await s.idle();
  const sent = fake.requests.flatMap((r) => r.texts.map((text, i) => ({ text, image: r.images?.[i]?.data })));
  expect(sent).toEqual([
    { text: "\\nabla \\cdot E = \\rho", image: undefined },
    { text: "charge\nfield\nmakes", image: undefined },
    { text: "Lab bench photo", image: PICTURE_B64 },
  ]);
  // Only the kept picture's bytes were ever read; the ink pictures were never even loaded.
  expect(asked).toEqual(["blob-1"]);
  const hit = (await s.search({ docs, concepts: [], query: "rho", mode: "both", limit: 10 })).hits[0];
  expect(hit).toMatchObject({ page: "p9", region: "latex" });
  expect(hit?.picture).toBeUndefined();
});

test("kept explainers are indexed as a group of their own, by title, gist and step ideas (text only), and found by meaning", async () => {
  const clock = manualClock();
  const X = [{ id: "x1", title: "Chain rule", text: "Chain rule\nx^2\nsaid aloud", meaning: "Rates multiply along a chain" }];
  const seen: string[] = [];
  const vectors = (text: string, image: { data: string } | undefined): number[] | undefined => (seen.push(text), text === "Rates multiply along a chain" ? axis(6) : text === "gears turning" ? axis(6, 0.1) : vectorOf(text, image));
  const s = await meaningSearcher({ embedder: fakeEmbedder({ vectorOf: vectors }), files: memoryIndexFiles(), docs: async () => DOCS, concepts: async () => CONCEPTS, explainers: async () => X, schedule: clock.schedule, log: () => undefined });
  s.changed();
  clock.fire();
  await s.idle();
  expect(seen).toContain("Rates multiply along a chain");
  expect(seen).not.toContain("Chain rule\nx^2\nsaid aloud");
  // An explainer is not a note in the status (the picture region, with no picture reader here, has nothing to send).
  expect(s.status()).toMatchObject({ notes: 2, concepts: 2 });
  const found = await s.search({ ...ask("gears turning", "meaning"), explainers: X });
  expect(found.explainers).toEqual([{ id: "x1", title: "Chain rule", snippet: "Rates multiply along a chain", score: expect.any(Number), by: "meaning" }]);
  expect(found.hits).toEqual([]);
  // By words, its words are found; an answer asked with no explainers has no such group.
  expect((await s.search({ ...ask("chain", "words"), explainers: X })).explainers?.map((x) => [x.id, x.by])).toEqual([["x1", "words"]]);
  expect("explainers" in (await s.search(ask("gears turning", "meaning")))).toBe(false);
  expect(explainerMeaning({ id: "y", title: "Only a title", text: "" })).toBe("Only a title");
});
