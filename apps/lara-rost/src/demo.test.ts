import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";

import { join } from "node:path";
import type { NarrationResult } from "@hylla-io/paj";
import { narrateScenes, slug } from "./demo.ts";
import type { Joiner } from "./join.ts";
import type { SpeakFn } from "./narrate.ts";

afterAll(removeTempDirs);

test("slug makes a plain folder name", () => {
  expect(slug("The unit circle draws a sine wave")).toBe("the-unit-circle-draws-a-sine-wave");
  expect(slug("Completing the square: x² + 6x")).toBe("completing-the-square-x2-6x");
  expect(slug("!!!")).toBe("scene");
  expect(slug("a".repeat(39) + " b")).toBe("a".repeat(39));
});

test("each scene gets a folder with its clips, the joined file and its marks; demo.json lists them", async () => {
  const out = join(await tempDir("rost-demo-"), "out");
  const asked: string[] = [];
  const speak: SpeakFn = async (voice, text) => {
    asked.push(voice + "|" + text);
    return { clip: { audio: new TextEncoder().encode(text), mediaType: "audio/mpeg", seconds: 1 }, format: "mp3" };
  };
  const joiner: Joiner = async (parts) => ({
    audio: new Uint8Array(parts.length),
    mediaType: "audio/mpeg",
    seconds: parts.length * 1.5,
    partSeconds: parts.map(() => 1.5),
  });
  const index = await narrateScenes({
    scenes: [
      { title: "First one", sentences: ["A.", "B."] },
      { title: "Second", sentences: ["C."] },
    ],
    voice: "openrouter:hexgrad/kokoro-82m:af_heart",
    speak,
    join: joiner,
    outDir: out,
  });
  expect(asked).toEqual(["openrouter:hexgrad/kokoro-82m:af_heart|A.", "openrouter:hexgrad/kokoro-82m:af_heart|B.", "openrouter:hexgrad/kokoro-82m:af_heart|C."]);
  expect(index.scenes.map((s) => s.dir)).toEqual(["01-first-one", "02-second"]);
  expect(index.scenes[0]?.narration.audio).toEqual({
    src: "scene.mp3",
    marks: [
      { sentence: 0, start: 0, end: 1.5 },
      { sentence: 1, start: 1.5, end: 3 },
    ],
    duration: 3,
  });
  // What narrate writes is what paj's withNarration reads.
  const forPaj: NarrationResult = index.scenes[0]!.narration;
  expect(forPaj.clips.length).toBe(2);
  expect((await readdir(join(out, "01-first-one"))).sort()).toEqual(["narration.json", "scene.mp3", "sentence-01.mp3", "sentence-02.mp3"]);
  expect(JSON.parse(await readFile(join(out, "demo.json"), "utf8"))).toEqual(JSON.parse(JSON.stringify(index)));
  await expect(narrateScenes({ scenes: [], voice: "v", speak, join: joiner, outDir: out })).rejects.toThrow("no scenes");
});
