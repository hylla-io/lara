import { expect, test } from "bun:test";
import { plainCost, readByWords } from "./read-by.ts";

test("who read a section and what it cost, in plain words, each only when known; who served it waits for Where it goes", () => {
  expect(readByWords("qwen/qwen3.8-27b", "wafer", 0.0002)).toEqual({ line: "Read by Qwen 3.8 27B · under a cent.", route: "Served by Wafer." });
  expect(readByWords("qwen/qwen3.8-27b", "together")).toEqual({ line: "Read by Qwen 3.8 27B.", route: "Served by Together." });
  expect(readByWords("claude-opus", undefined, 0.012)).toEqual({ line: "Read by Claude Opus · $0.01.", route: null });
  expect(readByWords("m", "")).toEqual({ line: "Read by M.", route: null });
  expect(readByWords("m")).toEqual({ line: "Read by M.", route: null });
});

test("no raw id, slash or four-place dollars ever reaches the line", () => {
  for (const [model, cost] of [["vendor/reader-model", 0.0001], ["google/gemini-2.5-flash", 0], ["a/b:free", 0.00009]] as const) {
    const { line } = readByWords(model, "wafer", cost);
    expect(line).not.toMatch(/\/|\$0\.0{3}/);
  }
  expect(plainCost(0)).toBe("free");
  expect(plainCost(0.0049)).toBe("under a cent");
  expect(plainCost(0.25)).toBe("$0.25");
});
