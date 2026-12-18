import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeIndex, emptyIndex, encodeIndex, updateIndex } from "karta";
import { type Embedder, fakeEmbedder, memoryLedger, ModelError } from "uttag";
import { type IndexFiles, makeEmbedder, meaningSearcher, nodeIndexFiles, type Schedule, withoutDimensions, wordSearcher } from "./meaning.ts";
import type { SearchDoc } from "./search.ts";

/** An embedder that refuses the dimensions field, as text-embedding-ada-002 and many OpenRouter models do. */
function noDimensions(inner: Embedder): Embedder {
  return {
    id: inner.id ?? "x",
    embed: async (r) => {
      if (r.dimensions !== undefined) throw new ModelError({ kind: "provider-error", status: 400, message: "this model does not take dimensions" });
      return inner.embed(r);
    },
  };
}

test("withoutDimensions: a model that refuses dimensions is never sent them", async () => {
  const docs = ["a", "b", "c"].map((t) => ({ id: t, kind: "section" as const, text: "text " + t }));
  await expect(noDimensions(fakeEmbedder()).embed({ texts: ["a"], dimensions: 8 })).rejects.toBeInstanceOf(ModelError);
  expect((await withoutDimensions(noDimensions(fakeEmbedder())).embed({ texts: ["a"], dimensions: 8 })).vectors.length).toBe(1);
  const wrapped = await updateIndex(undefined, docs, withoutDimensions(noDimensions(fakeEmbedder())), { batchSize: 1 });
  expect([wrapped.embedded, wrapped.error]).toEqual([["a", "b", "c"], undefined]);
});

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
  return { schedule, fire, live: () => timers.filter((t) => t.live).length };
}

// Vectors chosen so "impulse" is near the momentum text and far from the rest.
const VECTORS: Record<string, number[]> = {
  "Newton's second law: force equals mass times acceleration": [1, 0, 0, 0, 0, 0, 0, 0],
  "Momentum is conserved": [0, 1, 0, 0, 0, 0, 0, 0],
  impulse: [0, 0.9, 0.1, 0, 0, 0, 0, 0],
  force: [0.95, 0.05, 0, 0, 0, 0, 0, 0],
};
const DOCS: SearchDoc[] = [
  { page: "p1", section: "s1", text: "Newton's second law: force equals mass times acceleration" },
  { page: "p2", section: null, region: "r1", text: "Momentum is conserved" },
];

async function searcher(files = memoryIndexFiles(), embedder: Embedder = fakeEmbedder({ vectors: VECTORS })) {
  const clock = manualClock();
  const lines: string[] = [];
  let reads = 0;
  const s = await meaningSearcher({ embedder, files, docs: async () => (reads++, DOCS), schedule: clock.schedule, log: (l) => lines.push(l) });
  return { s, clock, lines, files, reads: () => reads };
}

test("changes are debounced on the given clock: many changes, one update, written once", async () => {
  const t = await searcher();
  t.s.changed();
  t.s.changed();
  t.s.changed();
  expect([t.clock.live(), t.reads(), t.files.writes]).toEqual([1, 0, 0]);
  t.clock.fire();
  await t.s.idle();
  expect([t.reads(), t.files.writes]).toEqual([1, 1]);
  const stored = JSON.parse(t.files.held!.header) as { items: Array<{ id: string }>; bodySha256?: unknown };
  expect(stored.items.map((i) => i.id)).toEqual(["section:p1/s1", "reading:region:p2/r1"]);
});

test("search by meaning finds a region with no word in common, and names it as a region", async () => {
  const t = await searcher();
  t.s.changed();
  t.clock.fire();
  await t.s.idle();
  expect(t.s.meaning).toBe("on");
  const meaning = await t.s.search(DOCS, "impulse", "meaning", 10);
  expect(meaning[0]).toMatchObject({ page: "p2", section: null, region: "r1", snippet: "Momentum is conserved", by: "meaning" });
  expect(await t.s.search(DOCS, "impulse", "words", 10)).toEqual([]);
  const both = await t.s.search(DOCS, "impulse", "both", 10);
  expect(both.map((h) => [h.region ?? h.section, h.by])[0]).toEqual(["r1", "meaning"]);
  const force = await t.s.search(DOCS, "force", "both", 10);
  expect(force[0]).toMatchObject({ page: "p1", section: "s1", by: "both" });
});

test("when the embedder fails at search time, words still answer", async () => {
  const t = await searcher(memoryIndexFiles(), fakeEmbedder({ vectors: VECTORS, failOn: { 2: new ModelError({ kind: "unreachable", message: "offline" }), 3: new ModelError({ kind: "unreachable", message: "offline" }) } }));
  t.s.changed();
  t.clock.fire();
  await t.s.idle();
  expect((await t.s.search(DOCS, "force", "both", 10)).map((h) => [h.section, h.by])).toEqual([["s1", "words"]]);
  expect((await t.s.search(DOCS, "force", "meaning", 10)).map((h) => [h.section, h.by])).toEqual([["s1", "words"]]);
});

test("a stored index of another model, or one that does not read, is built again", async () => {
  const other = encodeIndex({ ...emptyIndex("another-model", 8), items: [] });
  const a = await searcher(memoryIndexFiles(other));
  expect(a.lines).toEqual(["lara-server: the search index holds another model's vectors; it is built again"]);
  const b = await searcher(memoryIndexFiles({ header: "{", body: new Uint8Array() }));
  expect(b.lines).toEqual(["lara-server: the search index does not read; it is built again"]);
});

test("index files: written whole, read back; a header beside another body is not used", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lara-index-"));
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

test("makeEmbedder: off without the flag or the key; the key is read at each call and dimensions are never sent", async () => {
  const base = { ledger: memoryLedger(), now: () => 0, maxUsdPerDay: 1, estimateUsdPerCall: 0.01, onLedgerError: () => undefined };
  expect(makeEmbedder({ ...base, spec: null, env: () => undefined })).toMatchObject({ ok: false });
  expect(makeEmbedder({ ...base, spec: { provider: "openai", model: "m" }, env: () => undefined })).toEqual({ ok: false, why: "OPENAI_API_KEY is not set in the server's environment" });
  let key = "first-key-made-in-memory";
  const seen: Array<{ url: string; auth: string | null; body: Record<string, unknown> }> = [];
  const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0] }], model: "m", usage: { prompt_tokens: 1 } }), { status: 200 });
  }) as typeof fetch;
  const made = makeEmbedder({ ...base, spec: { provider: "openrouter", model: "m" }, env: (n) => (n === "OPENROUTER_API_KEY" ? key : undefined), fetch: fetchFake });
  if (!made.ok) throw new Error(made.why);
  await made.embedder.embed({ texts: ["a"], dimensions: 2 });
  key = "second-key-made-in-memory";
  await made.embedder.embed({ texts: ["b"] });
  expect(seen.map((s) => [s.url, s.auth, "dimensions" in s.body])).toEqual([
    ["https://openrouter.ai/api/v1/embeddings", "Bearer first-key-made-in-memory", false],
    ["https://openrouter.ai/api/v1/embeddings", "Bearer second-key-made-in-memory", false],
  ]);
});

test("makeEmbedder: its own daily cap refuses a call before it is sent", async () => {
  let sent = 0;
  const fetchFake = (async () => {
    sent += 1;
    return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }], model: "m", usage: { prompt_tokens: 1 } }), { status: 200 });
  }) as unknown as typeof fetch;
  const made = makeEmbedder({ spec: { provider: "openai", model: "m" }, env: () => "k", ledger: memoryLedger(), now: () => 0, maxUsdPerDay: 0.015, estimateUsdPerCall: 0.01, onLedgerError: () => undefined, fetch: fetchFake });
  if (!made.ok) throw new Error(made.why);
  await made.embedder.embed({ texts: ["a"] });
  await expect(made.embedder.embed({ texts: ["b"] })).rejects.toMatchObject({ kind: "refused-by-limits" });
  expect(sent).toBe(1);
});

test("the word searcher answers words, says meaning is off, and has nothing to update", async () => {
  const w = wordSearcher();
  expect(w.meaning).toBe("off");
  expect(await w.search(DOCS, "momentum", "meaning", 10)).toEqual([{ page: "p2", section: null, region: "r1", snippet: "Momentum is conserved", score: 2, by: "words" }]);
});
