import { describe, expect, test } from "bun:test";
import { copiedRunFaults, longestCopiedRun, words } from "./quote.ts";

const book = "The limit does not care about the value f(a) itself. The function may not even be defined at a.";

describe("longestCopiedRun", () => {
  test("counts consecutive shared words, case and punctuation blind", () => {
    expect(longestCopiedRun("the LIMIT does not care, about", book)).toBe(6);
    expect(longestCopiedRun("A limit ignores the value at the point.", book)).toBe(2);
    expect(longestCopiedRun("", book)).toBe(0);
  });

  test("words keeps notation and drops edge punctuation", () => {
    expect(words("Write f(a), then (x).")).toEqual(["write", "f(a", "then", "x"]);
  });
});

describe("copiedRunFaults", () => {
  test("a run over the maximum is a fault that names the field; one at the maximum is not", () => {
    const fields = [
      { name: "concept limit: short", text: "The limit does not care about the value f(a) itself" },
      { name: "concept limit: one_line", text: "The limit does not care about the value" },
    ];
    const faults = copiedRunFaults(fields, book, 8);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain("concept limit: short copies 10 words");
  });
});
