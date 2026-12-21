import { describe, expect, test } from "bun:test";
import { Board, History, invert, type Op } from "./board.ts";
import { newSection } from "./sections.ts";
import { line, strokeOf } from "./test-support.ts";

const ids = (b: Board): string[] => b.strokes.all().map((s) => s.meta.id);

describe("board", () => {
  test("add, erase, move: each undone and redone", () => {
    const b = new Board();
    const a = strokeOf("a", line([0, 0], [10, 0], 5));
    const c = strokeOf("c", line([0, 10], [10, 10], 5));
    b.do({ kind: "add", strokes: [{ stroke: a }] });
    b.do({ kind: "add", strokes: [{ stroke: c }] });
    b.do(b.removal(["a"]));
    expect(ids(b)).toEqual(["c"]);
    b.do({ kind: "move", ids: ["c"], dx: 5, dy: 5 });
    expect(b.strokes.get("c")!.samples[0]).toMatchObject({ x: 5, y: 15 });
    expect(b.undo()).toBe(true);
    expect(b.strokes.get("c")!.samples[0]).toMatchObject({ x: 0, y: 10 });
    expect(b.undo()).toBe(true);
    // The erased stroke returns beneath the one drawn after it.
    expect(ids(b)).toEqual(["a", "c"]);
    expect(b.redo()).toBe(true);
    expect(ids(b)).toEqual(["c"]);
    expect(b.redo()).toBe(true);
    expect(b.redo()).toBe(false);
  });

  test("a new change clears redo", () => {
    const b = new Board();
    b.do({ kind: "add", strokes: [{ stroke: strokeOf("a", [[0, 0]]) }] });
    b.undo();
    expect(b.history.canRedo).toBe(true);
    b.do({ kind: "add", strokes: [{ stroke: strokeOf("b", [[0, 0]]) }] });
    expect(b.history.canRedo).toBe(false);
  });

  test("the history is bounded by its setting", () => {
    const b = new Board({ historyLimit: 3 });
    for (let i = 0; i < 5; i++) b.do({ kind: "add", strokes: [{ stroke: strokeOf("s" + i, [[i, 0]]) }] });
    expect(b.history.depth).toBe(3);
    let undone = 0;
    while (b.undo()) undone++;
    expect(undone).toBe(3);
    expect(ids(b)).toEqual(["s0", "s1"]);
  });

  test("record keeps an operation applied piece by piece, as an eraser drag", () => {
    const b = new Board();
    b.do({ kind: "add", strokes: [{ stroke: strokeOf("a", [[0, 0]]) }, { stroke: strokeOf("c", [[5, 5]]) }] });
    const pieces: Op[] = [b.removal(["a"])];
    b.apply(pieces[0]!);
    pieces.push(b.removal(["c"]));
    b.apply(pieces[1]!);
    b.record({ kind: "batch", ops: pieces });
    expect(ids(b)).toEqual([]);
    b.undo();
    expect(ids(b)).toEqual(["a", "c"]);
  });

  test("sections and portals undo too; listeners hear every change", () => {
    const b = new Board();
    const heard: string[] = [];
    b.listen((op) => heard.push(op.kind));
    const s = newSection("s1", { kind: "rect", rect: { minX: 0, minY: 0, maxX: 1, maxY: 1 } });
    b.do({ kind: "section", before: null, after: s });
    b.do({ kind: "portal", before: null, after: { id: "p", from: { kind: "section", sectionId: "s1" }, to: { kind: "place", x: 1, y: 1, scale: 1 }, label: "x", by: "person", created: 0 } });
    b.undo();
    expect(b.portals.size).toBe(0);
    b.undo();
    expect(b.sections.size).toBe(0);
    b.redo();
    expect(b.sections.get("s1")).toEqual(s);
    expect(heard).toEqual(["section", "portal", "portal", "section", "section"]);
  });

  test("invert twice is the same operation", () => {
    const op: Op = { kind: "batch", ops: [{ kind: "move", ids: ["a"], dx: 1, dy: 2 }, { kind: "add", strokes: [] }] };
    expect(invert(invert(op))).toEqual(op);
  });

  test("a bad limit is refused", () => {
    expect(() => new History(-1)).toThrow(RangeError);
  });
});

test("forget: strokes gone for good leave the board and both stacks; nothing offers them again", () => {
  const b = new Board();
  const a = strokeOf("a", line([0, 0], [10, 0], 5));
  const c = strokeOf("c", line([0, 10], [10, 10], 5));
  b.do({ kind: "add", strokes: [{ stroke: a }] });
  b.do({ kind: "add", strokes: [{ stroke: c }] });
  // Both undone: "c" waits to be redone, then "a".
  expect(b.undo()).toBe(true);
  expect(b.undo()).toBe(true);
  // "a" was removed for good meanwhile: the redo of it is gone, the redo of "c" stays.
  expect(b.forget(["a"])).toBe(false);
  expect(b.redo()).toBe(true);
  expect(ids(b)).toEqual(["c"]);
  expect(b.redo()).toBe(false);
  // On the board, it leaves the board too, and its undo goes.
  expect(b.forget(["c"])).toBe(true);
  expect(ids(b)).toEqual([]);
  expect(b.undo()).toBe(false);
});
