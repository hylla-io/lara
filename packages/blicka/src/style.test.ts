import { describe, expect, test } from "bun:test";
import type { Block } from "./reading.ts";
import { corrections, emptyStyle, learnFrom, styleSection, type StyleSheet } from "./style.ts";

const sheet: StyleSheet = {
  version: 1,
  notes: ["x is two back-to-back curves"],
  confusables: [{ marks: ["1", "7"], how: "his 1 has a flag, his 7 has a bar" }, { marks: ["z", "2"], how: "his z is crossed" }],
  corrections: [
    { read: "a", was: "\\alpha", count: 1 },
    { read: "7", was: "1", context: "x=1", count: 4 },
  ],
};

const math = (latex: string): Block => ({ kind: "math", latex, doubt: 0, doubts: [] });

describe("styleSection", () => {
  test("lists notes, confusables, then corrections most seen first", () => {
    const s = styleSection({ style: sheet });
    const lines = s.split("\n");
    expect(lines[0]).toBe("- x is two back-to-back curves");
    expect(lines[1]).toBe('- "1" / "7": his 1 has a flag, his 7 has a bar');
    expect(lines[3]).toBe('- once read as "7" but written "1" (in "x=1"), 4 times');
    expect(lines.length).toBe(5);
  });
  test("keeps whole lines under the limit", () => {
    const s = styleSection({ style: sheet, maxChars: 80 });
    expect(s.length).toBeLessThanOrEqual(80);
    expect(s.split("\n").length).toBe(2);
  });
  test("is empty for an empty sheet", () => expect(styleSection({ style: emptyStyle() })).toBe(""));
});

describe("corrections", () => {
  test("finds a misread character with its context", () => {
    expect(corrections({ read: "x=7+2", corrected: "x=1+2" })).toEqual([{ read: "7", was: "1", context: "x=1+2", count: 1 }]);
  });
  test("skips long rewrites", () => {
    expect(corrections({ read: "abcdefgh", corrected: "zyxwvuts" })).toEqual([]);
  });
});

describe("learnFrom", () => {
  test("adds new corrections and counts repeats", () => {
    const reading = { blocks: [math("x = 7"), math("z^{2}")] };
    const corrected = { blocks: [{ latex: "x=1" }, { latex: "2^2" }] };
    const next = learnFrom({ style: sheet, reading, corrected });
    const seven = next.corrections.find((c) => c.read === "7");
    expect(seven?.count).toBe(5);
    expect(next.corrections.find((c) => c.read === "z")).toMatchObject({ was: "2", count: 1 });
    expect(next.confusables).toBe(sheet.confusables);
    expect(sheet.corrections.find((c) => c.read === "7")?.count).toBe(4);
  });
  test("spacing edits teach nothing", () => {
    const next = learnFrom({ style: emptyStyle(), reading: { blocks: [math("x^{2}")] }, corrected: { blocks: [{ latex: "x^2" }] } });
    expect(next.corrections).toEqual([]);
  });
  test("keeps the most seen when over the cap", () => {
    const next = learnFrom({ style: sheet, reading: { blocks: [math("b")] }, corrected: { blocks: [{ latex: "c" }] }, maxCorrections: 2 });
    expect(next.corrections.map((c) => c.read)).toEqual(["7", "b"]);
  });
});
