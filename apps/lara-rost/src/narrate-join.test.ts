import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { join } from "node:path";
import type { Joiner } from "./join.ts";
import { narrate, type SpeakFn } from "./narrate.ts";

afterAll(removeTempDirs);

test("with a joiner, the scene file and its marks follow the joined parts", async () => {
  const out = join(await tempDir("rost-narrate-join-"), "out");
  const speak: SpeakFn = async (_voice, text) => ({ clip: { audio: new TextEncoder().encode(text), mediaType: "audio/mp4", seconds: 9 }, format: "m4a" });
  const joiner: Joiner = async (parts, format) => {
    expect(format).toBe("m4a");
    return { audio: new Uint8Array([parts.length]), mediaType: "audio/mp4", seconds: 3.1, partSeconds: [1, 2] };
  };
  const n = await narrate({ sentences: ["A.", "B."], voice: "mac:Samantha", speak, outDir: out, join: joiner });
  expect(n.audio).toEqual({
    src: "scene.m4a",
    marks: [
      { sentence: 0, start: 0, end: 1 },
      { sentence: 1, start: 1, end: 3 },
    ],
    duration: 3.1,
  });
  expect(n.marks).toEqual(n.audio?.marks ?? []);
  expect(n.seconds).toBe(3.1);
  expect(Array.from(await readFile(join(out, "scene.m4a")))).toEqual([2]);
});
