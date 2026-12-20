import { describe, expect, test } from "bun:test";
import { cachedNarrator, type CacheEdges, type Clip, fakeNarrator, joinWavs, narrationKey, type Narrator, readWav, silenceWav, wavMs } from "./narration.ts";
import { estimateMs } from "./timing.ts";

describe("the fake narrator", () => {
  test("says nothing for as long as the sentence would take", async () => {
    const s = "Open the menu and tap Paper.";
    const clip = await fakeNarrator().speak(s);
    expect(clip.ext).toBe("wav");
    expect(Math.abs(clip.ms - estimateMs(s))).toBeLessThanOrEqual(1);
    const w = readWav(clip.audio);
    expect(w.rate).toBe(8000);
    expect(w.data.every((b) => b === 0x80)).toBe(true);
  });
  test("joins a step's sentences and says where each one is", async () => {
    const n = fakeNarrator();
    const j = await n.join([await n.speak("One two three four five six."), await n.speak("Seven.")]);
    expect(j.partMs.length).toBe(2);
    expect(Math.abs(j.ms - (j.partMs[0]! + j.partMs[1]!))).toBeLessThanOrEqual(1);
  });
  test("WAV parts in different formats are not joined", () => {
    expect(() => joinWavs([silenceWav(100, 8000), silenceWav(100, 16000)])).toThrow();
    expect(wavMs(silenceWav(1500))).toBe(1500);
  });
});

/** A disk in memory. */
function memory(): CacheEdges & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return { files, read: async (p) => files.get(p) ?? null, write: async (p, b) => void files.set(p, b) };
}

/** A narrator that counts its calls: the paid voice's place in a test. */
function counting(): Narrator & { calls: string[] } {
  const calls: string[] = [];
  const inner = fakeNarrator();
  return { voice: "openrouter:hexgrad/kokoro-82m:af_heart", calls, speak: async (s): Promise<Clip> => (calls.push(s), inner.speak(s)), join: inner.join };
}

describe("the cache", () => {
  test("is keyed on the voice and the sentence's text", () => {
    const k = narrationKey("v", "Tap Paper.");
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(narrationKey("v", "  Tap Paper. ")).toBe(k);
    expect(narrationKey("v", "Tap paper.")).not.toBe(k);
    expect(narrationKey("w", "Tap Paper.")).not.toBe(k);
  });
  test("an unchanged sentence is never made twice; a changed one is", async () => {
    const disk = memory();
    const paid = counting();
    const a = cachedNarrator(paid, "/c", disk);
    await a.speak("Tap Paper.");
    await a.speak("Pick a colour.");
    // Another run, the same folder: only the new sentence is made.
    const b = cachedNarrator(paid, "/c", disk);
    expect(await b.has("Tap Paper.")).toBe(true);
    await b.speak("Tap Paper.");
    await b.speak("Pick a colour and a ruling.");
    expect(paid.calls).toEqual(["Tap Paper.", "Pick a colour.", "Pick a colour and a ruling."]);
    expect(b.counts()).toEqual({ hits: 1, made: 1 });
  });
  test("a damaged entry is made again, not trusted", async () => {
    const disk = memory();
    const paid = counting();
    const n = cachedNarrator(paid, "/c", disk);
    await n.speak("One.");
    for (const k of disk.files.keys()) if (k.endsWith(".json")) disk.files.set(k, new TextEncoder().encode("{"));
    await cachedNarrator(paid, "/c", disk).speak("One.");
    expect(paid.calls).toEqual(["One.", "One."]);
  });
});
