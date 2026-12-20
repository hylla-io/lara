import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import { addStroke, clearInk, EMPTY_INK, redoInk, removeStrokes, replaceStrokes, undoInk, type WalkInk } from "./walk-ink.ts";

const s = (id: string): Stroke => ({ meta: { id, tool: "pen", color: "#000", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 0, y: 0, t: 0, pressure: 0.5 }] });
const ids = (i: WalkInk | null): string => (i?.strokes ?? []).map((k) => k.meta.id).join("");

test("each stroke, each pass of the eraser and Again is one step back and forth", () => {
  let ink = [s("a"), s("b"), s("c")].reduce(addStroke, EMPTY_INK);
  expect(ids(ink)).toBe("abc");
  ink = removeStrokes(ink, ["a", "c"]);
  expect(ids(ink)).toBe("b");
  ink = clearInk(ink);
  expect(ids(ink)).toBe("");
  ink = undoInk(ink)!;
  expect(ids(ink)).toBe("b");
  ink = undoInk(ink)!;
  // The erased strokes come back in their places.
  expect(ids(ink)).toBe("abc");
  ink = undoInk(ink)!;
  expect(ids(ink)).toBe("ab");
  ink = redoInk(ink)!;
  expect(ids(ink)).toBe("abc");
  ink = redoInk(ink)!;
  expect(ids(ink)).toBe("b");
});

test("a new stroke drops what could be redone; nothing to undo or erase changes nothing", () => {
  let ink = addStroke(addStroke(EMPTY_INK, s("a")), s("b"));
  ink = undoInk(ink)!;
  ink = addStroke(ink, s("c"));
  expect(redoInk(ink)).toBeNull();
  expect(ids(ink)).toBe("ac");
  expect(removeStrokes(ink, ["zz"])).toBe(ink);
  expect(undoInk(EMPTY_INK)).toBeNull();
});

test("a pass of the precise eraser (a stroke cut into pieces) is one step back and forth; no change is no step", () => {
  let ink = [s("a"), s("b"), s("c")].reduce(addStroke, EMPTY_INK);
  expect(replaceStrokes(ink, ink.strokes)).toBe(ink);
  ink = replaceStrokes(ink, [s("a"), s("b1"), s("b2"), s("c")]);
  expect(ids(ink)).toBe("ab1b2c");
  ink = undoInk(ink)!;
  expect(ids(ink)).toBe("abc");
  ink = redoInk(ink)!;
  expect(ids(ink)).toBe("ab1b2c");
  expect(ink.past.length).toBe(4);
});
