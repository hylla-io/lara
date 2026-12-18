import { describe, expect, test } from "bun:test";
import { agree, alignBlocks, DISAGREE_DOUBT, likeness, FIELD_WHY, KIND_WHY, MISSING_WHY } from "./agree.ts";
import type { Block, Reading } from "./reading.ts";

const math = (latex: string, extra: Partial<Block> = {}): Block => ({ kind: "math", latex, doubt: 0.2, doubts: [], why: "faint", ...extra });
const text = (t: string, extra: Partial<Block> = {}): Block => ({ kind: "text", text: t, doubt: 0.2, doubts: [], why: "faint", ...extra });
const reading = (blocks: Block[], model = "m"): Reading => ({
  version: 1,
  blocks,
  usage: { inputTokens: 10, outputTokens: 5 },
  model,
});
const contents = (r: Reading) => r.blocks.map((b) => b.latex ?? b.text);

describe("alignBlocks", () => {
  test("pairs alike blocks and leaves the rest alone", () => {
    const a = [text("Question 3"), math("x=7"), math("y=2")];
    const b = [text("Question 3"), math("y=2")];
    expect(alignBlocks(a, b)).toEqual([[0, 0], [1, undefined], [2, 1]]);
  });
  test("compares normalised content, so spacing does not lower likeness", () => {
    expect(alignBlocks([math("\\frac {1} {2} + x ^ {2}")], [math("\\frac12+x^2")])).toEqual([[0, 0]]);
    expect(likeness(math("\\frac {1} {2} + x ^ {2}"), math("\\frac12+x^2"))).toBe(1);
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
    const r = agree({ readings: [reading([math("x=7+2")]), reading([math("x=1+2")])] });
    const b = r.blocks[0]!;
    expect(b.latex).toBe("x=7+2");
    expect(b.doubt).toBeGreaterThanOrEqual(DISAGREE_DOUBT);
    expect(b.doubts).toEqual([{ in: "latex", at: [2, 3], read: "7", alternatives: ["1"], why: "the readings differ here" }]);
  });

  test("merges a disagreement with a mark the base already had", () => {
    const base = math("x=7", { doubts: [{ in: "latex", at: [2, 3], read: "7", alternatives: ["?"] }] });
    const r = agree({ readings: [reading([base]), reading([math("x=1")]), reading([math("x=4")])] });
    expect(r.blocks[0]!.doubts).toEqual([{ in: "latex", at: [2, 3], read: "7", alternatives: ["?", "1", "4"], why: "the readings differ here" }]);
  });

  test("refuses no readings", () => expect(() => agree({ readings: [] })).toThrow(RangeError));

  // Case table: [name, readings, contents out, doubt floor per block (or undefined to skip)]
  const cases: Array<{ name: string; readings: Block[][]; out: Array<string | undefined>; check?: (r: Reading) => void }> = [
    { name: "one reading is kept as it is", readings: [[math("x=1")]], out: ["x=1"], check: (r) => expect(r.blocks[0]!.doubt).toBe(0.2) },
    { name: "all readings empty", readings: [[], []], out: [] },
    { name: "an empty base takes the other's blocks with doubt", readings: [[], [math("x=1")]], out: ["x=1"], check: (r) => expect(r.blocks[0]).toMatchObject({ doubt: 0.5, why: expect.stringContaining(MISSING_WHY) }) },
    { name: "an empty other leaves every block in doubt", readings: [[math("x=1")], []], out: ["x=1"], check: (r) => expect(r.blocks[0]!.doubt).toBe(0.5) },
    { name: "fewer blocks in the other: the missing one keeps doubt", readings: [[math("a=b"), text("Hello there")], [math("a=b")]], out: ["a=b", "Hello there"], check: (r) => expect(r.blocks[1]!.doubt).toBeGreaterThanOrEqual(0.5) },
    { name: "more blocks in the other: the extra is kept with doubt", readings: [[math("a=b")], [math("a=b"), text("Hello there")]], out: ["a=b", "Hello there"], check: (r) => expect(r.blocks[1]!.doubt).toBeGreaterThanOrEqual(0.5) },
    {
      name: "the same extra seen by two readings is one block",
      readings: [[math("a=b")], [math("a=b"), text("Hello there")], [math("a=b"), text("Hello there")]],
      out: ["a=b", "Hello there"],
      check: (r) => expect(r.blocks[1]!.doubt).toBeCloseTo(1 / 3),
    },
    {
      name: "reordered blocks are matched, not doubled",
      readings: [[text("Question one"), math("x=1")], [math("x=1"), text("Question one")]],
      out: ["Question one", "x=1"],
      check: (r) => expect(r.blocks.map((b) => b.doubt)).toEqual([0.04000000000000001, 0.04000000000000001]),
    },
    {
      name: "spacing differs only",
      readings: [[math("x = 1 + 2")], [math("x=1+2")]],
      out: ["x = 1 + 2"],
      check: (r) => expect(r.blocks[0]!.doubts).toEqual([]),
    },
    {
      name: "braces differ only",
      readings: [[math("\\frac{1}{2}+x^{2}")], [math("\\frac12+x^2")]],
      out: ["\\frac{1}{2}+x^{2}"],
      check: (r) => expect(r.blocks[0]!.doubts).toEqual([]),
    },
    {
      name: "spacing around a real difference marks only the difference",
      readings: [[math("x = 7")], [math("x=1")]],
      out: ["x = 7"],
      check: (r) => {
        expect(r.blocks[0]!.doubts).toEqual([{ in: "latex", at: [4, 5], read: "7", alternatives: ["1"], why: "the readings differ here" }]);
        expect(r.blocks[0]!.doubt).toBeCloseTo(DISAGREE_DOUBT + (1 - DISAGREE_DOUBT) / 3);
      },
    },
    {
      name: "braces around a real difference mark only the difference",
      readings: [[math("x^{2}+1")], [math("x^3+1")]],
      out: ["x^{2}+1"],
      check: (r) => expect(r.blocks[0]!.doubts).toEqual([{ in: "latex", at: [3, 4], read: "2", alternatives: ["3"], why: "the readings differ here" }]),
    },
    {
      name: "another reading's marks carry over when its raw field is the same",
      readings: [[math("x=7")], [math("x=7", { doubt: 0.3, doubts: [{ in: "latex", at: [2, 3], read: "7", alternatives: ["1"] }] })]],
      out: ["x=7"],
      check: (r) => expect(r.blocks[0]!.doubts).toEqual([{ in: "latex", at: [2, 3], read: "7", alternatives: ["1"] }]),
    },
    {
      name: "another reading's marks are dropped when only the normal form is the same",
      readings: [[math("x=7")], [math("x = 7", { doubt: 0.3, doubts: [{ in: "latex", at: [4, 5], read: "7", alternatives: ["1"] }] })]],
      out: ["x=7"],
      check: (r) => expect(r.blocks[0]!.doubts).toEqual([]),
    },
    {
      name: "a disagreement keeps the highest doubt a reading gave",
      readings: [[math("x=7")], [math("x=1", { doubt: 0.95 })]],
      out: ["x=7"],
      check: (r) => expect(r.blocks[0]!.doubt).toBe(0.95),
    },
    {
      name: "agreeing readings where one is sure give no doubt",
      readings: [[math("x=1")], [math("x=1", { doubt: 0 })]],
      out: ["x=1"],
      check: (r) => expect(r.blocks[0]!.doubt).toBe(0),
    },
    {
      name: "blocks too unlike to pair stay apart, each missing from one reading",
      readings: [[math("x=1")], [text("Question seven")]],
      out: ["Question seven", "x=1"],
      check: (r) => expect(r.blocks.map((b) => b.doubt)).toEqual([0.5, 0.5]),
    },
    {
      name: "a different kind is doubt with a reason",
      readings: [[text("x=1")], [math("x=1")]],
      out: ["x=1"],
      check: (r) => expect(r.blocks[0]).toMatchObject({ doubt: DISAGREE_DOUBT, why: expect.stringContaining(KIND_WHY) }),
    },
    {
      name: "words against mathematics is doubt with a reason",
      readings: [[{ kind: "figure", text: "y=x", latex: "y=x", doubt: 0, doubts: [] }], [{ kind: "figure", text: "y=x", doubt: 0, doubts: [] }]],
      out: ["y=x"],
      check: (r) => expect(r.blocks[0]).toMatchObject({ doubt: DISAGREE_DOUBT, why: expect.stringContaining(FIELD_WHY) }),
    },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const r = agree({ readings: c.readings.map((b) => reading(b)) });
      expect(contents(r)).toEqual(c.out);
      for (const b of r.blocks) {
        // every block keeps the doubt rule: doubt above 0 has a mark or a reason, marks have doubt
        if (b.doubt > 0) expect(b.doubts.length > 0 || (b.why ?? "").length > 0).toBe(true);
        if (b.doubts.length > 0) expect(b.doubt).toBeGreaterThan(0);
      }
      c.check?.(r);
    });
  }
});
