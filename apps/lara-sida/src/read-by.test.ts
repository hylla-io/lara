import { expect, test } from "bun:test";
import { readByWords } from "./read-by.ts";

test("who read a section, who served it and what it cost, each only when known", () => {
  expect(readByWords("qwen/qwen3.8-27b", "wafer", 0.0002)).toBe("Read by qwen/qwen3.8-27b via wafer · $0.0002.");
  expect(readByWords("qwen/qwen3.8-27b", "together")).toBe("Read by qwen/qwen3.8-27b via together.");
  expect(readByWords("claude-opus", undefined, 0.012)).toBe("Read by claude-opus · $0.01.");
  expect(readByWords("m")).toBe("Read by m.");
});
