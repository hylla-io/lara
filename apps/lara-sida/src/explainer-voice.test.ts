import { describe, expect, test } from "bun:test";
import { demoScenes } from "@hylla-io/paj/demo";
import { sentencesOf } from "@hylla-io/paj";
import { addLabel, CLIP_BASE, MAKE_FAILED, narratedScene, NO_ANSWER, priceText, progressWords, readJob, readList, readState, refusalWords, shownUnder, voiceLine } from "./explainer-voice.ts";

const voice = { id: "openrouter:hexgrad/kokoro-82m:af_heart", name: "af_heart" };

describe("explainer voice words", () => {
  test("prices read plainly", () => {
    expect(priceText(0)).toBe("free");
    expect(priceText(0.0012)).toBe("$0.0012");
    expect(priceText(0.001)).toBe("$0.001");
    expect(priceText(0.00001)).toBe("$0.0001");
    expect(priceText(0.5)).toBe("$0.5");
    expect(priceText(1)).toBe("$1.00");
    expect(addLabel("af_heart", 0.0012)).toBe("Add voice: af_heart, $0.0012");
    expect(addLabel("Albert", 0)).toBe("Add voice: Albert, free");
    expect(voiceLine("af_heart")).toBe("Voice: af_heart");
  });

  test("progress and refusals in plain words", () => {
    expect(progressWords({ state: "making", total: 5, progress: [1, 2] })).toBe("Making the voice: 2 of 5 sentences.");
    expect(progressWords({ state: "making", total: 1, progress: [] })).toBe("Making the voice: 0 of 1 sentence.");
    expect(progressWords({ state: "done", total: 1, progress: [1] })).toBe("Voice made.");
    expect(progressWords({ state: "failed", total: 1, progress: [] })).toBe(MAKE_FAILED);
    expect(refusalWords(null, null)).toBe(NO_ANSWER);
    expect(refusalWords(402, {})).toContain("spending limit");
    expect(refusalWords(409, {})).toContain("price changed");
    expect(refusalWords(400, { reason: "missing-key" })).toContain("not set up");
    expect(refusalWords(502, { error: "lara-rost: boom" })).toBe(MAKE_FAILED);
  });

  test("answers are read, and a wrong shape is null", () => {
    expect(readState({ setUp: false, voice, message: "x" })).toEqual({ setUp: false, voice, message: "x" });
    expect(readState({ setUp: true, voice, narration: null, estimateUsd: 0.001, where: "w" })).toEqual({ setUp: true, voice, narration: null, estimateUsd: 0.001, where: "w" });
    expect(readState({ setUp: true, voice, narration: { id: 3 }, estimateUsd: 0, where: "w" })).toBe(null);
    expect(readState({ setUp: true, voice })).toBe(null);
    expect(readState(null)).toBe(null);
    const list = readList({ chosen: voice.id, sampleText: "Hi.", rows: [{ voice: voice.id, name: "af_heart", about: "a", filter: "en-us rec", sceneUsd: 0.001, sampleUsd: 0.0001 }, { bad: 1 }], chips: [{ key: "rec", label: "Recommended", count: 2 }] });
    expect(list?.rows).toHaveLength(1);
    expect(list?.chips).toHaveLength(1);
    expect(readList({})).toBe(null);
    expect(readJob({ state: "making", total: 2, progress: [] })).toEqual({ state: "making", total: 2, progress: [] });
    expect(readJob({ state: "other", total: 2, progress: [] })).toBe(null);
  });

  test("a made narration gives paj's scene its audio from the clip route; other words give null", () => {
    const scene = demoScenes[0]!;
    const sentences = sentencesOf(scene.narration);
    const src = "a".repeat(64) + ".mp3";
    const marks = sentences.map((_, i) => ({ sentence: i, start: i * 2, end: i * 2 + 2 }));
    const clips = sentences.map((text, i) => ({ sentence: i, text, file: "b".repeat(64) + ".mp3", seconds: 2 }));
    const narrated = narratedScene(scene, { audio: { src, marks, duration: sentences.length * 2 }, clips });
    expect(narrated).not.toBe(null);
    expect(JSON.stringify(narrated!.narration)).toContain(CLIP_BASE + src);
    expect(narratedScene(scene, { audio: { src, marks, duration: 2 }, clips: clips.map((c) => ({ ...c, text: "Other words." })) })).toBe(null);
  });

  test("chips show their rows", () => {
    expect(shownUnder("en-gb rec", "rec")).toBe(true);
    expect(shownUnder("en-gb", "en-us")).toBe(false);
    expect(shownUnder("other mac", "all")).toBe(true);
  });
});
