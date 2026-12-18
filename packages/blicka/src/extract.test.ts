import { describe, expect, test } from "bun:test";
import { extractJson, repairLatexString, repairValue } from "./extract.ts";
import { BROKEN_REPLIES, GOOD_REPLIES, REPAIRABLE_REPLIES } from "./region-fixtures.ts";

describe("extractJson", () => {
  test("there are twenty repairable replies", () => {
    expect(REPAIRABLE_REPLIES.length).toBe(20);
  });

  for (const c of REPAIRABLE_REPLIES) {
    test("repairs: " + c.name, () => {
      const r = extractJson(c.reply);
      if (!r.ok) throw new Error(r.fault);
      expect(r.value).toEqual(c.value);
      expect(r.fixes.length).toBeGreaterThan(0);
    });
  }

  for (const c of BROKEN_REPLIES) {
    test("reports a fault and gives no value: " + c.name, () => {
      const r = extractJson(c.reply);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.fault.length).toBeGreaterThan(10);
    });
  }

  test("a clean reply needs no fix", () => {
    const r = extractJson(String.raw`{"kind": "latex", "latex": ["\\frac{1}{2} \\\\ x"]}`);
    expect(r).toEqual({ ok: true, value: { kind: "latex", latex: [String.raw`\frac{1}{2} \\ x`] }, fixes: [], doubts: [] });
  });

  test("every good fixture extracts", () => {
    for (const reply of Object.values(GOOD_REPLIES)) expect(extractJson(reply).ok).toBe(true);
  });

  test("names the cut-off fault", () => {
    const r = extractJson('{"kind": "latex", "latex": ["x');
    expect(r).toEqual({ ok: false, fault: "the JSON object never closes: the reply may be cut off" });
  });

  test("a real JSON escape that is no LaTeX command is kept", () => {
    const unicode = "\\" + "u" + "00e9";
    const r = extractJson(String.raw`{"text": "one\ttwo\nthree ` + unicode + '"}');
    expect(r).toMatchObject({ ok: true, value: { text: "one\ttwo\nthree é" } });
  });

  test("a line break before a command name outside LaTeX stays a line break", () => {
    const r = extractJson(String.raw`{"text": "line one\nu = 2", "note": "a\neq"}`);
    expect(r).toMatchObject({ ok: true, value: { text: "line one\nu = 2", note: "a\neq" } });
  });

  test("a line break that only looks like a command start (\\nthe) stays a line break in latex", () => {
    const r = extractJson(String.raw`{"latex": ["x\nthe"]}`);
    expect(r).toMatchObject({ ok: true, value: { latex: ["x\nthe"] } });
  });
});

describe("repairValue", () => {
  test("repairs control characters in an already parsed value, as native output gives it", () => {
    const parsed = JSON.parse(String.raw`{"latex": ["\frac{a}{b} \times c"], "text": "$\beta$ and\nnot", "doubts": [{"read": "\\\\pi", "alternatives": []}]}`);
    const r = repairValue(parsed);
    expect(r.value).toEqual({ latex: [String.raw`\frac{a}{b} \times c`], text: "$" + String.raw`\beta` + "$ and\nnot", doubts: [{ read: String.raw`\pi`, alternatives: [] }] });
    expect(r.fixes.length).toBeGreaterThan(0);
  });

  test("keeps a LaTeX line break that is not doubled", () => {
    expect(repairLatexString(String.raw`a \\ b`, "latex")).toBe(String.raw`a \\ b`);
  });

  test("in mixed text, only the $ pieces are treated as LaTeX", () => {
    expect(repairLatexString(String.raw`a \\frac b $\\frac{1}{2}$`, "mixed")).toBe(String.raw`a \\frac b $\frac{1}{2}$`);
  });

  test("plain fields are left exactly as given", () => {
    expect(repairLatexString("\frac and " + String.raw`\\pi`, "plain")).toBe("\frac and " + String.raw`\\pi`);
  });
});

describe("extractJson: a reading is never silently changed", () => {
  const latexOf = (reply: string) => {
    const r = extractJson(reply);
    if (!r.ok) throw new Error(r.fault);
    return r;
  };

  test("a row break before a letter in a matrix is kept", () => {
    const r = latexOf(String.raw`{"latex": ["\\begin{pmatrix} a & b \\\\c & d \\end{pmatrix}"]}`);
    expect(r.value).toEqual({ latex: [String.raw`\begin{pmatrix} a & b \\c & d \end{pmatrix}`] });
    expect(r.fixes).toEqual([]);
    expect(r.doubts).toEqual([]);
  });

  test("a row break before a letter is kept even where it does not parse", () => {
    expect(latexOf(String.raw`{"latex": ["a & b \\\\c & d", "a\\\\b"]}`).value).toEqual({ latex: [String.raw`a & b \\c & d`, String.raw`a\\b`] });
  });

  test("aligned steps and cases keep their row breaks, also before a command name", () => {
    const aligned = String.raw`\begin{aligned} x &= 1 \\ y &= 2 \\[2pt] z &= 3 \\ \end{aligned}`;
    const cases = String.raw`\begin{cases} 1 & x > 0 \\\pi & x \le 0 \end{cases}`;
    const r = repairValue({ latex: [aligned, cases.replace("\\\\\\pi", "\\\\pi")] });
    expect(r.value).toEqual({ latex: [aligned, cases.replace("\\\\\\pi", "\\\\pi")] });
    expect(r.fixes).toEqual([]);
  });

  test("a doubled backslash before a command name is halved only when kvot proves it", () => {
    const r = latexOf(String.raw`{"latex": ["a\\\\beta"]}`);
    expect(r.value).toEqual({ latex: [String.raw`a\beta`] });
    expect(r.fixes).toContain('latex[0] changed by a repair: before "a\\\\\\\\beta", after "a\\\\beta"');
  });

  test("a doubled row break is never halved", () => {
    const r = latexOf(String.raw`{"latex": ["\\\\frac{1}{2} \\\\\\\\ x"]}`);
    expect(r.value).toEqual({ latex: [String.raw`\\frac{1}{2} \\\\ x`] });
    expect(r.doubts.length).toBe(1);
  });

  test("a real line break in a latex field stays a line break, with a doubt naming the place", () => {
    const r = latexOf(String.raw`{"latex": ["x + 1\ne^{x}", "a = 1\nu = 2"]}`);
    expect(r.value).toEqual({ latex: ["x + 1\ne^{x}", "a = 1\nu = 2"] });
    expect(r.doubts.map((d) => d.text.slice(0, 9))).toEqual(["latex[0]:", "latex[1]:"]);
    expect(r.doubts[0]!.alternatives).toEqual([String.raw`x + 1\ne^{x}`]);
    expect(r.fixes).toEqual([]);
  });

  test("a tab before tan is kept when both readings parse", () => {
    const r = repairValue({ latex: ["\tan x"] });
    expect(r.value).toEqual({ latex: ["\tan x"] });
    expect(r.doubts).toEqual([{ text: expect.stringContaining("latex[0]: a tab before") as unknown as string, alternatives: [String.raw`\tan x`] }]);
  });

  test("a control character is made a command when only that reading parses", () => {
    const r = repairValue({ latex: ["\frac{1}{2} \times \\left( \beta \right)"] });
    expect(r.value).toEqual({ latex: [String.raw`\frac{1}{2} \times \left( \beta \right)`] });
    expect(r.doubts).toEqual([]);
  });

  test("plain fields and text outside $ are left exactly as given", () => {
    const r = latexOf(String.raw`{"text": "line one\nu = 2 \frac", "note": "a\neq \frac \to"}`);
    expect(r.value).toEqual({ text: "line one\nu = 2 \frac", note: "a\neq \frac \to" });
    expect(r.fixes).toEqual([]);
    expect(r.doubts).toEqual([]);
  });

  test("two JSON objects in one reply fail as two answers", () => {
    const one = String.raw`{"kind": "latex", "latex": ["x = 1"]}`;
    const two = String.raw`{"kind": "latex", "latex": ["x = 2"]}`;
    const F = "\x60\x60\x60";
    for (const reply of [one + "\nOops, I meant:\n" + two, F + "json\n" + one + "\n" + F + "\nCorrected:\n" + F + "json\n" + two + "\n" + F, F + "json\n" + one + "\n" + two + "\n" + F]) {
      const r = extractJson(reply);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.fault).toStartWith("two answers");
    }
  });

  test("a restored backslash names the field with the text before and after", () => {
    const r = latexOf(String.raw`{"latex": ["\alpha"]}`);
    expect(r.fixes).toContain('latex changed by a repair: before "\\"\\\\alpha\\"", after "\\\\alpha"');
  });
});
