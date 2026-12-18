import { expect, test } from "bun:test";
import { paper } from "./palette.ts";
import { countWords, narrationTimeline, render, renderStill, sceneDuration, type Scene } from "./scene.ts";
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
