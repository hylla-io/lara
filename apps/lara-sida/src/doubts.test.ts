import { expect, test } from "bun:test";
import type { Block, DoubtMark } from "blicka";
import { resolveDoubt, shownDoubts, splitDoubts } from "./doubts.ts";

const mark = (field: "text" | "latex", a: number, b: number, text: string, alternatives: string[] = []): DoubtMark => ({
  in: field, at: [a, b], read: text.slice(a, b), alternatives,
});

test("a field splits into plain runs and doubted spans, case by case", () => {
  const text = "x = 5 or S";
  const cases: Array<[string, DoubtMark[], Array<[string, number | undefined]>]> = [
    ["no doubts", [], [["x = 5 or S", undefined]]],
    ["one in the middle", [mark("text", 4, 5, text)], [["x = ", undefined], ["5", 0], [" or S", undefined]]],
    ["at both ends, out of order", [mark("text", 9, 10, text), mark("text", 0, 1, text)], [["x", 1], [" = 5 or ", undefined], ["S", 0]]],
    ["an overlap keeps the earlier", [mark("text", 4, 7, text), mark("text", 5, 8, text)], [["x = ", undefined], ["5 o", 0], ["r S", undefined]]],
    ["another field and bad ranges are left out", [mark("latex", 0, 1, text), { ...mark("text", 3, 3, text) }, { ...mark("text", 8, 40, text) }], [["x = 5 or S", undefined]]],
  ];
  for (const [name, doubts, want] of cases) {
    const got = splitDoubts(text, doubts, "text").map((s) => [s.text, s.doubt] as [string, number | undefined]);
    expect({ name, got }).toEqual({ name, got: want });
  }
  expect(splitDoubts("", [], "text")).toEqual([{ text: "" }]);
});

test("choosing an alternative edits the block and shifts the marks after it", () => {
  const latex = "a+b=c";
  const block: Block = {
    kind: "math", latex, doubt: 0.4,
    doubts: [mark("latex", 0, 1, latex, ["\\alpha"]), mark("latex", 2, 3, latex, ["6"]), mark("latex", 4, 5, latex, ["e"])],
  };
  const next = resolveDoubt(block, 0, "\\alpha");
  expect(next.latex).toBe("\\alpha+b=c");
  expect(next.doubts.map((d) => [d.at, next.latex!.slice(d.at[0], d.at[1])])).toEqual([[[7, 8], "b"], [[9, 10], "c"]]);
  expect(block.latex).toBe("a+b=c");
  expect(resolveDoubt(block, 9, "x")).toBe(block);
});

test("the count matches the spans shown", () => {
  const text = "ab";
  const block: Block = { kind: "text", text, doubt: 0.5, doubts: [mark("text", 0, 2, text), mark("text", 1, 2, text)] };
  expect(shownDoubts(block)).toBe(1);
});
