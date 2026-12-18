import { describe, expect, test } from "bun:test";
import { cleanStroke, restoreOriginal } from "linje";
import { addCleaned, addStroke, applyOp, clearAll, emptyInk, eraseStrokes, type InkState, moveStrokes, redo, replaceStroke, UNDO_LIMIT, undo, visibleStrokes } from "./history.ts";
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

/** "w" drawn a little crooked, and the clean line hold-to-clean-up made of it under the id "c". */
const crooked = { ...line({ id: "w", from: [0, 0], to: [40, 3] }), samples: [{ x: 0, y: 0, t: 0, pressure: 0.5 }, { x: 20, y: 4, t: 8, pressure: 0.5 }, { x: 40, y: 1, t: 16, pressure: 0.5 }] };
const clean = cleanStroke(crooked, { kind: "line", from: { x: 0, y: 0 }, to: { x: 40, y: 1 } }, { id: "c" });

describe("hold-to-clean-up and smoothing in the history", () => {
  test("a snapped stroke is stored once, and undo brings back the ink as written; redo the clean shape again", () => {
    let s = addCleaned(emptyInk(), clean);
    expect(ids(s.state)).toEqual(["c"]);
    expect(s.ops).toEqual([{ kind: "add", stroke: clean }]);
    s = undo(s.state);
    expect(ids(s.state)).toEqual(["w"]);
    expect(s.ops).toEqual([{ kind: "add", stroke: restoreOriginal(clean) }, { kind: "hide", ids: ["c"] }]);
    expect(visibleStrokes(s.state)[0]!.samples).toEqual(crooked.samples);
    s = redo(s.state);
    expect(ids(s.state)).toEqual(["c"]);
    expect(s.ops).toEqual([{ kind: "hide", ids: ["w"] }, { kind: "show", ids: ["c"] }]);
    // The ink as written is now known, so a second undo shows it rather than adding it again.
    s = undo(s.state);
    expect(s.ops).toEqual([{ kind: "hide", ids: ["c"] }, { kind: "show", ids: ["w"] }]);
    expect(s.state.strokes.filter((x) => x.meta.id === "w").length).toBe(1);
  });

  test("a stroke with no written ink inside it is added as plain ink", () => {
    const s = addCleaned(emptyInk(), a);
    expect(s.state.undo).toEqual([{ kind: "add", id: "a" }]);
  });

  test("smoothing replaces one visible stroke as one undoable action; restoring a known stroke shows it again", () => {
    let s = addStroke(emptyInk(), crooked);
    s = replaceStroke(s.state, "w", clean);
    expect(ids(s.state)).toEqual(["c"]);
    expect(s.ops).toEqual([{ kind: "add", stroke: clean }, { kind: "hide", ids: ["w"] }]);
    const back = replaceStroke(s.state, "c", restoreOriginal(clean));
    expect(ids(back.state)).toEqual(["w"]);
    expect(back.ops).toEqual([{ kind: "hide", ids: ["c"] }, { kind: "show", ids: ["w"] }]);
    const undone = undo(back.state);
    expect(ids(undone.state)).toEqual(["c"]);
    expect(replaceStroke(s.state, "nope", a).ops).toEqual([]);
    expect(replaceStroke(s.state, "c", clean).ops).toEqual([]);
  });
});
