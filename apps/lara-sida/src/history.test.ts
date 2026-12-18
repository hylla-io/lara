import { describe, expect, test } from "bun:test";
import { addStroke, applyOp, clearAll, emptyInk, eraseStrokes, type InkState, redo, UNDO_LIMIT, undo, visibleStrokes } from "./history.ts";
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
