import { expect, test } from "bun:test";
import { fromTraced } from "handstil";
import { DEFAULT_QUEUE } from "handstil/trainer";
import type { TracedWriting } from "./hand-api.ts";
import { acceptedSamples, addedWords, decide, decisionSummary, keyForChar, leftOutWords, overlayPath, traceItems, traceResult } from "./trace-samples.ts";

const queue = DEFAULT_QUEUE.map((q) => q.key);
const size = { width: 1000, height: 500 };
const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const sample = fromTraced([{ char: "a", box: { x: 0.1, y: 0.4, width: 0.02, height: 0.1 }, strokes: [[{ x: 0.1, y: 0.4 }, { x: 0.12, y: 0.5 }]] }], { imageSize: size }).samples[0]!.sample;
const place = { paths: [[[0.1, 0.4], [0.12, 0.5]] as [number, number][]], box: box(0.1, 0.4, 0.02, 0.1) };
const writings: TracedWriting[] = [
  { char: "a", sample, place },
  { char: "y", sample },
  { char: "l", sample },
  { char: "ℵ", sample },
];

test("a character's trainer key: itself, or the symbol name it stands for", () => {
  expect(keyForChar("a", queue)).toBe("a");
  expect(keyForChar("α", queue)).toBe("alpha");
  expect(keyForChar("ℵ", queue)).toBeUndefined();
});

test("only accepted writings with a trainer key become samples, as the server's cleaned samples; a symbol it lacks cannot be accepted", () => {
  let items = traceItems(writings, queue);
  expect(items.map((i) => [i.id, i.key, i.place !== undefined])).toEqual([["t0", "a", true], ["t1", "y", false], ["t2", "l", false], ["t3", undefined, false]]);
  items = decide(items, "t0", "accepted");
  items = decide(items, "t1", "rejected");
  items = decide(items, "t3", "accepted");
  expect(items[3]!.decision).toBe("undecided");
  expect(decisionSummary(items)).toBe("1 accepted, 1 rejected, 2 to decide.");
  const out = acceptedSamples(items);
  expect(out).toEqual([{ key: "a", sample }]);
});

test("the overlay path is in the photo's pixels", () => {
  expect(overlayPath(place, size)).toBe("M100 200L120 250");
});

test("what the photo section says: a result once, each left-out writing with its reason, and how many were added", () => {
  expect(traceResult(0, 0)).toBe("No letters were found on this photo.");
  expect(traceResult(3, 0)).toBe("Found 3 letters. Accept or reject each one below.");
  expect(traceResult(1, 2)).toBe("Found 1 letter. Accept or reject each one below. 2 writings were left out; the reasons are listed.");
  expect(traceResult(0, 1)).toBe("No letters could be used. 1 writing was left out; the reasons are listed.");
  expect(leftOutWords({ char: "g", index: 3, reason: "its height could not be measured." })).toBe("Writing 4, “g”: its height could not be measured.");
  expect(leftOutWords({ index: 0, reason: "blurred." })).toBe("Writing 1: blurred.");
  expect(addedWords(1, "")).toBe("Added 1 sample to the trainer.");
  expect(addedWords(2, "Not added: q.")).toBe("Added 2 samples to the trainer. Not added: q.");
});
