import { expect, test } from "bun:test";
import { accentName, buildCatalog, findVoice, keyNeed, modelName, PAID_MODELS, parseVoiceId, priceWords, recommendedVoices, usdPerExplainer, voiceId, voiceLabel } from "./catalog.ts";
import { parseSayVoices } from "./say.ts";
import { SAY_LISTING } from "./testing/fakes.ts";

test("voice ids round trip, with model names that hold slashes", () => {
  expect(parseVoiceId("mac:Eddy (English (UK))")).toEqual({ provider: "mac", voice: "Eddy (English (UK))" });
  expect(parseVoiceId(voiceId("openrouter", "af_heart", "hexgrad/kokoro-82m"))).toEqual({ provider: "openrouter", model: "hexgrad/kokoro-82m", voice: "af_heart" });
  for (const bad of ["", "mac:", "x:y", "openai:marin", "openai:tts-1:", ":a"]) expect(parseVoiceId(bad)).toBeNull();
});

test("groups by where they run; Mac English voices first; a missing key is named, never its value", () => {
  const groups = buildCatalog(parseSayVoices(SAY_LISTING), (v) => v === "OPENROUTER_API_KEY");
  expect(groups.map((g) => g.provider)).toEqual(["mac", "openai", "openrouter"]);
  expect(groups[0]?.voices.map((v) => v.name)).toEqual(["Eddy (English (UK))", "Albert", "Allison (Enhanced)", "Samantha", "Alva"]);
  expect(groups[1]?.available).toBe(false);
  expect(groups[1]?.missingKey).toBe("OPENAI_API_KEY");
  expect(groups[1]?.voices.every((v) => !v.available)).toBe(true);
  expect(groups[2]?.missingKey).toBeNull();
  expect(findVoice(groups, "openai:gpt-4o-mini-tts:marin")?.priceKnown).toBe(false);
  expect(findVoice(groups, "openai:tts-1:marin")).toBeUndefined();
  expect(findVoice(groups, "openrouter:hexgrad/kokoro-82m:af_heart")?.usdPerExplainer).toBeCloseTo(0.0108, 10);
  expect(findVoice(groups, "openrouter:qwen/qwen3-tts-1.7b:ryan")?.usdPerExplainer).toBeCloseTo(0.054, 10);
  expect(findVoice(groups, "mac:Samantha")?.usdPerExplainer).toBe(0);
});

test("a voice is shown by its name, never its id: Kokoro's accent and gender prefix is left out", () => {
  expect(voiceLabel("openrouter:hexgrad/kokoro-82m:af_heart")).toBe("Heart");
  expect(voiceLabel("openrouter:hexgrad/kokoro-82m:bm_george")).toBe("George");
  expect(voiceLabel("openrouter:qwen/qwen3-tts-1.7b:uncle_fu")).toBe("Uncle Fu");
  expect(voiceLabel("openai:gpt-4o-mini-tts:marin")).toBe("Marin");
  // The Mac's names are its own, as it gives them.
  expect(voiceLabel("mac:Eddy (English (UK))")).toBe("Eddy (English (UK))");
  // Not a voice id: shown as it is.
  expect(voiceLabel("af_heart")).toBe("af_heart");
  // Every voice in the catalog has a name with no underscore and a capital first letter.
  const groups = buildCatalog([], () => true);
  for (const v of groups.flatMap((g) => g.voices)) expect(voiceLabel(v.id)).toMatch(/^[A-Z][^_]*$/);
});

test("a three-minute explainer is priced at 2,700 characters", () => {
  expect(usdPerExplainer(15)).toBeCloseTo(0.0405, 10);
  expect(usdPerExplainer(30)).toBeCloseTo(0.081, 10);
});

test("the recommended Mac voice is found when its name carries its language", () => {
  const groups = buildCatalog(
    [
      { name: "Samantha (English (US))", locale: "en_US", sample: "" },
      { name: "Matilda (Enhanced)", locale: "en_AU", sample: "" },
      { name: "Anna (Premium)", locale: "de_DE", sample: "" },
    ],
    () => false,
  );
  expect(recommendedVoices(groups).map((r) => r.voice.id)).toEqual([
    "openrouter:hexgrad/kokoro-82m:af_heart",
    "openrouter:hexgrad/kokoro-82m:bm_george",
    "openai:gpt-4o-mini-tts:marin",
    "openai:gpt-4o-mini-tts:cedar",
    "openrouter:qwen/qwen3-tts-1.7b:ryan",
    "openrouter:qwen/qwen3-tts-1.7b:serena",
    "mac:Samantha (English (US))",
    "mac:Matilda (Enhanced)",
  ]);
  expect(recommendedVoices(groups)[0]?.leaves).toBe("The text goes to OpenRouter and from there only to Together.");
});

test("display words: a model, an accent, a price and a missing key as a person reads them", () => {
  expect(modelName("openrouter", "hexgrad/kokoro-82m")).toBe("Kokoro");
  expect(modelName("openrouter", "qwen/qwen3-tts-1.7b")).toBe("Qwen3 TTS");
  expect(modelName("openai", "gpt-4o-mini-tts")).toBe("OpenAI");
  expect(modelName("openai", "tts-1-hd")).toBe("OpenAI HD");
  expect(modelName("mac", null)).toBe("Mac voice");
  expect(accentName("en_US")).toBe("US English");
  expect(accentName("en")).toBe("US English");
  expect(accentName("en_GB")).toBe("UK English");
  expect(accentName("mixed")).toBe("Many languages");
  expect(accentName("sv_SE")).toBe("Swedish (Sweden)");
  expect([0, 0.0003, 0.0099, 0.0108, 0.054, 0.081].map(priceWords)).toEqual(["Free", "under a cent", "under a cent", "about $0.01", "about $0.05", "about $0.08"]);
  expect(keyNeed("openai")).toBe("Needs an OpenAI key on the Mac");
  // No id, slug or variable name in any of them.
  for (const m of PAID_MODELS) expect(modelName(m.provider, m.model)).not.toMatch(/[/:_]/);
});
