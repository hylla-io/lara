import { describe, expect, test } from "bun:test";
import type { CreditView } from "lara-delat";
import { asCredits, authorsWords, creditLine, creditPieces, distinctCredits, hostWords, licenceLabel, NOT_RECORDED, notYetCredited } from "./credit-data.ts";
import { splitFigures } from "./course-data.ts";

/** A made-up book under a licence that asks for credit. */
const ox: CreditView = {
  book: "ox", title: "Made-up Precalculus", authors: ["Test Press"], publisher: "Test Press, a made-up house", licence: "cc-by-nc-sa",
  licenceName: "Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International", licenceUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  url: "https://www.example.org/books/precalc", changes: "Converted from its source to text with LaTeX.",
};
const notes: CreditView = { book: "notes", title: "Some Notes", authors: ["A. Writer"], publisher: null, licence: "unknown", licenceName: null, licenceUrl: null, url: null, changes: null };
const words = (ps: ReturnType<typeof creditPieces>): string => ps.map((p) => p.text).join("");

describe("a book's credit in words", () => {
  test.each([
    [{ licence: "cc-by-nc-sa", licenceUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/" }, "CC BY-NC-SA 4.0"],
    [{ licence: "cc-by-sa", licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/us/" }, "CC BY-SA 3.0"],
    [{ licence: "cc-by-nc", licenceUrl: null }, "CC BY-NC"],
    [{ licence: "public-domain", licenceUrl: null }, "Public domain"],
    [{ licence: "unknown", licenceUrl: null }, NOT_RECORDED],
  ] as const)("licence %o reads %s", (c, want) => {
    expect(licenceLabel(c)).toBe(want);
  });

  test.each([
    [[], ""], [["A"], "A"], [["A", "B"], "A and B"], [["A", "B", "C"], "A, B and C"], [["A", "B", "C", "D"], "A, B and others"],
  ] as const)("authors %o read %s", (a, want) => {
    expect(authorsWords(a)).toBe(want);
  });

  test("one quiet line: the book, its authors, its licence; a problem's says its place; several books share one line", () => {
    expect(creditLine([ox], "summary")).toBe("From Made-up Precalculus · Test Press · CC BY-NC-SA 4.0");
    expect(creditLine([ox], "based", "1.2 Limits")).toBe("Based on Made-up Precalculus, 1.2 Limits · Test Press · CC BY-NC-SA 4.0");
    expect(creditLine([ox], "quoted", "section 1.1, Example 7")).toBe("From Made-up Precalculus, section 1.1, Example 7 · Test Press · CC BY-NC-SA 4.0");
    expect(creditLine([ox, notes], "summary", "1.1")).toBe("From Made-up Precalculus and Some Notes · Test Press, A. Writer · CC BY-NC-SA 4.0, " + NOT_RECORDED);
    expect(creditLine([], "summary")).toBe("");
  });

  test("opened: what Lära did with it, the licence linked, the changes and the book's address", () => {
    const summary = creditPieces(ox, "summary");
    expect(words(summary)).toBe("Summary written by Lära from Made-up Precalculus by Test Press (Test Press, a made-up house). Licence: " + ox.licenceName + ". Changes: reworded. The book: example.org.");
    expect(summary.filter((p) => "href" in p)).toEqual([
      { text: ox.licenceName!, href: ox.licenceUrl!, label: ox.licenceName + " (opens in a new tab)" },
      { text: "example.org", href: ox.url!, label: "Made-up Precalculus at example.org (opens in a new tab)" },
    ]);
    expect(words(creditPieces(ox, "quoted", "section 1.1, Example 7"))).toContain("From Made-up Precalculus, section 1.1, Example 7 by Test Press");
    expect(words(creditPieces(ox, "quoted"))).toContain("Changes: Converted from its source to text with LaTeX.");
    expect(words(creditPieces({ ...ox, changes: null }, "quoted"))).toContain("Changes: converted to text with LaTeX.");
    expect(words(creditPieces(ox, "based", "1.2"))).toStartWith("Problem written by Lära, based on Made-up Precalculus, 1.2 by Test Press");
  });

  test("nothing not recorded is said: an unknown licence says so, and has no link", () => {
    const ps = creditPieces(notes, "summary");
    expect(words(ps)).toBe("Summary written by Lära from Some Notes by A. Writer. Licence not recorded. Changes: reworded.");
    expect(ps.some((p) => "href" in p)).toBe(false);
    // An address that is not the web's is words, never a link.
    expect(creditPieces({ ...ox, url: "javascript:alert(1)", licenceUrl: "file:///x" }, "summary").some((p) => "href" in p)).toBe(false);
  });

  test("hosts, credits read from the server, and each book credited once on a screen", () => {
    expect(hostWords("https://www.openstax.org/details/books/x")).toBe("openstax.org");
    expect(asCredits([ox, { book: "x" }, null, "y"])).toEqual([ox]);
    expect(asCredits("no")).toEqual([]);
    expect(distinctCredits([ox, undefined, ox, notes, null])).toEqual([ox, notes]);
    const seen = new Set<string>();
    expect(notYetCredited([ox], seen)).toEqual([ox]);
    expect(notYetCredited([ox, notes], seen)).toEqual([notes]);
    expect(notYetCredited([notes], seen)).toEqual([]);
  });
});

describe("a figure the course does not hold", () => {
  test.each([
    ["Use the graph. [image: A parabola.] Find its lowest point.", [{ text: "Use the graph. " }, { figure: "A parabola." }, { text: " Find its lowest point." }]],
    ["[Figure 2.3: Two circles.] Which is larger?", [{ figure: "Two circles." }, { text: " Which is larger?" }]],
    ["[figure: x]", [{ figure: "x" }]],
    ["No picture here, only [a, b] and [0, 1].", [{ text: "No picture here, only [a, b] and [0, 1]." }]],
    ["", []],
  ] as const)("%s", (text, want) => {
    expect(splitFigures(text)).toEqual(want as never);
  });
});
