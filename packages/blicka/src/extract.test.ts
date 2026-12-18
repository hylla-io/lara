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
    expect(r).toEqual({ ok: true, value: { kind: "latex", latex: [String.raw`\frac{1}{2} \\ x`] }, fixes: [] });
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

  test("plain fields get the control-character rule only", () => {
    expect(repairLatexString("\frac and " + String.raw`\\pi`, "plain")).toBe(String.raw`\frac and \\pi`);
  });
});
