import { describe, expect, test } from "bun:test";
import { addStroke, applyOp, clearAll, emptyInk, eraseStrokes, type InkState, moveStrokes, redo, UNDO_LIMIT, undo, visibleStrokes } from "./history.ts";
import { line } from "./test-strokes.ts";

const a = line({ id: "a", from: [0, 0], to: [10, 0] });
const b = line({ id: "b", from: [0, 10], to: [10, 10] });
const ids = (s: InkState): string[] => visibleStrokes(s).map((x) => x.meta.id);

describe("history", () => {
  test("add, erase, clear, undo and redo give the right strokes and wire ops", () => {
    let s = emptyInk();
    const steps: Array<[string, () => ReturnType<typeof undo>, string[], unknown[]]> = [
      ["add a", () => addStroke(s, a), ["a"], [{ kind: "add", stroke: a }]],
      ["add b", () => addStroke(s, b), ["a", "b"], [{ kind: "add", stroke: b }]],
      ["erase a", () => eraseStrokes(s, ["a", "a", "zzz"]), ["b"], [{ kind: "hide", ids: ["a"] }]],
      ["undo erase", () => undo(s), ["a", "b"], [{ kind: "show", ids: ["a"] }]],
      ["undo add b", () => undo(s), ["a"], [{ kind: "hide", ids: ["b"] }]],
      ["redo add b", () => redo(s), ["a", "b"], [{ kind: "show", ids: ["b"] }]],
      ["clear", () => clearAll(s), [], [{ kind: "hide", ids: ["a", "b"] }]],
      ["undo clear", () => undo(s), ["a", "b"], [{ kind: "show", ids: ["a", "b"] }]],
      ["redo clear", () => redo(s), [], [{ kind: "hide", ids: ["a", "b"] }]],
    ];
    for (const [name, run, visible, ops] of steps) {
      const step = run();
      s = step.state;
      expect({ name, visible: ids(s), ops: step.ops as unknown }).toEqual({ name, visible, ops });
    }
  });

  test("actions with nothing to do send nothing", () => {
    const cases: Array<[string, () => ReturnType<typeof undo>]> = [
      ["undo on empty", () => undo(emptyInk())],
      ["redo on empty", () => redo(emptyInk())],
      ["clear on empty", () => clearAll(emptyInk())],
      ["erase a hidden stroke", () => eraseStrokes(eraseStrokes(addStroke(emptyInk(), a).state, ["a"]).state, ["a"])],
      ["add the same id twice", () => addStroke(addStroke(emptyInk(), a).state, a)],
    ];
    for (const [name, run] of cases) expect({ name, ops: run().ops }).toEqual({ name, ops: [] });
  });

  test("a new action clears redo", () => {
    let s = addStroke(emptyInk(), a).state;
    s = undo(s).state;
    expect(s.redo.length).toBe(1);
    s = addStroke(s, b).state;
    expect(s.redo.length).toBe(0);
  });

  test("applyOp loads stored strokes without touching undo, and ignores a repeated add", () => {
    let s = applyOp(emptyInk(), { kind: "add", stroke: a });
    s = applyOp(s, { kind: "add", stroke: a });
    s = applyOp(s, { kind: "add", stroke: b });
    s = applyOp(s, { kind: "hide", ids: ["a"] });
    expect(ids(s)).toEqual(["b"]);
    expect(s.strokes.length).toBe(2);
    expect(s.undo.length).toBe(0);
  });

  test("undo keeps at most UNDO_LIMIT actions", () => {
    let s = emptyInk();
    for (let i = 0; i < UNDO_LIMIT + 5; i++) s = addStroke(s, line({ id: "s" + i, from: [0, i], to: [5, i] })).state;
    expect(s.undo.length).toBe(UNDO_LIMIT);
  });
});

describe("moving a selection", () => {
  const counter = (): (() => string) => {
    let n = 0;
    return () => "m" + ++n;
  };

  test("a move adds moved copies, hides the originals, and undo and redo swap them back", () => {
    let s = addStroke(addStroke(emptyInk(), a).state, b).state;
    const moved = moveStrokes(s, { ids: ["a", "zzz"], dx: 5, dy: -2, makeId: counter() });
    s = moved.state;
    expect(moved.ids).toEqual(["m1"]);
    expect(ids(s)).toEqual(["b", "m1"]);
    const copy = s.strokes.find((x) => x.meta.id === "m1")!;
    expect(copy.samples.map((p) => [p.x, p.y])).toEqual([[5, -2], [10, -2], [15, -2]]);
    expect(copy.meta.seed).toBe(a.meta.seed);
    expect(moved.ops).toEqual([{ kind: "add", stroke: copy }, { kind: "hide", ids: ["a"] }]);

    const back = undo(s);
    expect([ids(back.state), back.ops]).toEqual([["a", "b"], [{ kind: "hide", ids: ["m1"] }, { kind: "show", ids: ["a"] }]]);
    const again = redo(back.state);
    expect([ids(again.state), again.ops]).toEqual([["b", "m1"], [{ kind: "hide", ids: ["a"] }, { kind: "show", ids: ["m1"] }]]);
  });

  test("a move of nothing, or by nothing, sends nothing and keeps undo as it was", () => {
    const s = addStroke(emptyInk(), a).state;
    const cases: Array<[string, Parameters<typeof moveStrokes>[1]]> = [
      ["no ids", { ids: [], dx: 1, dy: 1, makeId: counter() }],
      ["a hidden stroke", { ids: ["gone"], dx: 1, dy: 1, makeId: counter() }],
      ["zero distance", { ids: ["a"], dx: 0, dy: 0, makeId: counter() }],
      ["not a number", { ids: ["a"], dx: Number.NaN, dy: 1, makeId: counter() }],
    ];
    for (const [name, opts] of cases) {
      const step = moveStrokes(s, opts);
      expect({ name, ops: step.ops, undo: step.state.undo.length }).toEqual({ name, ops: [], undo: 1 });
    }
  });
});
