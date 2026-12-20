import { describe, expect, test } from "bun:test";
import { captionCues, chapterTitle, clock, contentHash, estimateMs, MIN_SENTENCE_MS, paceStep, parseVtt, sentencesOf, STEP_GAP_MS, toVtt, vttTime, wordsIn } from "./timing.ts";

describe("pacing", () => {
  test("a narration is estimated at 165 words a minute", () => {
    expect(wordsIn("Tap Convert to LaTeX.")).toBe(4);
    expect(wordsIn("x² — 2x is one word")).toBe(5);
    // 33 words: 12 seconds at 165 a minute.
    expect(estimateMs(Array.from({ length: 33 }, () => "word").join(" "))).toBe(12_000);
    expect(estimateMs("Right.")).toBe(MIN_SENTENCE_MS);
    expect(() => estimateMs("a", 0)).toThrow();
  });
  test("a step lasts its narration and the gap after it, when its actions are quicker", () => {
    expect(paceStep({ narrationMs: 4000, actionMs: 1000 })).toEqual({ waitMs: 3000 + STEP_GAP_MS, slotMs: 4000 + STEP_GAP_MS });
  });
  test("a step whose actions take longer than its narration waits only for a hold", () => {
    expect(paceStep({ narrationMs: 2000, actionMs: 5000, gapMs: 600 })).toEqual({ waitMs: 0, slotMs: 5000 });
    expect(paceStep({ narrationMs: 2000, actionMs: 5000, holdMs: 800 })).toEqual({ waitMs: 800, slotMs: 5800 });
  });
  test("the hold comes on top of the narration", () => {
    expect(paceStep({ narrationMs: 3000, actionMs: 0, holdMs: 500, gapMs: 0 })).toEqual({ waitMs: 3500, slotMs: 3500 });
  });
});

describe("captions", () => {
  test("sentences are cut at their end marks", () => {
    expect(sentencesOf("Tap it. Then draw!  Is it there? yes")).toEqual(["Tap it.", "Then draw!", "Is it there?", "yes"]);
    expect(sentencesOf("  ")).toEqual([]);
  });
  test("each sentence shows from where it starts in its step's narration, within the step", () => {
    const cues = captionCues([
      { say: "One. Two.", startMs: 1000, endMs: 5000, sentenceMs: [1200, 900] },
      { say: "Three.", startMs: 5000, endMs: 6000, sentenceMs: [1500] },
    ]);
    expect(cues).toEqual([
      { startMs: 1000, endMs: 2200, text: "One." },
      { startMs: 2200, endMs: 3100, text: "Two." },
      { startMs: 5000, endMs: 6000, text: "Three." },
    ]);
  });
  test("a step's lengths must match its sentences", () => {
    expect(() => captionCues([{ say: "One. Two.", startMs: 0, endMs: 1, sentenceMs: [1] }])).toThrow();
  });
  test("WebVTT times and files, written and read back", () => {
    expect(vttTime(3_723_004)).toBe("01:02:03.004");
    expect(vttTime(-5)).toBe("00:00:00.000");
    const cues = [{ startMs: 1500, endMs: 2500, text: "B -->" }, { startMs: 0, endMs: 1000, text: "A." }];
    const text = toVtt(cues);
    expect(text.startsWith("WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.000\nA.")).toBe(true);
    expect(parseVtt(text)).toEqual([{ startMs: 0, endMs: 1000, text: "A." }, { startMs: 1500, endMs: 2500, text: "B →" }]);
  });
  test("a chapter is named by its first sentence, cut at a word", () => {
    expect(chapterTitle("Tap Paper. Then pick.")).toBe("Tap Paper");
    const long = chapterTitle("This is a very long first sentence that goes on and on well past sixty characters in all.");
    expect(long.endsWith("…") && long.length <= 61).toBe(true);
  });
});

describe("the content hash", () => {
  test("follows the script and its narration, and nothing else", () => {
    const a = contentHash("say: 'Hi.'", ["Hi."]);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash("say: 'Hi.'", ["Hi."])).toBe(a);
    expect(contentHash("say: 'Hi.'\r\n", ["Hi."])).toBe(contentHash("say: 'Hi.'\n", ["Hi."]));
    expect(contentHash("say: 'Hello.'", ["Hi."])).not.toBe(a);
    expect(contentHash("say: 'Hi.'", ["Hello."])).not.toBe(a);
  });
  test("a clock for a person", () => {
    expect(clock(65_400)).toBe("1:05");
    expect(clock(0)).toBe("0:00");
  });
});
