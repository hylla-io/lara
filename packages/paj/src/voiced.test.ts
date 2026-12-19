import { expect, test } from "bun:test";
import { completingSquareScene } from "./demo/completing-square.ts";
import { unitCircleScene } from "./demo/unit-circle.ts";
import { sceneDuration, sceneTimeline, sentencesOf, type Scene } from "./scene.ts";
import { NarrationMismatchError, withNarration, withNarrationParts, type NarrationResult } from "./voiced.ts";

/** A narration as lara-rost's narrate() writes it, for the given sentences and clip lengths. */
const narrationFor = (sentences: readonly string[], seconds: readonly number[]): NarrationResult => {
  let t = 0;
  const marks = seconds.map((s, sentence) => {
    const mark = { sentence, start: t, end: t + s };
    t += s;
    return mark;
  });
  return {
    audio: { src: "scene.mp3", marks, duration: t },
    clips: sentences.map((text, i) => ({ sentence: i, text, file: `sentence-0${i + 1}.mp3`, seconds: seconds[i] ?? 0 })),
  };
};

const scene: Scene = { title: "S", narration: ["One two three.", "Four five six seven eight."], duration: { kind: "seconds", seconds: 99 }, draw() {} };

test("the scene's length and windows come from the measured clips, not the word count", () => {
  const n = withNarration(scene, narrationFor(sentencesOf(scene.narration), [4, 1]), { base: "/narration/01-s" });
  expect(n.narration).toEqual({
    sentences: ["One two three.", "Four five six seven eight."],
    audio: { src: "/narration/01-s/scene.mp3", marks: [{ sentence: 0, start: 0, end: 4 }, { sentence: 1, start: 4, end: 5 }], duration: 5 },
  });
  expect(n.duration).toBeUndefined();
  // The last sentence ends at 5 s, then the pause after narration: 6.2 s.
  expect(sceneDuration(n)).toBeCloseTo(6.2, 12);
  // By word count sentence two would start at 3/8 of the scene; the voice puts it at 4 s of 6.2.
  expect(sceneTimeline(n).at(1)).toBeCloseTo(4 / 6.2, 12);
  expect(scene.duration).toEqual({ kind: "seconds", seconds: 99 });
  expect(withNarration(scene, narrationFor(sentencesOf(scene.narration), [4, 1])).narration).toMatchObject({ audio: { src: "scene.mp3" } });
});

test("both demo scenes take their narration", () => {
  for (const demo of [unitCircleScene, completingSquareScene]) {
    const sentences = sentencesOf(demo.narration);
    const n = withNarration(demo, narrationFor(sentences, sentences.map((s) => s.length / 15)), { base: "/narration/x/" });
    expect(sceneTimeline(n).sentenceCount).toBe(sentences.length);
    expect(n.draw).toBe(demo.draw);
  }
});

test("stale, foreign or partial narration is refused", () => {
  const good = narrationFor(sentencesOf(scene.narration), [1, 1]);
  const refuse = (n: NarrationResult, s: Scene = scene) => () => withNarration(s, n);
  expect(refuse({ ...good, clips: good.clips.slice(1) })).toThrow(NarrationMismatchError);
  expect(refuse({ ...good, clips: [{ ...good.clips[0]!, text: "Other words." }, good.clips[1]!] })).toThrow("other words");
  const { audio: _a, ...noJoin } = good;
  expect(refuse(noJoin)).toThrow("no joined scene file");
  expect(refuse({ ...good, audio: { ...good.audio!, src: "../x.mp3" } })).toThrow("plain file name");
  expect(refuse({ ...good, audio: { ...good.audio!, marks: [{ sentence: 0, start: 2, end: 3 }, { sentence: 1, start: 1, end: 2 }] } })).toThrow("marks");
  expect(refuse(good, { title: "Silent", draw() {} })).toThrow("no sentences");
});

test("one narration of several scenes gives each scene its own part of the file, lined up with its sentences", () => {
  const a: Scene = { title: "A", narration: ["One two.", "Three."], draw() {} };
  const b: Scene = { title: "B", narration: ["Four five six."], duration: { kind: "seconds", seconds: 9 }, draw() {} };
  // Clips with silences between them, as a joiner lays them: 0.25 s lead, 0.4 s gaps.
  const n: NarrationResult = {
    audio: { src: "all.mp3", duration: 7, marks: [{ sentence: 0, start: 0.25, end: 2.25 }, { sentence: 1, start: 2.65, end: 3.65 }, { sentence: 2, start: 4.05, end: 6.75 }] },
    clips: ["One two.", "Three.", "Four five six."].map((text, i) => ({ sentence: i, text, file: "s" + i + ".mp3", seconds: 1 })),
  };
  const [pa, pb] = withNarrationParts([a, b], n, { base: "/clips/" });
  const audioA = (pa!.narration as unknown as { sentences: string[]; audio: { src: string; offset: number; duration: number; marks: unknown[] } });
  expect(audioA.sentences).toEqual(["One two.", "Three."]);
  expect(audioA.audio).toMatchObject({ src: "/clips/all.mp3", offset: 0, marks: [{ sentence: 0, start: 0.25, end: 2.25 }, { sentence: 1, start: 2.65, end: 3.65 }] });
  expect(audioA.audio.duration).toBeCloseTo(3.85, 9);
  const audioB = (pb!.narration as unknown as { audio: { offset: number; duration: number; marks: { start: number; end: number }[] } }).audio;
  expect(audioB.offset).toBeCloseTo(3.85, 9);
  expect(audioB.duration).toBeCloseTo(3.15, 9);
  expect(audioB.marks[0]!.start).toBeCloseTo(0.2, 9);
  // A narrated part's length comes from its audio, not the duration rule it had.
  expect(pb!.duration).toBeUndefined();
  expect(() => withNarrationParts([a], n)).toThrow(NarrationMismatchError);
});
