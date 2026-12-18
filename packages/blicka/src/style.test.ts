import { describe, expect, test } from "bun:test";
import type { Block, DoubtMark } from "./reading.ts";
import {
  corrections,
  emptyStyle,
  holdsEquation,
  LEARNING,
  learnFrom,
  STYLE_CLOSING,
  STYLE_HEADING,
  mathTokens,
  styleSection,
  type StyleSheet,
} from "./style.ts";

const sheet: StyleSheet = {
  version: 2,
  notes: ["x is two back-to-back curves"],
  confusables: [{ marks: ["1", "7"], how: "his 1 has a flag, his 7 has a bar" }, { marks: ["z", "2"], how: "his z is crossed" }],
  corrections: [
    { read: "a", was: "\\alpha", count: 1, kind: "glyph" },
    { read: "7", was: "1", context: "x 1", count: 4, kind: "glyph" },
  ],
};

const math = (latex: string, doubts: DoubtMark[] = []): Block => ({ kind: "math", latex, doubt: doubts.length > 0 ? 0.3 : 0, doubts });
const mark = (at: [number, number], read: string): DoubtMark => ({ in: "latex", at, read, alternatives: [] });
const learn = (style: StyleSheet, read: Block[], fixed: string[], reason: "misread" | "my-change" = "misread") =>
  learnFrom({ style, reading: { blocks: read }, corrected: { blocks: fixed.map((latex) => ({ latex })) }, reason });

/** Every quoted string in a section line, and the free text of each line. */
const pieces = (section: string): string[] => section.split("\n").flatMap((l) => [l, ...(l.match(/"(?:[^"\\]|\\.)*"/g) ?? [])]);
const WHOLE_EQUATION = /[\p{L}\p{N})}]\s?(=|<|>|≤|≥|≠|\\le|\\ge|\\neq?)\s?[\p{L}\p{N}({\\-]/u;

describe("styleSection", () => {
  test("is headed and closed as being about shapes, never the mathematics", () => {
    const s = styleSection({ style: sheet });
    const lines = s.split("\n");
    expect(lines[0]).toBe(STYLE_HEADING);
    expect(lines.at(-1)).toBe(STYLE_CLOSING);
    expect(STYLE_HEADING).toContain("shapes");
    expect(STYLE_CLOSING).toContain("Never correct the mathematics");
    expect(lines[1]).toBe("- x is two back-to-back curves");
    expect(lines[2]).toBe('- "1" / "7": his 1 has a flag, his 7 has a bar');
    expect(lines[4]).toBe('- a shape read as "7" was this person\'s "1" (in "x 1"), 4 times');
    expect(lines.length).toBe(7);
  });
  test("keeps whole lines under the limit", () => {
    const s = styleSection({ style: sheet, maxChars: 80 });
    expect(s.split("\n").length).toBe(4);
  });
  test("is empty for an empty sheet", () => expect(styleSection({ style: emptyStyle() })).toBe(""));

  test("never carries a whole equation, only glyph pairs with a few characters of context", () => {
    let style = emptyStyle();
    const pages: Array<[string, string]> = [
      ["2+2=5", "2+2=4"],
      ["2+2=5", "2+2=4"],
      ["x=7+2", "x=1+2"],
      ["a<b", "a>b"],
      ["10=10", "10\\neq10"],
      ["y-3", "y=3"],
      ["z^2+1=5", "2^2+1=5"],
      ["\\frac{1}{7}=x", "\\frac{1}{1}=x"],
    ];
    for (const [a, b] of pages) style = learn(style, [math(a, [mark([0, a.length], a)])], [b]);
    const dirty: StyleSheet = {
      ...style,
      notes: ["writes 2+2=4 neatly", "his 9 has a tail"],
      confusables: [{ marks: ["1=1", "l"], how: "alike" }],
      corrections: [...style.corrections, { read: "5", was: "4", context: "2+2=4", count: 9, kind: "glyph" }],
    };
    const s = styleSection({ style: dirty, maxChars: 10_000 });
    expect(s).toContain("his 9 has a tail");
    for (const piece of pieces(s)) expect(piece).not.toMatch(WHOLE_EQUATION);
    const bodies = s.split("\n").filter((l) => l.startsWith("- a shape"));
    expect(bodies.length).toBeGreaterThan(0);
    for (const l of bodies) {
      for (const q of l.match(/"(?:[^"\\]|\\.)*"/g) ?? []) expect(JSON.parse(q).length).toBeLessThanOrEqual(LEARNING.maxSpan + 2 * LEARNING.context + 8);
    }
  });

  test("the reviewer's probes: two spaces around the sign do not let an equation through", () => {
    expect(styleSection({ style: { ...emptyStyle(), notes: ["x  =  5 always", "his 9 has a tail"] } })).not.toContain("x  =  5");
    expect(styleSection({ style: { ...emptyStyle(), confusables: [{ marks: ["1", "7"], how: "x  =  7 here" }] } })).toBe("");
  });

  test("a note or a description with too many math tokens is left out whole", () => {
    const style: StyleSheet = {
      ...emptyStyle(),
      notes: ["1 + 2 + 3", "x is two back-to-back curves"],
      confusables: [{ marks: ["1", "7"], how: "his 1 has a flag, his 7 has a bar" }, { marks: ["z", "2"], how: "z 2 + 2 + 2" }],
    };
    const s = styleSection({ style });
    expect(s).not.toContain("1 + 2 + 3");
    expect(s).not.toContain("z 2 + 2");
    expect(s).toContain("back-to-back");
    expect(s).toContain("his 7 has a bar");
    expect(styleSection({ style, rules: { maxMathTokens: 5 } })).toContain("1 + 2 + 3");
  });

  test("a value change waits until it is seen twice", () => {
    const once = learn(emptyStyle(), [math("2+2=5")], ["2+2=4"]);
    expect(once.corrections).toEqual([{ read: "5", was: "4", count: 1, kind: "value" }]);
    expect(styleSection({ style: once })).toBe("");
    const twice = learn(once, [math("3+3=5")], ["3+3=4"]);
    expect(styleSection({ style: twice })).toContain('read as "5" was this person\'s "4"');
  });

  test("a value change the reader had doubted is sent at once", () => {
    const s = learn(emptyStyle(), [math("x=7+2", [mark([2, 3], "7")])], ["x=1+2"]);
    expect(s.corrections).toEqual([{ read: "7", was: "1", context: "1+2", count: 1, kind: "value", doubted: true }]);
    expect(styleSection({ style: s })).toContain('read as "7" was this person\'s "1" (in "1+2")');
  });

  test("the threshold is data", () => {
    const once = learn(emptyStyle(), [math("2+2=5")], ["2+2=4"]);
    expect(styleSection({ style: once, rules: { promoteAfter: 1 } })).toContain('"5"');
  });
});

describe("corrections", () => {
  const cases: Array<[string, string, string, ReturnType<typeof corrections>]> = [
    ["a misread character outside any relation", "z^2+7", "2^2+7", [{ read: "z", was: "2", context: "2^2+", count: 1, kind: "glyph" }]],
    ["a letter misread in an equation is still a shape", "y=5x", "y=5z", [{ read: "x", was: "z", context: "5z", count: 1, kind: "glyph" }]],
    ["a number in an equation is a value change", "x=7+2", "x=1+2", [{ read: "7", was: "1", context: "1+2", count: 1, kind: "value" }]],
    ["a changed relation is a value change with no context", "a<b", "a>b", [{ read: "<", was: ">", count: 1, kind: "value" }]],
    ["a command for a letter", "a+1", "\\alpha+1", [{ read: "a", was: "\\alpha", context: "\\alpha+1", count: 1, kind: "glyph" }]],
    ["long rewrites are skipped", "abcdefgh", "zyxwvuts", []],
    ["an insertion has an empty side and is skipped", "x2", "x^2", []],
    ["a deletion has an empty side and is skipped", "x^2", "x2", []],
    ["spacing and braces teach nothing", "x^{2} + 1", "x^2+1", []],
    ["too many changes is a rewrite", "a1b2c3d4", "a7b8c9d0", []],
  ];
  for (const [name, read, corrected, want] of cases) test(name, () => expect(corrections({ read, corrected })).toEqual(want));
});

describe("learnFrom", () => {
  test("a my-change teaches nothing", () => {
    expect(learn(sheet, [math("2+2=5")], ["2+2=4"], "my-change")).toBe(sheet);
    expect(learn(sheet, [math("z^2")], ["2^2"], "my-change")).toBe(sheet);
  });
  test("the reason is required", () => {
    // @ts-expect-error the reason is required
    expect(() => learnFrom({ style: sheet, reading: { blocks: [] }, corrected: { blocks: [] } })).toThrow(RangeError);
  });
  test("adds new corrections and counts repeats", () => {
    const next = learn(sheet, [math("x \\cdot 7"), math("z^{2}")], ["x\\cdot1", "2^2"]);
    const seven = next.corrections.find((c) => c.read === "7");
    expect(seven).toMatchObject({ count: 5, kind: "glyph" });
    expect(next.corrections.find((c) => c.read === "z")).toMatchObject({ was: "2", count: 1 });
    expect(next.confusables).toBe(sheet.confusables);
    expect(sheet.corrections.find((c) => c.read === "7")?.count).toBe(4);
  });
  test("glyph evidence turns a held value change into a shape", () => {
    const held = learn(emptyStyle(), [math("2+2=5")], ["2+2=4"]);
    const shape = learn(held, [math("x_5")], ["x_4"]);
    expect(shape.corrections).toEqual([{ read: "5", was: "4", context: "x_4", count: 2, kind: "glyph" }]);
  });
  test("spacing edits teach nothing", () => {
    expect(learn(emptyStyle(), [math("x^{2}")], ["x^2"]).corrections).toEqual([]);
  });
  test("keeps the most seen when over the cap", () => {
    const next = learnFrom({ style: sheet, reading: { blocks: [math("b")] }, corrected: { blocks: [{ latex: "c" }] }, reason: "misread", rules: { maxCorrections: 2 } });
    expect(next.corrections.map((c) => c.read)).toEqual(["7", "b"]);
  });
  test("text blocks are compared as text", () => {
    const next = learnFrom({
      style: emptyStyle(),
      reading: { blocks: [{ kind: "text", text: "the cot sat", doubt: 0, doubts: [] }] },
      corrected: { blocks: [{ text: "the cat sat" }] },
      reason: "misread",
    });
    expect(next.corrections).toEqual([{ read: "o", was: "a", context: "e cat s", count: 1, kind: "glyph" }]);
  });
});

describe("holdsEquation", () => {
  const cases: Array<[string, boolean]> = [
    ["x=5", true],
    ["x = 5", true],
    ["x  =  5 always", true],
    ["x\t=\n5", true],
    ["x\u{A0}=\u{2003}5", true],
    ["x \\, = \\quad 5", true],
    ["x~=~5", true],
    ["a \\to b", true],
    ["p \\Rightarrow q", true],
    ["p \\implies q", true],
    ["a → b", true],
    ["a -> b", true],
    ["p => q", true],
    ["x <= 5", true],
    ["x \\leq 5", true],
    ["x \\geqslant 5", true],
    ["3 ≥ y", true],
    ["a \\neq b", true],
    ["x \\in A", true],
    ["(x+1) > 0", true],
    ["\\alpha \\to \\beta", true],
    ["his 1 has a flag", false],
    ["x is two back-to-back curves", false],
    ['a shape read as "=" was this person\'s "-"', false],
    ['a shape read as "\\to" was this person\'s "\\in"', false],
    ["\\left( x \\right)", false],
    // Words on each side of a bare sign read as a relation; a note names the sign in quotes instead.
    ["writes = with long bars", true],
    ['writes "=" with long bars', false],
  ];
  for (const [s, want] of cases) test(JSON.stringify(s), () => expect(holdsEquation(s)).toBe(want));
});

describe("mathTokens", () => {
  const cases: Array<[string, number]> = [
    ["his 1 has a flag, his 7 has a bar", 2],
    ["x is two back-to-back curves", 0],
    ["1 + 2 + 3", 5],
    ["3.14 and 2,5", 2],
    ["\\frac{1}{2}", 3],
    ["x -> y", 1],
    ["a - b", 1],
    ["x <= 5", 2],
  ];
  for (const [s, want] of cases) test(JSON.stringify(s), () => expect(mathTokens(s)).toBe(want));
});
