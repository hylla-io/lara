import { expect, test } from "bun:test";
import { Board } from "lara-yta";
import type { Stroke } from "linje";
import { placedStrokes } from "./canvas-sync.ts";
import { backToInk, replaceOp, smoothed } from "./canvas-stroke-tools.ts";
import { line } from "./test-strokes.ts";

/** A wavy stroke of many readings, as a hand draws a curve. */
function wavy(id: string): Stroke {
  const samples = Array.from({ length: 60 }, (_, i) => ({ x: i * 4, y: 40 + Math.sin(i / 4) * 12 + (i % 3) * 0.8, t: i * 8, pressure: 0.5 }));
  return { meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 3, device: "pencil" }, samples };
}

test("smoothing redraws the stroke under a new id with the writing kept, and back to my ink gives it back as written", () => {
  const s = wavy("w1");
  const smooth = smoothed(s, "w2");
  expect(smooth?.meta.id).toBe("w2");
  expect(smooth?.shape?.kind).toBe("curve");
  expect(smooth?.written).toEqual({ id: "w1", samples: s.samples });
  expect(backToInk(smooth!)).toEqual({ meta: { ...s.meta }, samples: s.samples });
});

test("a stroke never cleaned up has no way back, and a lone dot has nothing to smooth", () => {
  expect(backToInk(wavy("w1"))).toBeNull();
  const dot: Stroke = { meta: wavy("d").meta, samples: [{ x: 1, y: 1, t: 0, pressure: 0.5 }] };
  expect(smoothed(dot, "d2")).toBeNull();
});

test("the swap is one operation: undo puts the stroke as written back in its place", () => {
  const board = new Board();
  const a = line({ id: "a", from: [0, 0], to: [10, 0] });
  const s = wavy("w1");
  const c = line({ id: "c", from: [0, 50], to: [10, 50] });
  board.do({ kind: "add", strokes: [{ stroke: a }, { stroke: s }, { stroke: c }] });
  board.do(replaceOp(placedStrokes(board, ["w1"]), smoothed(s, "w2")!));
  expect(board.strokes.has("w1")).toBe(false);
  expect(board.strokes.has("w2")).toBe(true);
  board.undo();
  expect(board.strokes.all().map((x) => x.meta.id)).toEqual(["a", "w1", "c"]);
});
