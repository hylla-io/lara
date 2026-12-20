import { describe, expect, test } from "bun:test";
import { demoScenes } from "@hylla-io/paj/demo";
import { sentencesOf } from "@hylla-io/paj";
import { aboutPrice, newVoiceLabel, readNewVoice, updateLabel, updatingWords, voiceMadeWords, VOICE_UPDATED, addLabel, CLIP_BASE, MAKE_FAILED, narratedScene, NO_ANSWER, priceText, progressWords, readJob, readList, readState, refusalWords, shownUnder, voiceLine } from "./explainer-voice.ts";

const voice = { id: "openrouter:hexgrad/kokoro-82m:af_heart", name: "Heart" };

describe("explainer voice words", () => {
  test("prices read plainly", () => {
    expect(priceText(0)).toBe("free");
    expect(priceText(0.0012)).toBe("under a cent");
    expect(priceText(0.001)).toBe("under a cent");
    expect(priceText(0.012)).toBe("$0.01");
    expect(priceText(0.5)).toBe("$0.50");
    expect(priceText(1)).toBe("$1.00");
    expect(addLabel("Heart", 0.0012)).toBe("Add voice: Heart, under a cent");
    for (const usd of [0.00001, 0.0012, 0.0099, 0.0123]) expect(priceText(usd)).not.toMatch(/\$0\.0\d\d/);
    expect(addLabel("Albert", 0)).toBe("Add voice: Albert, free");
    expect(voiceLine("Heart")).toBe("Voice: Heart");
  });

  test("progress and refusals in plain words", () => {
    expect(progressWords({ state: "making", total: 5, progress: [1, 2] })).toBe("Making the voice: 2 of 5");
    expect(progressWords({ state: "making", total: 1, progress: [] })).toBe("Making the voice: 0 of 1");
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
    const list = readList({ chosen: voice.id, sampleText: "Hi.", rows: [{ voice: voice.id, name: "Heart", about: "a", filter: "en-us rec", sceneUsd: 0.001, sampleUsd: 0.0001 }, { bad: 1 }], chips: [{ key: "rec", label: "Recommended", count: 2 }] });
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

describe("voice at creation, updates and the price after", () => {
  test("the price before making is said at a glance", () => {
    expect(aboutPrice(0.0055)).toBe("under a cent");
    expect(aboutPrice(0.0123)).toBe("about $0.01");
    expect(aboutPrice(0.02)).toBe("about $0.02");
    expect(aboutPrice(1)).toBe("about $1.00");
    expect(aboutPrice(0)).toBe("free");
    expect(newVoiceLabel("Heart", 0.0055)).toBe("With voice: Heart · under a cent");
  });

  test("the new voice's answer is read, or refused", () => {
    expect(readNewVoice({ setUp: true, voice: { id: "v", name: "Heart" }, on: true, aboutUsd: 0.005, where: "w", sentences: ["A."] })).toEqual({ setUp: true, voice: { id: "v", name: "Heart" }, on: true, aboutUsd: 0.005, where: "w", sentences: ["A."] });
    expect(readNewVoice({ setUp: true, voice: { id: "v", name: "Heart" }, on: true, aboutUsd: 0.005, where: "w" })).toBe(null);
    expect(readNewVoice({ setUp: false, voice: { id: "v", name: "Heart" }, message: "m" })).toEqual({ setUp: false, voice: { id: "v", name: "Heart" }, message: "m" });
    expect(readNewVoice({ setUp: true, voice: { id: "v", name: "Heart" }, on: "yes", aboutUsd: 0.005, where: "w" })).toBe(null);
    expect(readNewVoice(null)).toBe(null);
  });

  test("a state that is being updated, or older, is read; the job's real price comes from its receipt", () => {
    const base = { setUp: true, voice: { id: "v", name: "Heart" }, narration: null, estimateUsd: 0.001, where: "w" };
    expect(readState({ ...base, updating: { id: "n-1", total: 19 } })).toMatchObject({ updating: { id: "n-1", total: 19 } });
    expect(readState({ ...base, older: true })).toMatchObject({ older: true });
    expect(readState(base)).not.toHaveProperty("updating");
    expect(readJob({ state: "done", total: 2, progress: [1, 2], made: { receipt: { chargedUsd: 0.0052 } } })).toMatchObject({ chargedUsd: 0.0052 });
    expect(readJob({ state: "making", total: 2, progress: [] })).not.toHaveProperty("chargedUsd");
  });

  test("the words of an update and of a voice just made", () => {
    expect(updatingWords({ state: "making", total: 24, progress: [1, 2, 3] })).toBe("Updating the voice: 3 of 24");
    expect(updatingWords({ state: "done", total: 24, progress: [] })).toBe(VOICE_UPDATED);
    expect(updateLabel("Heart", 0.0123)).toBe("Update voice: Heart, $0.01");
    expect(voiceMadeWords(0.0052)).toBe("Voice made for under a cent.");
    expect(voiceMadeWords(0)).toBe("Voice made, at no cost.");
    expect(voiceMadeWords(undefined)).toBe("Voice made.");
  });
});
