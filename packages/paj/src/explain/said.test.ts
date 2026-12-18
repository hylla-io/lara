import { expect, test } from "bun:test";
import { readOf, sceneTimeline, sentencesOf, spokenOf } from "../scene.ts";
import { withNarration } from "../voiced.ts";
import { makeDerivative } from "./calculus.ts";
import { explainDemoScenes } from "./demos.ts";
import { withSaidWords } from "./kit.ts";

const graph = makeDerivative({ fn: "\\frac{x^2}{2}", domain: [-1, 3], from: -0.5, to: 2.5 });

test("a caption keeps its mathematics; the voice says it as a teacher, a screen reader exactly", () => {
  expect(sentencesOf(graph.narration)[0]).toBe("Here is the graph of $y = \\frac{x^2}{2}$.");
  expect(spokenOf(graph.narration)[0]).toBe("Here is the graph of y equals x squared over two.");
  expect(readOf(graph.narration)[0]).toBe("Here is the graph of y equals the fraction with numerator x squared and denominator two, end fraction.");
  // A sentence with no mathematics is said as it is written.
  expect(spokenOf(graph.narration)[1]).toBe(sentencesOf(graph.narration)[1]);
});

test("no demo sentence says the screen-reader words aloud", () => {
  for (const s of explainDemoScenes) {
    for (const words of spokenOf(s.narration)) {
      expect(words).not.toContain("end fraction");
      expect(words).not.toContain("$");
    }
  }
});

test("narration with no mathematics gets no extra words", () => {
  expect(withSaidWords({ sentences: ["Plain."] })).toEqual({ sentences: ["Plain."] });
  expect(withSaidWords({ sentences: ["See $x$."], spoken: ["Mine."] }).spoken).toEqual(["Mine."]);
});

test("the windows follow the spoken words, and a voice made from them fits the scene", () => {
  const spoken = spokenOf(graph.narration);
  const t = sceneTimeline(graph);
  // The first sentence is longer said than written, so its window is wider than its written words give.
  const words = spoken.map((s) => s.split(/\s+/).length);
  const total = words.reduce((a, b) => a + b, 0);
  expect(t.at(1)).toBeCloseTo((words[0] ?? 0) / total, 6);
  const clips = spoken.map((text, i) => ({ sentence: i, text, file: "c" + i + ".mp3", seconds: 1 }));
  const marks = spoken.map((_, i) => ({ sentence: i, start: i, end: i + 1 }));
  const voiced = withNarration(graph, { clips, audio: { src: "s.mp3", marks, duration: spoken.length } });
  expect(sentencesOf(voiced.narration)).toEqual(sentencesOf(graph.narration));
  expect(spokenOf(voiced.narration)).toEqual(spoken);
});
