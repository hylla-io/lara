import { describe, expect, test } from "bun:test";
import type { VectorIndex } from "karta";
import { fakeEmbedder, ModelError } from "uttag";
import { conceptsByWords, findAbout } from "./search.ts";
import { trigGraph } from "./test-graph.ts";

const index: VectorIndex = {
  model: "fake-embedder", dimensions: 2,
  items: [
    { id: "trig/angle", kind: "concept", textHash: "a", vector: Float32Array.from([1, 0]) },
    { id: "trig/unit-circle", kind: "concept", textHash: "b", vector: Float32Array.from([0, 1]) },
  ],
};

describe("search for a free question", () => {
  test("by words: content words of the question, title words first", () => {
    // "one" alone also finds the two concepts whose one line holds it, below the rest.
    expect(conceptsByWords(trigGraph(), "Why is sine squared plus cosine squared one?")).toEqual([
      "trig/pythagorean-identity", "trig/sine-cosine", "trig/angle", "trig/unit-circle",
    ]);
    expect(conceptsByWords(trigGraph(), "what is the")).toEqual([]);
  });

  test("by meaning, joined with the words", async () => {
    const embedder = fakeEmbedder({ dimensions: 2, vectors: { "how far does it turn": [0.9, 0.1] } });
    // The unit circle's vector is far from the question's (cosine about 0.11): below the bar, it is not given at all.
    expect(await findAbout(trigGraph(), "how far does it turn", { meaning: { index, embedder } })).toEqual(["trig/angle"]);
    expect(embedder.requests[0]?.texts).toEqual(["how far does it turn"]);
  });

  test("when the meaning search fails, words answer alone", async () => {
    const embedder = fakeEmbedder({ dimensions: 2, failOn: { 1: new ModelError({ kind: "unreachable", message: "offline" }) } });
    expect(await findAbout(trigGraph(), "unit circle", { meaning: { index, embedder } })).toEqual(["trig/unit-circle", "trig/sine-cosine"]);
  });
});
