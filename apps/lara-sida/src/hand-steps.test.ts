import { expect, test } from "bun:test";
import { CLEAR_UNDO_MS, clearedWords, FITTED_BY, LETTERS_LEDE, figureKeyWords, restartQuestion, glyphHash, handTitle, handTrail, keyLabel, progressWords, routeOf, startOffer } from "./hand-steps.ts";

test("the hash names the place, and #hand/<key> a letter", () => {
  const cases: [string, string, string | null][] = [
    ["", "start", null], ["#", "start", null], ["#start", "start", null], ["#walk", "walk", null], ["#hand", "hand", null], ["#try", "try", null], ["#pen", "pen", null],
    ["#hand/a", "hand", "a"], ["#hand/math%3Ax", "hand", "math:x"], ["#hand/%E2%88%AB", "hand", "∫"], ["#hand/%zz", "hand", null], ["#Walk", "start", null], ["#train", "start", null],
  ];
  for (const [hash, place, key] of cases) expect({ hash, ...routeOf(hash) }).toEqual({ hash, place: place as never, key });
  expect(routeOf(glyphHash("math:integral"))).toEqual({ place: "hand", key: "math:integral" });
});

test("trail and title go up one place at a time", () => {
  expect(handTrail({ place: "start", key: null })).toEqual([{ label: "My hand" }]);
  expect(handTrail({ place: "try", key: null })).toEqual([{ label: "My hand", href: "#start" }, { label: "Try it" }]);
  expect(handTrail({ place: "hand", key: "math:x" })).toEqual([{ label: "My hand", href: "#start" }, { label: "Letters", href: "#hand" }, { label: "x in maths" }]);
  expect(handTitle({ place: "start", key: null })).toBe("My hand · Lära");
  expect(handTitle({ place: "hand", key: "g" })).toBe("g · My hand · Lära");
  expect(handTitle({ place: "pen", key: null })).toBe("Pen and tip · My hand · Lära");
  // The inner place has a name of its own: never "My hand › Your hand", two names for one thing.
  expect(handTrail({ place: "hand", key: null }).map((s) => s.label)).toEqual(["My hand", "Letters"]);
});

test("letters by name", () => {
  expect(keyLabel("a")).toBe("a");
  expect(keyLabel("math:integral")).toBe("∫ in maths");
  expect(keyLabel("sum")).toBe("∑");
});

test("the start offers one action, and says how far the hand is", () => {
  expect(startOffer({ done: 0, total: 30, letters: 0 })).toEqual({ button: "Start training", gist: "Nothing written yet" });
  expect(startOffer({ done: 4, total: 30, letters: 12 })).toEqual({ button: "Continue training", gist: "12 shapes from your writing · 4 of 30 done" });
  expect(startOffer({ done: 30, total: 30, letters: 1 })).toEqual({ button: "Train some more", gist: "1 shape from your writing" });
  expect(progressWords(0, 34)).toBe("1 of 34");
  expect(progressWords(34, 34)).toBe("34 of 34");
});

test("the figure's words never promise a grey line that cannot show: one writing is covered by its own fit", () => {
  expect(figureKeyWords(1)).not.toContain("grey");
  expect(figureKeyWords(1)).toContain("one writing");
  expect(figureKeyWords(0)).not.toContain("grey");
  expect(figureKeyWords(3)).toBe("Thin grey lines: your 3 writings. Dark line: the fitted shape.");
});

test("handstil is named once, as Lära (handstil), where the fitted shapes are first shown; a letter's words never name it", () => {
  expect(LETTERS_LEDE.split("Lära (handstil)").length - 1).toBe(1);
  expect(LETTERS_LEDE.split("handstil").length - 1).toBe(1);
  expect(FITTED_BY).toBe("Lära");
  for (const n of [0, 1, 3]) expect(figureKeyWords(n)).not.toContain("handstil");
});

test("start over asks once, and its Undo note says what went", () => {
  expect(restartQuestion(1)).toBe("Clear all 1 shape you trained?");
  expect(restartQuestion(26)).toBe("Clear all 26 shapes you trained?");
  // No promise that it cannot be undone: an Undo follows it.
  expect(restartQuestion(3)).not.toContain("undone");
  expect(clearedWords(1)).toBe("Cleared 1 shape.");
  expect(clearedWords(4)).toBe("Cleared 4 shapes.");
  expect(CLEAR_UNDO_MS).toBeGreaterThanOrEqual(5000);
});
