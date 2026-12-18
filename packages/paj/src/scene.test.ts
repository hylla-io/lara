import { expect, test } from "bun:test";
import { paper } from "./palette.ts";
import {
  countWords,
  narrationTimeline,
  render,
  renderStill,
  sceneDuration,
  sceneTimeline,
  usableAudio,
  voiceMarks,
  withVoiceTiming,
  type NarrationAudio,
  type Scene,
} from "./scene.ts";
import { seg } from "./time.ts";

test("countWords", () => {
  expect([countWords(""), countWords("  one "), countWords("one two\nthree")]).toEqual([0, 1, 3]);
});

test("the timeline gives each sentence its share of the words", () => {
  const t = narrationTimeline(["one two", "three", "four five six seven"]);
  expect(t.starts).toEqual([0, 2 / 7, 3 / 7, 1]);
  expect([t.at(0), t.at(1), t.at(3), t.at(9), t.at(-1)]).toEqual([0, 2 / 7, 1, 1, 0]);
  expect(t.window(1)).toEqual([2 / 7, 3 / 7]);
  const cases: Array<[number, number]> = [
    [0, 0],
    [0.28, 0],
    [2 / 7, 1],
    [0.5, 2],
    [1, 2],
  ];
  for (const [p, want] of cases) expect([p, t.sentenceAt(p)]).toEqual([p, want]);
  expect(narrationTimeline([]).sentenceAt(0.5)).toBe(-1);
});

test("duration rules", () => {
  const say = ["a b c d e f g h i j", "k l m n o p q r s t u v w x y z a b c d"]; // 30 words
  const cases: Array<[string, Pick<Scene, "narration" | "duration">, number, number]> = [
    ["words, default", { narration: say }, 1, 30 / 2.55 + 1.2],
    ["words, faster voice", { narration: say }, 2, 30 / 5.1 + 1.2],
    ["words, own pace", { narration: say, duration: { kind: "words", wordsPerSecond: 3, padSeconds: 0 } }, 1, 10],
    ["fixed seconds", { narration: say, duration: { kind: "seconds", seconds: 7 } }, 1, 7],
    ["no narration", {}, 1, 4],
  ];
  for (const [name, scene, rate, want] of cases) expect([name, sceneDuration(scene, { rate }).toFixed(6)]).toEqual([name, want.toFixed(6)]);
});

test("an empty sentence weighs one word in both the timeline and the duration", () => {
  const narration = ["", "a b"];
  expect(narrationTimeline(narration).starts).toEqual([0, 1 / 3, 1]);
  expect(sceneDuration({ narration }).toFixed(9)).toBe((3 / 2.55 + 1.2).toFixed(9));
  // So a clock at the duration lands exactly at the timeline's end.
  expect(sceneDuration({ narration: ["", ""] }).toFixed(9)).toBe((2 / 2.55 + 1.2).toFixed(9));
});

const fade: Scene = {
  title: "Fade <in>",
  narration: ["First half here.", "Second half here."],
  draw(pen, p) {
    const t = narrationTimeline(this.narration ?? []);
    pen.dot([0, 0], { opacity: seg(p, t.at(0), t.at(1)), color: pen.palette.accent });
  },
};

test("render is a pure function of p", () => {
  expect(render(fade, 0)).toEqual([]);
  expect(render(fade, 0.3)).toEqual(render(fade, 0.3));
  expect(render(fade, 1)[0]).toMatchObject({ kind: "dot", opacity: 1, at: [450, 260] });
  expect(render(fade, 7)).toEqual(render(fade, 1));
  expect(render(fade, 1, { palette: paper })[0]).toMatchObject({ color: paper.accent });
});

test("a still is a standalone svg with an escaped title", () => {
  const svg = renderStill(fade, 1, { palette: paper });
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 520"')).toBe(true);
  expect(svg).toContain("<title>Fade &lt;in&gt;</title>");
  expect(svg).toContain('fill="#faf9f6"');
  expect(svg).toContain("<circle");
});

const two = ["One two three.", "Four five."];
const good: NarrationAudio = { src: "a.mp3", marks: [{ sentence: 1, start: 3, end: 4 }, { sentence: 0, start: 0.5, end: 2.5 }] };

test("audio drives the timeline only when it is usable", () => {
  const cases: Array<[string, NarrationAudio, boolean]> = [
    ["good, marks out of order", good, true],
    ["no src", { ...good, src: "" }, false],
    ["a mark missing", { src: "a.mp3", marks: [{ sentence: 0, start: 0, end: 1 }] }, false],
    ["starts out of order", { src: "a.mp3", marks: [{ sentence: 0, start: 3, end: 4 }, { sentence: 1, start: 1, end: 2 }] }, false],
    ["ends before it starts", { src: "a.mp3", marks: [{ sentence: 0, start: 1, end: 0.5 }, { sentence: 1, start: 2, end: 3 }] }, false],
    ["not finite", { src: "a.mp3", marks: [{ sentence: 0, start: Number.NaN, end: 1 }, { sentence: 1, start: 2, end: 3 }] }, false],
  ];
  for (const [name, audio, ok] of cases) expect([name, usableAudio({ sentences: two, audio }) !== null]).toEqual([name, ok]);
  // Unusable audio falls back to the words.
  expect(narrationTimeline({ sentences: two, audio: { ...good, src: "" } }).starts).toEqual(narrationTimeline(two).starts);
});

test("with audio, the windows start where each voice starts and the length is the voice plus a pause", () => {
  const scene = { narration: { sentences: two, audio: good } };
  const total = 4 + 1.2;
  expect(sceneDuration(scene)).toBeCloseTo(total, 12);
  expect(sceneDuration(scene, { rate: 2 })).toBeCloseTo(total / 2, 12);
  expect(sceneDuration({ narration: { sentences: two, audio: { ...good, duration: 9 } } })).toBe(9);
  expect(narrationTimeline(scene.narration).starts).toEqual([0.5 / total, 3 / total, 1]);
});

test("voiceMarks lays measured sentences end to end with the given silences", () => {
  expect(voiceMarks([2, 1.5, Number.NaN], { lead: 0.5, gap: 0.25 })).toEqual([
    { sentence: 0, start: 0.5, end: 2.5 },
    { sentence: 1, start: 2.75, end: 4.25 },
    { sentence: 2, start: 4.5, end: 4.5 },
  ]);
});

test("withVoiceTiming rebuilds the windows so the picture waits for the voice; a wrong count changes nothing", () => {
  const slow = withVoiceTiming(fade, { src: "fade.mp3", durations: [6, 2], lead: 0, gap: 0.5 });
  expect(sceneDuration(slow)).toBeCloseTo(8.5 + 1.2, 12);
  // Sentence 1 now starts after sentence 0's six seconds of voice, not at the words' share.
  expect(sceneTimeline(slow).at(1)).toBeCloseTo(6.5 / 9.7, 12);
  expect(withVoiceTiming(fade, { src: "x.mp3", durations: [1] })).toBe(fade);
  // A scene that draws by pen.timeline follows the new windows.
  const byPen: Scene = { title: "t", narration: two, draw: (pen, p) => pen.dot([0, 0], { opacity: seg(p, pen.timeline.at(0), pen.timeline.at(1)) }) };
  const timed = withVoiceTiming(byPen, { src: "t.mp3", durations: [8, 1], lead: 0, gap: 0 });
  const at = (s: Scene, p: number): number => render(s, p)[0]?.opacity ?? 0;
  expect(at(byPen, 0.6)).toBe(1);
  expect(at(timed, 0.6)).toBeLessThan(1);
});
