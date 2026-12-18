import { describe, expect, test } from "bun:test";
import { checkCase } from "./coverage-check.ts";
import { COVERAGE } from "./coverage.data.ts";

describe("coverage table", () => {
  test("holds at least 250 expressions", () => {
    expect(COVERAGE.length).toBeGreaterThanOrEqual(250);
  });
  for (const c of COVERAGE) {
    test(c.subject + ": " + c.latex, () => {
      expect(checkCase(c)).toEqual([]);
    });
  }
});
