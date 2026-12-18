import { expect, test } from "bun:test";
import { frameTimes, renderFrames, storyboard } from "./export.ts";
import { paper } from "./palette.ts";
import type { Scene } from "./scene.ts";
import { narrationTimeline } from "./scene.ts";
import { completingSquareScene } from "./demo/completing-square.ts";

const sentences = ["One two three.", "Four."];
const dotX = (svg: string): number => Number(/cx="([\d.]+)"/.exec(svg)?.[1]);
const t = narrationTimeline(sentences);
const scene: Scene = {
  title: "Dots <&>",
  narration: sentences,
  duration: { kind: "seconds", seconds: 2 },
  // Which sentence's picture is showing, as the dot's x.
  draw: (pen, p) => pen.dot([p < t.at(1) ? 0 : 1, 0], { key: "d" }),
};

test("frame times step by 1 / fps from 0 and end on the final frame", () => {
  expect(frameTimes(2, 2)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  expect(frameTimes(1, 2.5)).toEqual([0, 0.4, 0.8, 1]);
  expect(frameTimes(2, 0)).toEqual([1]);
  expect(frameTimes(0, 30)).toEqual([1]);
});

test("renderFrames yields one standalone SVG per frame, at the asked size, escaped", () => {
  const frames = [...renderFrames(scene, { fps: 2, width: 320, height: 180, palette: paper })];
  expect(frames.length).toBe(5);
  for (const f of frames) {
    expect(f.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"')).toBe(true);
    expect(f).toContain("<title>Dots &lt;&amp;&gt;</title>");
    expect(f).toContain('fill="' + paper.background + '"');
  }
  // The dot moves right when the second sentence starts: the default view is 75 px per unit, centred.
  expect(frames.map(dotX)).toEqual([160, 160, 160, 235, 235]);
});

test("renderFrames is lazy: a caller can stop after the poster", () => {
  let draws = 0;
  const counted: Scene = { ...scene, draw: (pen, p) => { draws += 1; scene.draw(pen, p); } };
  const it = renderFrames(counted, { fps: 60, width: 10, height: 10 });
  it.next();
  expect(draws).toBe(1);
});

test("a storyboard has one still per sentence, taken at its end, showing that sentence's picture", () => {
  const board = storyboard(scene, { width: 320, height: 180 });
  expect(board.map((b) => [b.sentence, b.text])).toEqual([[0, "One two three."], [1, "Four."]]);
  expect(board[0]!.p).toBeLessThan(t.at(1));
  expect(board[0]!.p).toBeCloseTo(t.at(1), 5);
  expect(board[1]!.p).toBe(1);
  expect(board.map((b) => dotX(b.svg))).toEqual([160, 235]);
  expect(board[1]!.svg).toContain("<desc>Four.</desc>");
});

test("a scene without narration gives its final frame as its one panel", () => {
  const silent: Scene = { title: "S", draw: (pen, p) => pen.dot([p, 0], { key: "d" }) };
  const board = storyboard(silent, { width: 100, height: 100 });
  expect(board.map((b) => [b.sentence, b.p])).toEqual([[-1, 1]]);
});

test("the completing-the-square storyboard ends on the answers", () => {
  const board = storyboard(completingSquareScene, { width: 900, height: 520 });
  expect(board.length).toBe(6);
  expect(board[5]!.svg).toContain(">−</text>");
  expect(board[5]!.svg).toContain(">7</text>");
});
