import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";

import { join } from "node:path";
import { CACHE_FILE, cacheKey, createClipCache } from "./cache.ts";
import type { Speaker } from "./types.ts";

afterAll(removeTempDirs);

function counting(): Speaker & { calls: number } {
  const s = {
    id: "mac",
    formats: ["m4a"] as const,
    calls: 0,
    async speak() {
      s.calls += 1;
      return { audio: new Uint8Array([7, s.calls]), mediaType: "audio/mp4", seconds: 1.75 };
    },
  };
  return s;
}

const base = { text: "Hello.", voice: "Samantha", format: "m4a" as const };

test("the key changes with every input that shapes the sound", () => {
  const k = cacheKey("mac", base);
  expect(k).toMatch(/^[0-9a-f]{64}$/);
  expect(cacheKey("mac", base)).toBe(k);
  expect(cacheKey("openai:tts-1", base)).not.toBe(k);
  expect(cacheKey("mac", { ...base, voice: "Daniel" })).not.toBe(k);
  expect(cacheKey("mac", { ...base, text: "Hello!" })).not.toBe(k);
  expect(cacheKey("mac", { ...base, speed: 1.1 })).not.toBe(k);
  expect(cacheKey("mac", { ...base, speed: 1 })).toBe(k);
  expect(cacheKey("mac", { ...base, instructions: "Calm and clear." })).not.toBe(k);
  expect(cacheKey("mac", { ...base, instructions: "Calm and clear." })).not.toBe(cacheKey("mac", { ...base, instructions: "Bright." }));
});

test("two identical requests at the same time make one clip and pay once", async () => {
  const dir = join(await tempDir("rost-cache-"), "cache");
  const cache = createClipCache(dir);
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let calls = 0;
  const slow: Speaker = {
    id: "openai:tts-1",
    formats: ["mp3"],
    async speak() {
      calls += 1;
      await gate;
      return { audio: new Uint8Array([9]), mediaType: "audio/mpeg", seconds: 1 };
    },
  };
  const req = { text: "Same.", voice: "nova", format: "mp3" as const };
  const both = Promise.all([cache.speak(slow, req), cache.speak(slow, req)]);
  release();
  const [a, b] = await both;
  expect(calls).toBe(1);
  expect(a).toBe(b);
  // Once settled, the next request reads the disk rather than the finished promise.
  expect((await cache.speak(slow, req)).fromCache).toBe(true);
  expect(calls).toBe(1);
});

test("a failed make is not kept: the next request tries again", async () => {
  const dir = join(await tempDir("rost-cache-"), "cache");
  const cache = createClipCache(dir);
  let calls = 0;
  const flaky: Speaker = {
    id: "mac",
    formats: ["m4a"],
    async speak() {
      calls += 1;
      if (calls === 1) throw new Error("busy");
      return { audio: new Uint8Array([1]), mediaType: "audio/mp4", seconds: 1, words: [{ text: "Hello.", start: 0.1, end: 0.9 }] };
    },
  };
  await expect(cache.speak(flaky, base)).rejects.toThrow("busy");
  expect((await cache.speak(flaky, base)).fromCache).toBe(false);
  // Word timings survive the disk.
  expect((await cache.speak(flaky, base)).clip.words).toEqual([{ text: "Hello.", start: 0.1, end: 0.9 }]);
});

test("the second request is read from disk, not made again", async () => {
  const dir = join(await tempDir("rost-cache-"), "cache");
  const cache = createClipCache(dir);
  const speaker = counting();
  const first = await cache.speak(speaker, base);
  const second = await cache.speak(speaker, base);
  expect(speaker.calls).toBe(1);
  expect(first.fromCache).toBe(false);
  expect(second.fromCache).toBe(true);
  expect(second.clip).toEqual(first.clip);
  expect(first.fileName).toMatch(CACHE_FILE);
  expect((await readdir(dir)).sort()).toEqual([`${first.key}.json`, first.fileName].sort());
});

test("CACHE_FILE admits only hash-named audio", () => {
  expect(CACHE_FILE.test("a".repeat(64) + ".mp3")).toBe(true);
  for (const bad of ["../x.mp3", "a".repeat(64) + ".json", "a".repeat(63) + ".mp3", "A".repeat(64) + ".mp3", "a".repeat(64) + ".mp3/x"]) {
    expect(CACHE_FILE.test(bad)).toBe(false);
  }
});
