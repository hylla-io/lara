import { describe, expect, test } from "bun:test";
import {
  decodeIndex, emptyIndex, encodeIndex, type IndexText, searchText, searchVectors, type TextEmbedder, textHash, unit, updateIndex,
  type VectorIndex, VectorModelError,
} from "./vector-index.ts";

/** A hand-written embedder: fixed vectors by text, and every call recorded. */
function embedder(table: Record<string, number[]>, options: { id?: string; replyModel?: string; failOn?: number } = {}) {
  const calls: string[][] = [];
  const e: TextEmbedder & { calls: string[][] } = {
    ...(options.id !== undefined ? { id: options.id } : {}),
    calls,
    async embed(request) {
      calls.push([...request.texts]);
      if (options.failOn === calls.length) throw new Error("embedder down");
      const vectors = request.texts.map((t) => {
        const v = table[t];
        if (v === undefined) throw new Error(`no vector for ${t}`);
        return Float32Array.from(v);
      });
      return { vectors, model: options.replyModel ?? options.id ?? "m" };
    },
  };
  return e;
}

const table = { alpha: [1, 0, 0], beta: [0, 1, 0], gamma: [0, 0, 1], "alpha two": [2, 0.2, 0], q: [1, 0.1, 0] };
const items = (...xs: [string, string][]): IndexText[] => xs.map(([id, text]) => ({ id, kind: "section", text }));

describe("updateIndex", () => {
  test("embeds new and changed texts only, keeps the rest, drops what is gone", async () => {
    const e = embedder(table, { id: "m" });
    const first = await updateIndex(undefined, items(["a", "alpha"], ["b", "beta"], ["c", "gamma"]), e, { batchSize: 2 });
    expect(e.calls).toEqual([["alpha", "beta"], ["gamma"]]);
    expect(first.index?.model).toBe("m");
    expect(first.index?.dimensions).toBe(3);
    const second = await updateIndex(first.index, items(["a", "alpha two"], ["b", "beta"], ["d", "gamma"]), e);
    expect(e.calls.at(-1)).toEqual(["alpha two", "gamma"]);
    expect(second.embedded).toEqual(["a", "d"]);
    expect(second.kept).toEqual(["b"]);
    expect(second.removed).toEqual(["c"]);
    expect(second.index?.items.map((i) => i.id)).toEqual(["a", "b", "d"]);
    expect(second.index?.items[0]?.textHash).toBe(textHash("alpha two"));
    // Stored vectors have unit length.
    expect(Math.hypot(...(second.index?.items[0]?.vector ?? []))).toBeCloseTo(1, 6);
    const third = await updateIndex(second.index, items(["a", "alpha two"], ["b", "beta"], ["d", "gamma"]), e);
    expect(third.embedded).toEqual([]);
    expect(e.calls).toHaveLength(3);
  });

  test("refuses to mix models or lengths", async () => {
    const index: VectorIndex = { ...emptyIndex("m", 3), items: [] };
    const cases: { name: string; run: () => Promise<unknown>; sent: () => number }[] = [];
    const other = embedder(table, { id: "other" });
    cases.push({ name: "embedder id", run: () => updateIndex(index, items(["a", "alpha"]), other), sent: () => other.calls.length });
    const noId = embedder(table, { replyModel: "other" });
    cases.push({ name: "reply model", run: async () => { const r = await updateIndex(index, items(["a", "alpha"]), noId); throw r.error; }, sent: () => 0 });
    const short = embedder({ alpha: [1, 0] }, { id: "m" });
    cases.push({ name: "reply length", run: async () => { const r = await updateIndex(index, items(["a", "alpha"]), short); throw r.error; }, sent: () => 0 });
    cases.push({ name: "dimensions option", run: () => updateIndex(index, items(["a", "alpha"]), embedder(table, { id: "m" }), { dimensions: 8 }), sent: () => 0 });
    for (const c of cases) {
      const error = await c.run().catch((e: unknown) => e);
      expect(error instanceof VectorModelError, c.name).toBe(true);
      expect(c.sent(), c.name).toBe(0);
    }
  });

  test("a failed batch keeps the batches before it, and old vectors stay under their old hash", async () => {
    const e = embedder(table, { id: "m" });
    const first = await updateIndex(undefined, items(["a", "alpha"], ["b", "beta"]), e);
    const failing = embedder(table, { id: "m", failOn: 2 });
    const r = await updateIndex(first.index, items(["a", "gamma"], ["b", "alpha two"], ["c", "q"]), failing, { batchSize: 1 });
    expect((r.error as Error).message).toBe("embedder down");
    expect(r.embedded).toEqual(["a"]);
    expect(r.index?.items.map((i) => [i.id, i.textHash])).toEqual([
      ["a", textHash("gamma")],
      ["b", textHash("beta")],
    ]);
    const retry = await updateIndex(r.index, items(["a", "gamma"], ["b", "alpha two"], ["c", "q"]), e);
    expect(retry.embedded).toEqual(["b", "c"]);
  });

  test("skips empty texts, and refuses an id wanted twice", async () => {
    const e = embedder(table, { id: "m" });
    const r = await updateIndex(undefined, items(["a", "alpha"], ["b", "  "]), e);
    expect(r.index?.items.map((i) => i.id)).toEqual(["a"]);
    expect(e.calls).toEqual([["alpha"]]);
    await expect(updateIndex(undefined, items(["a", "alpha"], ["a", "beta"]), e)).rejects.toThrow("wanted twice");
    expect((await updateIndex(undefined, [], e)).index).toBeUndefined();
  });
});

describe("search", () => {
  const index = (): VectorIndex => ({
    model: "m",
    dimensions: 3,
    items: [
      { id: "a", kind: "section", textHash: "", vector: unit([1, 0, 0]) },
      { id: "b", kind: "concept", textHash: "", vector: unit([1, 1, 0]) },
      { id: "c", kind: "reading", textHash: "", vector: unit([0, 0, 1]) },
      { id: "d", kind: "section", textHash: "", vector: unit([1, 0, 0]) },
    ],
  });

  test("ranks by cosine, ties by id, and filters kinds", () => {
    const cases: { k?: number; kinds?: ("section" | "concept" | "reading")[]; ids: string[] }[] = [
      { ids: ["a", "d", "b", "c"] },
      { k: 2, ids: ["a", "d"] },
      { k: 1, kinds: ["concept", "reading"], ids: ["b"] },
      { k: 0, ids: [] },
    ];
    for (const c of cases) {
      const hits = searchVectors(index(), [3, 0, 0], { ...(c.k !== undefined ? { k: c.k } : {}), ...(c.kinds !== undefined ? { kinds: c.kinds } : {}) });
      expect(hits.map((h) => h.id), JSON.stringify(c)).toEqual(c.ids);
    }
    expect(searchVectors(index(), [1, 0, 0])[0]?.score).toBeCloseTo(1, 6);
    expect(() => searchVectors(index(), [1, 0])).toThrow(VectorModelError);
  });

  test("the large-k path and the small-k path give the same order", () => {
    const big: VectorIndex = {
      model: "m",
      dimensions: 2,
      items: Array.from({ length: 200 }, (_, i) => ({ id: `i${String(i).padStart(3, "0")}`, kind: "passage" as const, textHash: "", vector: unit([Math.cos(i), Math.sin(i)]) })),
    };
    const small = searchVectors(big, [1, 0.3], { k: 5 });
    const all = searchVectors(big, [1, 0.3], { k: 200 }).slice(0, 5);
    expect(small).toEqual(all);
  });

  test("searchText embeds the query with the index's model only", async () => {
    const e = embedder(table, { id: "m" });
    expect((await searchText(index(), e, "q", { k: 1 }))[0]?.id).toBe("a");
    expect(e.calls).toEqual([["q"]]);
    await expect(searchText(index(), embedder(table, { id: "x" }), "q")).rejects.toThrow(VectorModelError);
  });
});

describe("stored form", () => {
  test("round-trips through a JSON header and a float32 body", async () => {
    const r = await updateIndex(undefined, items(["a", "alpha"], ["b", "alpha two"]), embedder(table, { id: "m" }));
    const index = r.index as VectorIndex;
    const { header, body } = encodeIndex(index);
    expect(body.length).toBe(2 * 3 * 4);
    const parsed = JSON.parse(header) as Record<string, unknown>;
    expect([parsed.format, parsed.model, parsed.dimensions, parsed.count, parsed.body]).toEqual(["karta-vectors", "m", 3, 2, "float32-le"]);
    // An unaligned copy of the body still reads.
    const shifted = new Uint8Array(body.length + 1).subarray(1);
    shifted.set(body);
    const back = decodeIndex(header, shifted);
    if (!back.ok) throw new Error(back.faults[0]?.message);
    expect(back.value.items.map((i) => [i.id, i.kind, i.textHash, [...i.vector]])).toEqual(index.items.map((i) => [i.id, i.kind, i.textHash, [...i.vector]]));
  });

  test("refuses a header and body that disagree", () => {
    const { header, body } = encodeIndex({ model: "m", dimensions: 2, items: [{ id: "a", kind: "section", textHash: "h", vector: unit([1, 1]) }] });
    const h = JSON.parse(header) as Record<string, unknown>;
    const cases: { name: string; header: string; body: Uint8Array; says: string }[] = [
      { name: "not json", header: "{", body, says: "not JSON" },
      { name: "short body", header, body: body.subarray(4), says: "bytes" },
      { name: "count", header: JSON.stringify({ ...h, count: 2 }), body, says: "count" },
      { name: "kind", header: JSON.stringify({ ...h, items: [{ id: "a", kind: "page", textHash: "h" }] }), body, says: "known kind" },
      { name: "format", header: JSON.stringify({ ...h, version: 2 }), body, says: "version 1" },
    ];
    for (const c of cases) {
      const r = decodeIndex(c.header, c.body);
      expect(r.ok, c.name).toBe(false);
      if (!r.ok) expect(r.faults[0]?.message, c.name).toContain(c.says);
    }
  });
});

describe("dimensions are sent only when asked for", () => {
  /** Records each request whole, and refuses "dimensions" as models other than text-embedding-3 do. */
  function strict(lengths = 3) {
    const requests: { texts: readonly string[]; dimensions?: number }[] = [];
    const e: TextEmbedder = {
      id: "m",
      async embed(request) {
        requests.push({ texts: request.texts, ...(request.dimensions !== undefined ? { dimensions: request.dimensions } : {}) });
        if (request.dimensions !== undefined && request.dimensions !== 2) throw new Error("this model takes no dimensions");
        const n = request.dimensions ?? lengths;
        return { vectors: request.texts.map((_, i) => Float32Array.from({ length: n }, (_, j) => (j === i % n ? 1 : 0.5))), model: "m" };
      },
    };
    return { e, requests };
  }

  test("a new index, an update and a search send no dimensions unless the caller asked", async () => {
    const { e, requests } = strict();
    const first = await updateIndex(undefined, items(["a", "alpha"], ["b", "beta"], ["c", "gamma"]), e, { batchSize: 1 });
    expect(first.error).toBeUndefined();
    const second = await updateIndex(first.index, items(["a", "alpha two"], ["b", "beta"], ["c", "gamma"]), e);
    expect(second.error).toBeUndefined();
    expect(await searchText(second.index as VectorIndex, e, "q")).toHaveLength(3);
    expect(requests).toHaveLength(5);
    expect(requests.every((r) => r.dimensions === undefined)).toBe(true);
  });

  test("a reduced size asked for is sent on every call, and the search must ask for it too", async () => {
    const { e, requests } = strict();
    const first = await updateIndex(undefined, items(["a", "alpha"], ["b", "beta"]), e, { batchSize: 1, dimensions: 2 });
    expect(first.index?.dimensions).toBe(2);
    const second = await updateIndex(first.index, items(["a", "alpha two"], ["b", "beta"]), e, { dimensions: 2 });
    expect(second.error).toBeUndefined();
    expect(await searchText(second.index as VectorIndex, e, "q", { dimensions: 2 })).toHaveLength(2);
    expect(requests.map((r) => r.dimensions)).toEqual([2, 2, 2, 2]);
    // Without it, the model's full length comes back and is refused against the index's.
    await expect(searchText(second.index as VectorIndex, e, "q")).rejects.toBeInstanceOf(VectorModelError);
    await expect(searchText(second.index as VectorIndex, e, "q", { dimensions: 3 })).rejects.toBeInstanceOf(VectorModelError);
    const unasked = await updateIndex(second.index, items(["a", "new text"]), e);
    expect(unasked.error).toBeInstanceOf(VectorModelError);
  });
});

describe("non-finite numbers are refused", () => {
  const bad = [NaN, Infinity, -Infinity];
  test("from the embedder, for the index and for a query", async () => {
    for (const x of bad) {
      const e = embedder({ alpha: [1, 0, 0], beta: [x, 0, 0], q: [x, 1, 0] }, { id: "m" });
      const r = await updateIndex(undefined, items(["a", "alpha"], ["b", "beta"]), e);
      expect(r.error, String(x)).toBeInstanceOf(VectorModelError);
      expect(r.index, String(x)).toBeUndefined();
      const good = await updateIndex(undefined, items(["a", "alpha"]), e);
      await expect(searchText(good.index as VectorIndex, e, "q"), String(x)).rejects.toBeInstanceOf(VectorModelError);
      expect(() => searchVectors(good.index as VectorIndex, [x, 0, 0]), String(x)).toThrow(VectorModelError);
    }
  });

  test("when decoding a stored index", () => {
    for (const x of bad) {
      const index: VectorIndex = { model: "m", dimensions: 2, items: [{ id: "a", kind: "section", textHash: "h", vector: Float32Array.from([1, 0]) }] };
      const { header, body } = encodeIndex(index);
      const floats = new Float32Array(body.buffer.slice(0));
      floats[1] = x;
      const r = decodeIndex(header, new Uint8Array(floats.buffer));
      expect(r.ok, String(x)).toBe(false);
      if (!r.ok) expect(r.faults[0]?.message, String(x)).toContain("not a finite number");
    }
  });
});
