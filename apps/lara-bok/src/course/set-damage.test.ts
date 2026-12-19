import { describe, expect, test } from "bun:test";
import type { SetItem } from "./problem-sets.ts";
import { damageSigns, likelyDamaged, yearCopyNote, yearDamage } from "./set-damage.ts";

describe("signs of a damaged statement", () => {
  // Each row: a statement (written for this test) and the signs it shows.
  const table: [string, string[]][] = [
    ["The sides are 12 , 22 , 32 , . . . , 502 in some order.", ["squares", "spaced-dots"]],
    ["Take the squares 13, 23, 33 of the first three numbers.", ["squares"]],
    ["Show that a2 + b2 ≥ 2ab for all real a and b.", ["flat-script"]],
    ["Find q when q 2 + r = 77.", ["flat-script"]],
    ["Show that (p + q)5 − p5 is even.", ["flat-script"]],
    ["Prove that |T|2 ≤ |U| · |W|.", ["flat-script"]],
    ["Prove that x2 y(x − y) ≥ 0.", ["flat-script"]],
    ["Let f (2) = 0 and g(k) + 1 = 5.", []],
    ["The points C1 and C2 lie on the line.", []],
    ["A grid drawn in text: |1|2|3| and |5|6+====+4|5|.", []],
    ["Let x be a number with\nn\nas its top part over two.", ["lone-symbol"]],
    ["The root √ of the sum is whole.", ["lone-symbol"]],
    ["Colour the numbers 1, 2, . . . , n red or blue.", ["spaced-dots"]],
    ["Show that $a^2 + b^2 \\geq 2ab$ for all real $a$ and $b$.", []],
    ["A card (which here is to be a 3) goes first.", []],
    ["Proof: 3\n 3\n 3\n --\n 12", []],
    ["How many numbers from 1 to 1990 are odd?", []],
  ];
  for (const [statement, signs] of table) {
    test(JSON.stringify(statement.slice(0, 40)) + " shows " + (signs.join(", ") || "none"), () => {
      expect(damageSigns(statement)).toEqual(signs as never);
    });
  }

  test("spaced dots alone say how the copy was made, not that this statement lost anything", () => {
    expect(likelyDamaged("Colour the numbers 1, 2, . . . , n red or blue.")).toBe(false);
    expect(likelyDamaged("The sides are 12 , 22 , 32 , . . . , 502 in some order.")).toBe(true);
  });
});

describe("a yearly set's missing problems", () => {
  const item = (year: number, number: string, statement = "Show that it holds."): SetItem => ({ year, number, statement });
  test("each year is held to the set's usual highest number; a year with gaps names them; a whole year has none", () => {
    const items = [
      ...["1", "2", "3", "4", "5", "6"].map((n) => item(2001, n)),
      ...["1", "2", "3", "4", "5", "6"].map((n) => item(2003, n)),
      item(2002, "2"), item(2002, "6", "The numbers 12 , 22 , 32 , . . . , 502."),
    ];
    const years = yearDamage(items);
    expect(years.map((y) => [y.year, y.expected, y.present, y.damaged, y.missing])).toEqual([
      [2001, 6, 6, 0, []],
      [2002, 6, 2, 1, ["1", "3", "4", "5"]],
      [2003, 6, 6, 0, []],
    ]);
  });

  test("lettered problems count per letter, and a letter only one year carries is not asked of the others", () => {
    const putnam = (year: number, extra: string[] = []) => [...["A1", "A2", "B1", "B2"], ...extra].map((n) => item(year, n));
    const years = yearDamage([...putnam(1990), ...putnam(1991, ["C1"]), ...putnam(1992).filter((it) => it.number !== "B2")]);
    expect(years.map((y) => [y.year, y.expected, y.missing])).toEqual([[1990, 4, []], [1991, 5, []], [1992, 4, ["B2"]]]);
  });

  test("a set without years has no years to check", () => {
    expect(yearDamage([{ number: "1", statement: "A puzzle." }, { number: "7", statement: "Another." }])).toEqual([]);
  });

  test("the note is said only when problems are missing", () => {
    expect(yearCopyNote({ expected: 6, present: 6, missing: [] })).toBe(null);
    expect(yearCopyNote({ expected: 6, present: 2, missing: ["1", "3", "4", "5"] })).toBe("2 of 6 problems are in your copy.");
    expect(yearCopyNote({ expected: 1, present: 0, missing: ["1"] })).toBe("0 of 1 problem is in your copy.");
  });
});
