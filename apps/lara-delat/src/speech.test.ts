import { expect, test } from "bun:test";
import { FIXER_MODELS, fixerRefusal, keyVariable, listenerRefusal, NOT_ALLOWED_WORDS, OWNER_SPEECH_DEFAULT, routedBody, SPEECH_CHAT_PROVIDERS } from "./speech.ts";

test("listeners: OpenRouter in the JSON shape and OpenAI pass; any other host is refused by Lära itself", () => {
  expect(listenerRefusal(undefined)).toBeNull();
  expect(listenerRefusal({ host: "openrouter.ai", shape: "json-base64" })).toBeNull();
  expect(listenerRefusal({ host: "api.openai.com", shape: "multipart" })).toBeNull();
  expect(listenerRefusal({ host: "openrouter.ai", shape: "multipart" })).toContain("JSON shape");
  expect(listenerRefusal({ host: "api.example.com", shape: "multipart" })).toBe(NOT_ALLOWED_WORDS);
});

test("fixers: only the listed models, on wafer, sail-research and together", () => {
  expect(FIXER_MODELS[0]!.id).toBe(OWNER_SPEECH_DEFAULT.fixerModel);
  for (const m of FIXER_MODELS) expect(m.providers).toEqual(SPEECH_CHAT_PROVIDERS);
  expect(fixerRefusal("deepseek/deepseek-v4.1-flash")).toBeNull();
  expect(fixerRefusal("vendor/other")).toContain(NOT_ALLOWED_WORDS);
  expect(fixerRefusal(undefined)).not.toBeNull();
});

test("a request's routing is fixed to the given providers, with no fallbacks; an unlisted provider throws", () => {
  const body = routedBody(JSON.stringify({ model: "m", provider: { order: ["anyone"] } }), ["together"]);
  expect(JSON.parse(body)).toEqual({ model: "m", provider: { only: ["together"], allow_fallbacks: false } });
  expect(() => routedBody("{}", ["someone-else"])).toThrow(NOT_ALLOWED_WORDS);
  expect(() => routedBody("{}", [])).toThrow();
  expect(() => routedBody("[1]", ["together"])).toThrow();
});

test("key names: the two the Mac reads, none other", () => {
  expect([keyVariable("openrouter"), keyVariable("openai"), keyVariable("api.example.com")]).toEqual(["OPENROUTER_API_KEY", "OPENAI_API_KEY", null]);
});
