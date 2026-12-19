import { expect, test } from "bun:test";
import { createTrainer, step, type TrainerSample, type TrainerState } from "handstil/trainer";
import {
  BOXES,
  isTrained,
  boxesOf,
  handTitle,
  handTrail,
  nextToTrain,
  START_HASH,
  setKeys,
  setOf,
  startOffer,
  stepOf,
  timesWord,
  trainAction,
  trainEyebrow,
  trainHeading,
  variationsNote,
  varyText,
} from "./hand-steps.ts";

const sample: TrainerSample = { strokes: [], baseline: 100, xHeight: 40 };
/** A trainer with the given letters trained and the given number of samples kept for others. */
function with_(queue: readonly string[], trained: readonly string[], kept: Readonly<Record<string, number>> = {}, at = 0): TrainerState {
  const t = createTrainer({ queue });
  const entries: Record<string, TrainerState["entries"][string]> = {};
  for (const k of trained) entries[k] = { status: "accepted", samples: Array.from({ length: BOXES }, () => sample) };
  for (const [k, n] of Object.entries(kept)) entries[k] = { status: n >= 3 ? "fitted" : "collecting", samples: Array.from({ length: n }, () => sample) };
  return { ...t, index: at, entries };
}

const LOWER = "abcdefghijklmnopqrstuvwxyz".split("");
const QUEUE = ["0", "1", ...LOWER, "A", "B", "+", "alpha"];

test("the hash names the step; anything else is the calm start", () => {
  const cases: [string, string][] = [["", "start"], ["#", "start"], ["#start", "start"], ["#train", "train"], ["#variations", "variations"], ["#tune", "tune"], ["#Tune", "start"], ["#nope", "start"]];
  for (const [hash, want] of cases) expect([hash, stepOf(hash)]).toEqual([hash, want]);
});

test("the trail goes up to the start without leaving the page, and the last step never links", () => {
  expect(handTrail("start")).toEqual([{ label: "My hand" }]);
  expect(handTrail("tune")).toEqual([{ label: "My hand", href: START_HASH }, { label: "Tune in words" }]);
  expect(START_HASH.startsWith("#")).toBe(true);
  expect(stepOf(START_HASH)).toBe("start");
});

test("letters fall into four sets: small letters, capitals, digits, and symbols with Greek letters", () => {
  const cases: [string, string][] = [["a", "lower"], ["Z", "upper"], ["7", "digit"], ["+", "symbol"], ["alpha", "symbol"], ["integral", "symbol"]];
  for (const [k, want] of cases) expect([k, setOf(k)]).toEqual([k, want]);
  expect(setKeys(with_(QUEUE, []), "lower")).toEqual(LOWER);
  expect(setKeys(with_(QUEUE, []), "symbol")).toEqual(["+", "alpha"]);
});

test("the start offers one button: small letters first, even when the saved queue starts with digits", () => {
  expect(startOffer(with_(QUEUE, []))).toEqual({ words: "Train your hand: 0 of 26 letters", button: "Start with a", key: "a" });
  expect(startOffer(with_(QUEUE, ["a", "b"]))).toEqual({ words: "Train your hand: 2 of 26 letters", button: "Go on with c", key: "c" });
  expect(startOffer(with_(QUEUE, [], { a: 2 }))).toMatchObject({ button: "Go on with a" });
  expect(startOffer(with_(QUEUE, LOWER))).toEqual({ words: "Capitals: 0 of 2 capitals", button: "Start with A", key: "A" });
  const all = with_(QUEUE, QUEUE, {}, 3);
  expect(nextToTrain(all)).toBe("");
  expect(startOffer(all)).toEqual({ words: "Every letter, digit and symbol is trained", button: "See your letters", key: "b" });
});

test("the Train step says the letter, five times, and where it is in its set", () => {
  const cases: [string, string][] = [["g", "Write the letter g, five times"], ["G", "Write the letter G, five times"], ["4", "Write the digit 4, five times"], ["alpha", "Write α, five times"], ["", "Write a letter"]];
  for (const [k, want] of cases) expect([k, trainHeading(k)]).toEqual([k, want]);
  expect(trainEyebrow(with_(QUEUE, []), "g")).toBe("Small letters · 7 of 26");
  expect(trainEyebrow(with_(QUEUE, []), "1")).toBe("Digits · 2 of 2");
});

test("five boxes: the kept writings, the one to write in, then empty ones; more boxes only when more were kept", () => {
  expect(boxesOf(0)).toEqual(["now", "empty", "empty", "empty", "empty"]);
  expect(boxesOf(3)).toEqual(["filled", "filled", "filled", "now", "empty"]);
  expect(boxesOf(5)).toEqual(["filled", "filled", "filled", "filled", "filled"]);
  expect(boxesOf(7).length).toBe(7);
});

test("the one primary action keeps a box until five are written, then trains the letter and opens the next", () => {
  expect(trainAction(with_(QUEUE, [], { g: 2 }), "g")).toEqual({ label: "Keep box 3", kind: "keep", next: "" });
  expect(trainAction(with_(QUEUE, [], { g: 5 }), "g")).toEqual({ label: "Next: h", kind: "next", next: "h" });
  // The next one skips letters already trained, and wraps to the set's first untrained letter.
  expect(trainAction(with_(QUEUE, ["h"], { g: 5 }), "g").next).toBe("i");
  expect(trainAction(with_(QUEUE, LOWER.slice(1), { z: 5 }), "z")).toMatchObject({ label: "Next: a", next: "a" });
  expect(trainAction(with_(QUEUE, LOWER.filter((k) => k !== "z"), { z: 5 }), "z")).toEqual({ label: "Done with small letters", kind: "done", next: "" });
});

test("a letter counts as trained as soon as its five boxes are full, before Next is pressed", () => {
  const s = with_(QUEUE, [], { a: BOXES, b: 2 });
  expect(isTrained(s, "a")).toBe(true);
  expect(isTrained(s, "b")).toBe(false);
  expect(startOffer(s).words).toBe("Train your hand: 1 of 26 letters");
  expect(nextToTrain(s)).toBe("b");
  expect(trainAction(s, "a")).toEqual({ label: "Next: b", kind: "next", next: "b" });
  expect(trainAction(s, "b").kind).toBe("keep");
});

test("Variations draws a letter only once it is learned; before, one line says why and one button goes to write it", () => {
  const t = with_(QUEUE, ["a"], { b: 1, c: 3 });
  expect(variationsNote(t, "a", 3).learned).toBe(true);
  expect(variationsNote({ ...t, entries: { ...t.entries, c: { ...t.entries.c!, fitted: { advance: 1, paths: [] } as never } } }, "c", 3).learned).toBe(true);
  expect(variationsNote(t, "b", 3)).toEqual({ learned: false, words: "You have written b once. Lära needs 3 writings to learn its shape.", button: "Write it a few more times" });
  expect(variationsNote(t, "d", 3)).toEqual({ learned: false, words: "You have not written d yet, so Lära has nothing of yours to vary.", button: "Write d" });
});

test("counts and multipliers are said in plain words, never \"1 times\"", () => {
  expect([1, 2, 4].map(timesWord)).toEqual(["once", "twice", "4 times"]);
  expect(varyText(1)).toEqual({ shown: "×1", spoken: "as much as your hand" });
  expect(varyText(1.5)).toEqual({ shown: "×1.5", spoken: "1.5 times your hand" });
  expect(varyText(0.333)).toEqual({ shown: "×0.33", spoken: "0.33 times your hand" });
});

test("a real trainer: going to a letter and keeping samples moves the action on", () => {
  const t = step(createTrainer({ queue: QUEUE }), { type: "goto", key: "g" });
  expect(trainAction(t, "g").label).toBe("Keep box 1");
  expect(handTitle("start")).toBe("My hand · Lära");
  expect(handTitle("variations")).toBe("Variations · My hand · Lära");
});
