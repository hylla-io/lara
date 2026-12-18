import { expect, test } from "bun:test";
import { DEFAULT_QUEUE } from "handstil/trainer";
import type { TracedLetter } from "./hand-api.ts";
import { acceptedSamples, decide, decisionSummary, keyForChar, overlayPath, photoXHeight, sampleFromTrace, traceItems } from "./trace-samples.ts";

const queue = DEFAULT_QUEUE.map((q) => q.key);
const size = { width: 1000, height: 500 };
const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const letters: TracedLetter[] = [
  { char: "a", samples: [{ paths: [[[0.1, 0.4], [0.12, 0.5]]], box: box(0.1, 0.4, 0.02, 0.1) }] },
  { char: "y", samples: [{ paths: [[[0.2, 0.4], [0.21, 0.58]]], box: box(0.2, 0.4, 0.02, 0.18) }] },
  { char: "l", samples: [{ paths: [[[0.3, 0.32], [0.3, 0.5]]], box: box(0.3, 0.32, 0.01, 0.18) }] },
  { char: "ℵ", samples: [{ paths: [[[0.4, 0.4], [0.41, 0.5]]], box: box(0.4, 0.4, 0.01, 0.1) }] },
];

test("a character's trainer key: itself, or the symbol name it stands for", () => {
  expect(keyForChar("a", queue)).toBe("a");
  expect(keyForChar("α", queue)).toBe("alpha");
  expect(keyForChar("ℵ", queue)).toBeUndefined();
});

test("the x-height comes from the small round letters; else from all writings", () => {
  expect(photoXHeight(letters, size)).toBeCloseTo(50);
  expect(photoXHeight([letters[2]!], size)).toBeCloseTo(0.18 * 500 * 0.6);
});

test("a sample sits on the box's foot, or an x-height under the top for a letter that descends", () => {
  const l = sampleFromTrace({ char: "l", traced: letters[2]!.samples[0]!, size, xHeight: 50, id: "t" });
  expect(l.baseline).toBeCloseTo(250);
  expect(l.xHeight).toBe(50);
  expect(l.strokes[0]!.samples.map((q) => [q.x, q.y])).toEqual([[300, 160], [300, 250]]);
  const y = sampleFromTrace({ char: "y", traced: letters[1]!.samples[0]!, size, xHeight: 50, id: "t" });
  expect(y.baseline).toBeCloseTo(250);
});

test("only accepted writings with a trainer key become samples; a symbol it lacks cannot be accepted", () => {
  let items = traceItems(letters, queue);
  expect(items.map((i) => [i.id, i.key])).toEqual([["t0-0", "a"], ["t1-0", "y"], ["t2-0", "l"], ["t3-0", undefined]]);
  items = decide(items, "t0-0", "accepted");
  items = decide(items, "t1-0", "rejected");
  items = decide(items, "t3-0", "accepted");
  expect(items[3]!.decision).toBe("undecided");
  expect(decisionSummary(items)).toBe("1 accepted, 1 rejected, 2 to decide.");
  const out = acceptedSamples(items, letters, size);
  expect(out.map((o) => o.key)).toEqual(["a"]);
  expect(out[0]!.sample.baseline).toBeCloseTo(250);
});

test("the overlay path is in the photo's pixels", () => {
  expect(overlayPath(letters[0]!.samples[0]!, size)).toBe("M100 200L120 250");
});
