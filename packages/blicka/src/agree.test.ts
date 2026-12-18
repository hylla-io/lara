import { describe, expect, test } from "bun:test";
import { agree, alignBlocks, DISAGREE_DOUBT } from "./agree.ts";
import type { Block, Reading } from "./reading.ts";

const math = (latex: string, extra: Partial<Block> = {}): Block => ({ kind: "math", latex, doubt: 0.2, doubts: [], ...extra });
const text = (t: string): Block => ({ kind: "text", text: t, doubt: 0.2, doubts: [] });
const reading = (blocks: Block[], model: string): Reading => ({
  version: 1,
  blocks,
  usage: { inputTokens: 10, outputTokens: 5 },
  model,
});

describe("alignBlocks", () => {
  test("pairs alike blocks and leaves the rest alone", () => {
    const a = [text("Question 3"), math("x=7"), math("y=2")];
    const b = [text("Question 3"), math("y=2")];
    expect(alignBlocks(a, b)).toEqual([[0, 0], [1, undefined], [2, 1]]);
  });
});

describe("agree", () => {
  test("agreement lowers doubt", () => {
    const r = agree({ readings: [reading([math("x = 1")], "a"), reading([math("x=1")], "b")] });
    expect(r.blocks[0]!.doubt).toBeCloseTo(0.04);
    expect(r.blocks[0]!.doubts).toEqual([]);
    expect(r.model).toBe("a+b");
    expect(r.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  test("a difference becomes a doubt mark with the other reading as alternative", () => {
    const r = agree({ readings: [reading([math("x=7+2")], "a"), reading([math("x=1+2")], "b")] });
    const b = r.blocks[0]!;
    expect(b.latex).toBe("x=7+2");
    expect(b.doubt).toBeGreaterThanOrEqual(DISAGREE_DOUBT);
    expect(b.doubts).toEqual([{ in: "latex", at: [2, 3], read: "7", alternatives: ["1"], why: "the readings differ here" }]);
  });

  test("merges a disagreement with a mark the base already had", () => {
    const base = math("x=7", { doubts: [{ in: "latex", at: [2, 3], read: "7", alternatives: ["?"] }] });
    const r = agree({ readings: [reading([base], "a"), reading([math("x=1")], "b"), reading([math("x=4")], "c")] });
    expect(r.blocks[0]!.doubts).toEqual([{ in: "latex", at: [2, 3], read: "7", alternatives: ["?", "1", "4"], why: "the readings differ here" }]);
  });

  test("a block only some readings saw is kept with doubt", () => {
    const r = agree({ readings: [reading([math("a=b")], "a"), reading([math("a=b"), text("Hello there")], "b")] });
    expect(r.blocks.map((b) => b.kind)).toEqual(["math", "text"]);
    expect(r.blocks[1]!.doubt).toBeGreaterThanOrEqual(0.5);
  });

  test("refuses no readings", () => expect(() => agree({ readings: [] })).toThrow(RangeError));
});
