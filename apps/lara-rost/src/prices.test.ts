import { expect, test } from "bun:test";
import { PAID_MODELS } from "./catalog.ts";
import { DEFAULT_PRICES, estimateUsd, OPENROUTER_MODELS_URL, priceFor, priceKey, refreshOpenRouterPrices } from "./prices.ts";
import { fixedClock } from "./testing/fakes.ts";

test("every paid model has a price basis with its source and day, marked unverified, agreeing with the catalogue", () => {
  for (const m of PAID_MODELS) {
    const p = DEFAULT_PRICES[priceKey(m.provider, m.model)];
    expect([m.model, p?.usdPerMillionChars, p?.unverified, p?.reported]).toEqual([m.model, m.usdPerMillionChars, true, "2026-12-18"]);
    expect(p?.source.length).toBeGreaterThan(10);
    expect(p?.note).toContain("unverified by this code");
  }
  expect(DEFAULT_PRICES["openrouter:hexgrad/kokoro-82m"]?.usdPerMillionChars).toBe(4);
  expect(DEFAULT_PRICES["openrouter:qwen/qwen3-tts-1.7b"]?.usdPerMillionChars).toBe(20);
  expect(DEFAULT_PRICES["openai:gpt-4o-mini-tts"]?.note).toContain("per token");
  expect(priceFor(DEFAULT_PRICES, "mac", null)).toBe(null);
});

test("estimates round up to a hundredth of a cent, never down", () => {
  const cases: [number, number, number][] = [
    [0, 4, 0],
    [300, 4, 0.0012],
    [10, 4, 0.0001],
    [2700, 30, 0.081],
    [1234, 15, 0.0186],
  ];
  for (const [chars, rate, want] of cases) expect([chars, rate, estimateUsd(chars, rate)]).toEqual([chars, rate, want]);
});

test("a refresh reads OpenRouter's list through the injected get, takes per-character prices, and names what it kept", async () => {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    return Response.json({ data: [{ id: "hexgrad/kokoro-82m", pricing: { input_characters: "0.0000035" } }, { id: "qwen/qwen3-tts-1.7b", pricing: { prompt: "0.00002" } }] });
  };
  const r = await refreshOpenRouterPrices(get, DEFAULT_PRICES, fixedClock);
  expect(asked).toEqual([OPENROUTER_MODELS_URL]);
  expect(r.updated).toEqual(["hexgrad/kokoro-82m"]);
  expect(r.unchanged).toEqual([{ model: "qwen/qwen3-tts-1.7b", reason: "the list gives no price per character" }]);
  const k = r.prices["openrouter:hexgrad/kokoro-82m"];
  expect([k?.usdPerMillionChars, k?.unverified, k?.reported]).toEqual([3.5, false, "2026-12-18"]);
  expect(r.prices["openrouter:qwen/qwen3-tts-1.7b"]).toEqual(DEFAULT_PRICES["openrouter:qwen/qwen3-tts-1.7b"]);
  // OpenAI's prices are not on OpenRouter's list and stay as they were.
  expect(r.prices["openai:tts-1"]).toEqual(DEFAULT_PRICES["openai:tts-1"]);
  await expect(refreshOpenRouterPrices(async () => new Response("no", { status: 503 }), DEFAULT_PRICES, fixedClock)).rejects.toThrow("503");
});
