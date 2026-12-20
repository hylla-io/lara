import { expect, test } from "bun:test";
import { readByWords } from "./read-by.ts";

test("who read a section and what it cost, each only when known; who served it waits for Where it goes", () => {
  expect(readByWords("qwen/qwen3.8-27b", "wafer", 0.0002)).toEqual({ line: "Read by qwen/qwen3.8-27b · $0.0002.", route: "Served by Wafer." });
  expect(readByWords("qwen/qwen3.8-27b", "together")).toEqual({ line: "Read by qwen/qwen3.8-27b.", route: "Served by Together." });
  expect(readByWords("claude-opus", undefined, 0.012)).toEqual({ line: "Read by claude-opus · $0.01.", route: null });
  expect(readByWords("m", "")).toEqual({ line: "Read by m.", route: null });
  expect(readByWords("m")).toEqual({ line: "Read by m.", route: null });
});
