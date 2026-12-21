import { expect, test } from "bun:test";
import { perRead, TYPICAL_READ } from "./model-prices.ts";

test("one read's price, said before converting: the table at a typical read's size, the subscription, or not known", () => {
  // Claude Opus 5.6 at $4 in and $20 out per million tokens: 2,000 in and 400 out.
  const opus = perRead("anthropic", "claude-opus-5-6");
  expect(opus.kind).toBe("list");
  expect(opus.kind === "list" ? opus.usd : NaN).toBeCloseTo((TYPICAL_READ.inputTokens * 4 + TYPICAL_READ.outputTokens * 20) / 1_000_000, 10);
  expect(perRead("openai", "gpt-6-luna")).toEqual({ kind: "list", usd: (2000 * 0.1 + 400 * 0.5) / 1_000_000 });
  expect(perRead("claude-code", "haiku")).toEqual({ kind: "subscription" });
  // No table holds OpenRouter's prices, nor a model not listed on a direct route.
  expect(perRead("openrouter", "qwen/qwen3.8-27b")).toEqual({ kind: "unknown" });
  expect(perRead("anthropic", "claude-unknown")).toEqual({ kind: "unknown" });
});
