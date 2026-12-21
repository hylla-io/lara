import { expect, test } from "bun:test";
import { aboutCost, connectionWords, humanWho, listWords, modelWords, plainCost, plainPrice, providerWords, whoWords } from "./words.ts";

test("a model id reads as its name, never a slug", () => {
  const cases: [string, string][] = [
    ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["claude-opus-5-6", "Claude Opus 5.6"],
    ["claude-sonnet-5-6", "Claude Sonnet 5.6"],
    ["anthropic/claude-opus-5.6", "Claude Opus 5.6"],
    ["claude-haiku-5-5", "Claude Haiku 5.5"],
    ["anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5"],
    ["qwen/qwen3.8-27b", "Qwen 3.8 27B"],
    ["deepseek/deepseek-v4.1-flash", "DeepSeek V4.1 Flash"],
    ["deepseek/deepseek-v9-pro", "DeepSeek V9 Pro"],
    ["openai/gpt-6.3-astra", "GPT 6.3 Astra"],
    ["mistralai/mixtral-8x7b:free", "Mixtral 8x7B"],
    ["google/gemini-2.5-flash", "Gemini 2.5 Flash"],
    ["moonshotai/kimi-k2", "Kimi K2"],
    ["haiku", "Haiku"],
    ["fake-tutor", "Fake Tutor"],
    ["GPT-6 Luna", "GPT-6 Luna"],
    ["", ""],
  ];
  for (const [id, name] of cases) expect({ id, name: modelWords(id) }).toEqual({ id, name });
});

test("providers and connections read as their companies write them", () => {
  expect(providerWords("wafer")).toBe("Wafer");
  expect(providerWords("google-ai-studio")).toBe("Google AI Studio");
  expect(providerWords("sail-research")).toBe("Sail Research");
  expect(providerWords("some-new_host")).toBe("Some New Host");
  expect(connectionWords("openrouter")).toBe("OpenRouter");
  expect(connectionWords("work")).toBe("work");
  expect(connectionWords("Work", "llm.example.com:8443")).toBe("Work");
  expect(connectionWords("x", "api.openai.com")).toBe("OpenAI");
  expect(connectionWords("x", "openrouter.ai:443")).toBe("OpenRouter");
  expect(listWords([])).toBe("");
  expect(listWords(["a", "b", "c"])).toBe("a, b and c");
});

test("who answers, in words", () => {
  expect(whoWords("claude-code", "opus")).toBe("Claude Opus, through Claude Code");
  expect(whoWords("claude-code", "claude-sonnet-5-5")).toBe("Claude Sonnet 5.5, through Claude Code");
  expect(whoWords("openrouter", "qwen/qwen3.8-27b", ["wafer", "together"])).toBe("Qwen 3.8 27B, through OpenRouter on Wafer and Together");
  expect(whoWords("openrouter", "moonshotai/kimi-k2")).toBe("Kimi K2, through OpenRouter");
  expect(whoWords("anthropic", "claude-sonnet-5-5")).toBe("Claude Sonnet 5.5, straight to Anthropic");
  expect(humanWho("qwen/qwen3.8-27b, through OpenRouter on wafer")).toBe("Qwen 3.8 27B, through OpenRouter on wafer");
  expect(humanWho("claude-sonnet-5-5")).toBe("Claude Sonnet 5.5");
  expect(humanWho("Claude Opus, through Claude Code")).toBe("Claude Opus, through Claude Code");
});

test("a cost in plain words", () => {
  expect([0, -1, Number.NaN, 0.00001, 0.0099, 0.01, 0.041, 1.2].map(plainCost)).toEqual(["free", "free", "free", "under a cent", "under a cent", "$0.01", "$0.04", "$1.20"]);
  expect([0, 0.003, 0.12].map(aboutCost)).toEqual(["free", "under a cent", "about $0.12"]);
  expect(plainPrice("$0.0045 a minute")).toBe("under a cent a minute");
  expect(plainPrice("$4 per million characters")).toBe("$4 per million characters");
});
