// The second pass of the statement repair, by section: its groups, its names for an item, and when the first notes say the text lacks an item's mathematics. Plain data.
import { describe, expect, test } from "bun:test";
import { labelInNotes, labelParts, leadingItems, listedItem, notesSayLacking, sectionGroups, sectionSlot, sectionStatementsQuestion } from "./statements-sections.ts";
import type { StatementTarget } from "./statements.ts";

const t = (id: string, number: string, section?: string, about = "Solve the equation."): StatementTarget => ({
  id, number, text: "Exercise " + number + ": " + about, ...(section !== undefined ? { section } : {}),
});

describe("sectionGroups", () => {
  test("whole sections packed up to the size, a larger section in parts, slots by chapter and group", () => {
    const targets = [
      ...[1, 2, 3].map((k) => t("a" + k, String(k), "5.1 Angles")),
      ...[1, 2].map((k) => t("b" + k, String(k), "5.2 Unit Circle")),
      ...Array.from({ length: 7 }, (_, k) => t("c" + k, String(k + 1), "5.3 Others")),
      t("a4", "9", "5.1 Angles"),
    ];
    const groups = sectionGroups(4, targets, 6);
    expect(groups.map((g) => [g.window, g.sections, g.targets.map((x) => x.id)])).toEqual([
      // 5.1 (4 items, its late item 9 kept with them) and 5.2 (2 items) fit in 6.
      [sectionSlot(4, 0), ["5.1 Angles", "5.2 Unit Circle"], ["a1", "a2", "a3", "a4", "b1", "b2"]],
      // 5.3 has 7: parts of 6 and 1.
      [sectionSlot(4, 1), ["5.3 Others"], ["c0", "c1", "c2", "c3", "c4", "c5"]],
      [sectionSlot(4, 2), ["5.3 Others"], ["c6"]],
    ]);
    expect(sectionSlot(4, 2)).toBe(4002);
    expect(sectionGroups(0, [])).toEqual([]);
  });
});

describe("an item's names", () => {
  const rows: [string, StatementTarget, string, boolean][] = [
    ["a number within its section, printed alone", t("j", "16.7.11", "16.7 Exercises"), "**§16.7 Exercises**\n- **11.** Prove that $Z[i]$ is an integral domain.", true],
    ["the number as printed", t("j", "16.7.11", "16.7 Exercises"), "Exercise 16.7.11: Prove it.", true],
    ["an Example by its number", t("e", "Example 9", "1.2 Domain and Range"), "**Example 9.** Find the domain of $f(x)=\\sqrt{x-2}$.", true],
    ["a Try It by its number", t("y", "Try It #3", "6.2 Graphs"), "- Try It #3: Graph $y = \\tan x$.", true],
    ["a range by both its ends", t("r", "9–18", "2.3 Section Exercises"), "- **9.** $y = 2x$ ... - **18.** $y = 3x - 1$.", true],
    ["a number the notes do not print", t("j", "16.7.11", "16.7 Exercises"), "- **12.** Prove it.", false],
  ];
  for (const [name, target, notes, found] of rows) test(name, () => expect(labelInNotes(target, notes)).toBe(found));

  test("labelParts: the kind, the number, and the number within the section", () => {
    expect(labelParts(t("x", "16.7.11", "16.7 Exercises"))).toEqual({ core: "16.7.11", local: "11" });
    expect(labelParts(t("x", "Example 9", "1.2 Domain"))).toEqual({ kind: "example", core: "9", local: "9" });
    expect(labelParts(t("x", "Try It #2"))).toEqual({ kind: "try it", core: "2", local: "2" });
    expect(labelParts(t("x", "Checkpoints 1.23–1.26"))).toEqual({ kind: "checkpoint", core: "1.23–1.26", local: "1.23–1.26" });
  });
});

describe("leadingItems", () => {
  const rows: [string, string[], string | undefined][] = [
    ["- **11, 12, 13, 14, 15.** The supplied text prints only the numbers.", ["11", "12", "13", "14", "15"], undefined],
    ["- **26–32.** The radian measures are missing.", ["26", "27", "28", "29", "30", "31", "32"], undefined],
    ["- **18–26, 28–37.** Under ...", [...Array.from({ length: 9 }, (_, k) => String(18 + k)), ...Array.from({ length: 10 }, (_, k) => String(28 + k))], undefined],
    ["**12.2 Section Exercises, 44, 45, 46.** Not present.", ["44", "45", "46"], "exercise"],
    ["- **Example 2.** *Plotting a Complex Number.* Not preserved.", ["2"], "example"],
    ["- **6.3 Try It #5** (Ch. 6): Evaluate [displayed expression omitted].", ["5"], "try it"],
    ["The exercise 5 of section 2 is about sets.", [], undefined],
  ];
  for (const [line, numbers, kind] of rows)
    test(line, () => {
      const got = leadingItems(line);
      expect([...got.numbers]).toEqual(numbers);
      expect(got.kind).toBe(kind as never);
    });
});

describe("notesSayLacking", () => {
  const notes = [
    "## 5.1 Angles",
    "### Try It exercises in the narrative",
    "- **3.** Convert $[\\text{radian measure not present}]$ radians to degrees.",
    "- **4.** Convert $126°$ to radians.",
    "### 5.1 Section Exercises",
    "- **3.** State what a positive or negative angle signifies.",
    "- **11, 12, 13.** The supplied text prints only the numbers; no angle measures are present.",
    "- **40.** Find the length of the arc of radius $12$ inches subtended by a central angle of $[\\text{missing}]$ radians.",
    "## 5.2 Unit Circle",
    "- **12.** $\\sin(30°)$.",
    "- **Example 2.** *Plotting.* The complex number is not preserved in the supplied text.",
  ].join("\n");
  // Each row: the item, whether the notes say its mathematics is not in the text.
  const rows: [string, StatementTarget, boolean][] = [
    ["an exercise of a list the notes say prints only numbers", t("a", "12", "5.1 Section Exercises"), true],
    ["an exercise whose given value is missing", t("a", "40", "5.1 Section Exercises"), true],
    ["the same number in another section, posed in full", t("a", "12", "5.2 Unit Circle"), false],
    ["a Try It by its heading, its measure missing", t("a", "Try It #3", "5.1 Angles"), true],
    ["the exercise 3 of the same section, posed in full: the Try It's line is not its own", t("a", "3", "5.1 Section Exercises"), false],
    ["an Example by its own label", t("a", "Example 2", "5.2 Unit Circle"), true],
    ["a number the notes never lead a line with", t("a", "99", "5.1 Section Exercises"), false],
  ];
  for (const [name, target, lacking] of rows) test(name, () => expect(notesSayLacking(notes, target) !== null).toBe(lacking));

  test("notes with no numbered section headings are read whole; a passing mention never counts", () => {
    const flat = "- **1.2** (Chapter 1, Section 1.1): “Find the sum of the values of […] for […].”\nSee exercise 1.3 for $x^2$; its value is missing from the figure.";
    expect(notesSayLacking(flat, t("a", "1.2"))).not.toBeNull();
    expect(notesSayLacking(flat, t("a", "1.3"))).toBeNull();
  });
});

describe("the second pass's question", () => {
  test("each item with its label, section and what it is about; a bare chapter-numbered item may be a Checkpoint", () => {
    const q = sectionStatementsQuestion("Chapter 7. Parametric Equations", {
      sections: ["7.1 Parametric Equations"],
      targets: [t("a", "Example 9", "7.1 Parametric Equations", "Eliminate the parameter."), t("b", "12", "7.1 Parametric Equations")],
    });
    expect(q).toStartWith('For the chapter "Chapter 7. Parametric Equations", section "7.1 Parametric Equations", give the statement of each item listed below');
    expect(q).toContain("- Example 9 (section 7.1 Parametric Equations): Eliminate the parameter.");
    expect(q).toContain("- Exercise 12 (section 7.1 Parametric Equations): Solve the equation.");
    expect(listedItem(t("c", "7.1"))).toBe("Item 7.1 (printed as an exercise, a Checkpoint or an Example numbered 7.1): Solve the equation.");
  });
});
