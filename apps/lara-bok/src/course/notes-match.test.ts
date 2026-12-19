import { describe, expect, test } from "bun:test";
import { inNotes, labelledInNotes, mathKey, numberInNotes, plainTitle } from "./notes-match.ts";
import { splitParts } from "./pieces.ts";

const TABLE = ["## Worked examples", "| Example | In one line |", "|---|---|", "| 8.1 | A set in builder form. |", "| 8.12 | A product of sets. |"].join("\n");

describe("reading the notes in any form", () => {
  test("a numbered title is found by its row in a table headed by its label, not by a row of another table", () => {
    expect(labelledInNotes("Example 8.1", TABLE)).toBe(true);
    expect(labelledInNotes("Example 8.12", TABLE)).toBe(true);
    expect(labelledInNotes("Example 8.2", TABLE)).toBe(false);
    expect(labelledInNotes("Theorem 8.1", TABLE)).toBe(false);
    expect(labelledInNotes("Example 8.1", "| Exercise | What it asks |\n|---|---|\n| 8.1 | Prove it. |")).toBe(false);
    expect(labelledInNotes("Example 4.1.1", "### Worked examples\n- **4.1.1** A boundary problem.")).toBe(true);
    expect(labelledInNotes("Example 4.1.1", "### Exercises\n- **4.1.1** A boundary problem.")).toBe(false);
    expect(inNotes("Example 8.1", TABLE)).toBe(false);
    expect(inNotes("Example 8.1", TABLE, "any-form")).toBe(true);
  });

  test("mathematics in LaTeX and in Unicode read the same", () => {
    expect(mathKey("x² is odd")).toBe(mathKey("\\(x^2\\) is odd"));
    expect(mathKey("lcm(ca,cb) = c·lcm(a,b)")).toBe(mathKey("\\operatorname{lcm}(ca,cb)=c\\cdot\\operatorname{lcm}(a,b)"));
    expect(mathKey("2√(xy) ≤ x+y")).toBe(mathKey("2\\sqrt{xy}\\le x+y"));
    expect(mathKey("ℚ is dense in ℝ")).toBe(mathKey("\\(\\mathbb{Q}\\) is dense in \\(\\mathbb R\\)"));
    expect(mathKey("zw=6 cis(π/2)")).toBe(mathKey("zw=6\\,\\mathrm{cis}(\\pi/2)"));
    expect(mathKey("271^321 (mod 481)")).toBe(mathKey("271^{321}\\pmod{481}"));
    const notes = "If \\(x\\) is odd, then \\(x^2\\) is odd.";
    expect(inNotes("x² is odd", notes)).toBe(false);
    expect(inNotes("x² is odd", notes, "any-form")).toBe(true);
    expect(inNotes("x³ is odd", notes, "any-form")).toBe(false);
  });

  test("an exercise inside a range of exercises counts; a page inside a range of pages does not", () => {
    const notes = "## 5.1 Section Exercises (pp. 555–558)\n- **#12–#20** Convert degrees to radians.\n- Try It #12–#14 in §11.4.";
    expect(numberInNotes("13", notes)).toBe(false);
    expect(numberInNotes("13", notes, "any-form")).toBe(true);
    expect(numberInNotes("21", notes, "any-form")).toBe(false);
    expect(numberInNotes("556", notes, "any-form")).toBe(false);
    expect(numberInNotes("Try It #12", notes, "any-form")).toBe(true);
    expect(numberInNotes("Try It #13", notes, "any-form")).toBe(true);
    expect(numberInNotes("Try It #21", notes, "any-form")).toBe(false);
  });

  test("a title in plain LaTeX is written in Unicode; one with other commands stays as it is", () => {
    expect(plainTitle("\\(\\mathbb Q\\) is dense in \\(\\mathbb R\\)")).toBe("ℚ is dense in ℝ");
    expect(plainTitle("\\(\\lambda\\)-eigenspace")).toBe("λ-eigenspace");
    expect(plainTitle("\\(\\operatorname{lcm}\\) identity")).toBe("\\(\\operatorname{lcm}\\) identity");
    expect(plainTitle("Direct proof")).toBe("Direct proof");
  });
});

describe("a chapter asked in parts", () => {
  test("its sections are grouped in order into at most eight parts, as even as can be", () => {
    expect(splitParts([])).toEqual([]);
    expect(splitParts(["a"])).toEqual([["a"]]);
    expect(splitParts(["a", "b", "c"])).toEqual([["a"], ["b"], ["c"]]);
    const twenty = Array.from({ length: 20 }, (_, i) => "s" + i);
    const parts = splitParts(twenty);
    expect(parts).toHaveLength(8);
    expect(parts.flat()).toEqual(twenty);
    expect(Math.max(...parts.map((p) => p.length)) - Math.min(...parts.map((p) => p.length))).toBeLessThanOrEqual(1);
  });
});
