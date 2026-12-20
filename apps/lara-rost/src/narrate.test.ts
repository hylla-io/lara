import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

import { join } from "node:path";
import { marksFromDurations, marksFromParts, narrate, sentencesFromScene, type SpeakFn } from "./narrate.ts";

afterAll(removeTempDirs);

test("marks run back to back from measured durations", () => {
  expect(marksFromDurations([1.5, 2, 0.25])).toEqual([
    { sentence: 0, start: 0, end: 1.5 },
    { sentence: 1, start: 1.5, end: 3.5 },
    { sentence: 2, start: 3.5, end: 3.75 },
  ]);
  expect(marksFromDurations([])).toEqual([]);
});

test("one file per sentence, in order, with a manifest", async () => {
  const out = join(await tempDir("rost-narrate-"), "out");
  const asked: string[] = [];
  const speak: SpeakFn = async (voice, text, options) => {
    asked.push(`${voice}|${text}|${options?.speed ?? 1}`);
    return { clip: { audio: new TextEncoder().encode(text), mediaType: "audio/mp4", seconds: text.length / 10 }, format: "m4a" };
  };
  const n = await narrate({ sentences: [" One. ", "Two two."], voice: "mac:Samantha", speak, outDir: out, speed: 1.1 });
  expect(asked).toEqual(["mac:Samantha|One.|1.1", "mac:Samantha|Two two.|1.1"]);
  expect(n.clips.map((c) => c.file)).toEqual(["sentence-01.m4a", "sentence-02.m4a"]);
  expect(n.marks).toEqual([
    { sentence: 0, start: 0, end: 0.4 },
    { sentence: 1, start: 0.4, end: 1.2000000000000002 },
  ]);
  expect(n.seconds).toBe(n.marks[1]?.end ?? -1);
  expect(await readFile(join(out, "sentence-02.m4a"), "utf8")).toBe("Two two.");
  expect(JSON.parse(await readFile(join(out, "narration.json"), "utf8"))).toEqual(JSON.parse(JSON.stringify(n)));
});

test("refuses an empty scene or an empty sentence", async () => {
  const speak: SpeakFn = async () => {
    throw new Error("not reached");
  };
  await expect(narrate({ sentences: [], voice: "v", speak, outDir: "/nonexistent" })).rejects.toThrow("needs words");
  await expect(narrate({ sentences: ["a", " "], voice: "v", speak, outDir: "/nonexistent" })).rejects.toThrow("needs words");
});

test("a scene file is a list or an object with narration", () => {
  expect(sentencesFromScene(["a", "b"])).toEqual(["a", "b"]);
  expect(sentencesFromScene({ id: "s", narration: ["a"] })).toEqual(["a"]);
  expect(() => sentencesFromScene({ narration: [1] })).toThrow("list of sentences");
  expect(() => sentencesFromScene("a")).toThrow("list of sentences");
});

test("word timings, when the provider sent them, mark each sentence from its first word to its last", () => {
  const words = [
    [{ text: "One", start: 0.2, end: 0.5 }, { text: "two.", start: 0.6, end: 1.1 }],
    undefined,
    [{ text: "Late.", start: 0.3, end: 9 }],
  ];
  expect(marksFromParts([1.5, 2, 1], words)).toEqual([
    { sentence: 0, start: 0.2, end: 1.1 },
    { sentence: 1, start: 1.5, end: 3.5 },
    // A word end past its clip is held to the clip's end.
    { sentence: 2, start: 3.8, end: 4.5 },
  ]);
  expect(marksFromParts([1, 2])).toEqual(marksFromDurations([1, 2]));
});

test("narrate uses the clips' word timings for the marks and keeps them in the manifest", async () => {
  const out = join(await tempDir("rost-narrate-"), "out");
  const asked: (string | undefined)[] = [];
  const speak: SpeakFn = async (_voice, text, options) => {
    asked.push(options?.instructions);
    return { clip: { audio: new TextEncoder().encode(text), mediaType: "audio/mpeg", seconds: 2, words: [{ text, start: 0.25, end: 1.5 }] }, format: "mp3" };
  };
  const n = await narrate({ sentences: ["One.", "Two."], voice: "openrouter:m:v", speak, outDir: out, instructions: "Calm." });
  expect(n.marks).toEqual([
    { sentence: 0, start: 0.25, end: 1.5 },
    { sentence: 1, start: 2.25, end: 3.5 },
  ]);
  expect(n.seconds).toBe(4);
  expect(n.clips[1]?.words).toEqual([{ text: "Two.", start: 0.25, end: 1.5 }]);
  expect(asked).toEqual(["Calm.", "Calm."]);
});
