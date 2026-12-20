import { describe, expect, test } from "bun:test";
import {
  APPLE_DICTATION,
  DEFAULT_SETTINGS,
  LISTENERS,
  customListener,
  fixerAvailability,
  fixerCost,
  fixerOf,
  hostOf,
  listenerAvailability,
  listenerCost,
  listenerOf,
  readSettings,
  turnCost,
  type SpeechEnv,
} from "./catalog.ts";

const env = (over: Partial<SpeechEnv> = {}): SpeechEnv => ({ macReachable: false, macKeys: [], deviceConnections: [], audioCapture: true, harness: false, chatModels: [], ...over });
const byId = (id: string) => LISTENERS.find((l) => l.id === id)!;

describe("the listeners", () => {
  test("Apple dictation is always there, free, and cannot be removed", () => {
    expect(LISTENERS[0]).toBe(APPLE_DICTATION);
    expect(APPLE_DICTATION.removable).toBe(false);
    expect(listenerAvailability(APPLE_DICTATION, env({ audioCapture: false }))).toEqual({ available: true, route: { via: "system" } });
    expect(listenerCost(APPLE_DICTATION, 600)).toEqual({ usd: 0, kind: "free", words: "free" });
  });

  test("each says what it needs and where the audio goes", () => {
    for (const l of LISTENERS) {
      expect(l.needs.length).toBeGreaterThan(5);
      expect(l.sendsTo.length).toBeGreaterThan(5);
    }
  });

  test("prices: per second and per minute", () => {
    expect(listenerCost(byId("whisper-large-v3@openrouter"), 120).usd).toBeCloseTo(0.0009, 10);
    expect(listenerCost(byId("parakeet@openrouter"), 60).usd).toBeCloseTo(0.001, 6);
    expect(listenerCost(byId("gpt-transcribe@openai"), 120).usd).toBeCloseTo(0.009, 10);
    expect(listenerCost(byId("gpt-transcribe@openai"), 120).words).toBe("about $0.009 for 2 minutes");
  });

  test("parakeet takes no prompt; GPT Transcribe takes key terms", () => {
    expect(byId("parakeet@openrouter").takesPrompt).toBe(false);
    expect(byId("gpt-transcribe@openai").keyTerms).toEqual({ field: "keywords[]" });
  });
});

describe("availability", () => {
  const whisper = byId("whisper-large-v3@openrouter");
  test("the Mac with the key, else this device's connection to the same host", () => {
    expect(listenerAvailability(whisper, env({ macReachable: true, macKeys: ["openrouter"] }))).toEqual({ available: true, route: { via: "mac" } });
    expect(listenerAvailability(whisper, env({ deviceConnections: [{ name: "or", host: "openrouter.ai" }] }))).toEqual({ available: true, route: { via: "device", connection: "or" } });
    expect(listenerAvailability(whisper, env({ macReachable: true, deviceConnections: [{ name: "or", host: "openrouter.ai" }] }))).toEqual({ available: true, route: { via: "device", connection: "or" } });
  });

  test("plain reasons when it cannot run", () => {
    const off = listenerAvailability(whisper, env());
    expect(off).toEqual({ available: false, reason: "The Mac is not reachable, and this device has no connection to openrouter.ai. Add one in Settings › Applets, or use Apple dictation." });
    const noKey = listenerAvailability(whisper, env({ macReachable: true }));
    expect(noKey.available).toBe(false);
    const noMic = listenerAvailability(whisper, env({ audioCapture: false, macReachable: true, macKeys: ["openrouter"] }));
    expect(noMic).toEqual({ available: false, reason: "Lära cannot record audio here. Use the microphone key on the keyboard (Apple dictation)." });
  });

  test("the harness says when to use a connection from this device instead", () => {
    const harness = fixerOf("harness");
    expect(fixerAvailability(harness, whisper, env({ macReachable: true, harness: true }))).toEqual({ available: true });
    const away = fixerAvailability(harness, whisper, env({ harness: true }));
    expect(away.available).toBe(false);
    if (!away.available) expect(away.reason).toContain("this device's OpenAI-compatible connection");
  });

  test("key terms only for a listener that takes them; chat only for a reachable model", () => {
    expect(fixerAvailability(fixerOf("keywords"), whisper, env()).available).toBe(false);
    expect(fixerAvailability(fixerOf("keywords"), byId("gpt-transcribe@openai"), env()).available).toBe(true);
    expect(fixerAvailability(fixerOf("chat"), whisper, env({ chatModels: ["m"] }), "m")).toEqual({ available: true });
    expect(fixerAvailability(fixerOf("chat"), whisper, env(), "m").available).toBe(false);
    expect(fixerAvailability(fixerOf("chat"), whisper, env()).available).toBe(false);
  });
});

describe("fixer costs", () => {
  test("none and key terms are free; the harness is on the subscription; chat by tokens", () => {
    expect(fixerCost(fixerOf("none"), 60, 400)).toEqual({ usd: 0, kind: "free", words: "nothing" });
    expect(fixerCost(fixerOf("keywords"), 60, 400).usd).toBe(0);
    expect(fixerCost(fixerOf("harness"), 60, 400).kind).toBe("subscription");
    const chat = fixerOf("chat", { model: "m", price: { inputPerMTokUsd: 1, outputPerMTokUsd: 4 } });
    const est = fixerCost(chat, 60, 400);
    // in (1600 + 400 + 900) / 4 = 725 tokens; out 900 * 1.3 / 4 + 40 = 332.5 tokens.
    expect(est.usd).toBeCloseTo((725 * 1 + 332.5 * 4) / 1e6, 12);
    expect(fixerCost(fixerOf("chat", { model: "m" }), 60, 0).usd).toBeNull();
  });

  test("more context costs more with a chat fixer", () => {
    const chat = fixerOf("chat", { model: "m", price: { inputPerMTokUsd: 1, outputPerMTokUsd: 1 } });
    expect(fixerCost(chat, 30, 2000).usd!).toBeGreaterThan(fixerCost(chat, 30, 0).usd!);
  });

  test("a whole turn adds both parts, and is unknown when either is", () => {
    const t = turnCost(byId("whisper-large-v3@openrouter"), fixerOf("harness"), 60, 0);
    expect(t.usd).toBeCloseTo(0.00045, 10);
    expect(t.kind).toBe("estimate");
    expect(turnCost(byId("whisper-large-v3@openrouter"), fixerOf("chat", { model: "m" }), 60, 0).usd).toBeNull();
    expect(turnCost(APPLE_DICTATION, fixerOf("none"), 60, 0)).toEqual({ usd: 0, kind: "free", words: "free" });
  });
});

describe("custom listeners", () => {
  test("any https base and model; the price is the owner's or unknown", () => {
    const c = customListener({ base: "https://api.groq.com/openai/v1/", model: "whisper-large-v3-turbo", shape: "multipart", takesPrompt: true, keyTermsField: null, pricePerMinuteUsd: 0.0007 });
    expect(c.endpoint).toEqual({ base: "https://api.groq.com/openai/v1", host: "api.groq.com", keyName: "api.groq.com", model: "whisper-large-v3-turbo", shape: "multipart" });
    expect(listenerCost(c, 60).usd).toBeCloseTo(0.0007, 10);
    expect(listenerCost(customListener({ base: "https://x.example/v1", model: "m", shape: "json-base64", takesPrompt: false, keyTermsField: "keyterms[]" }), 60).kind).toBe("unknown");
  });

  test("hostOf takes only plain https bases", () => {
    expect(hostOf("https://openrouter.ai/api/v1")).toBe("openrouter.ai");
    expect(hostOf("https://h.example:8443/v1")).toBe("h.example:8443");
    expect(hostOf("https://h.example:443")).toBe("h.example");
    for (const bad of ["http://h.example", "https://user@h.example", "https://h.example/v1?x=1", "ftp://h"]) expect(hostOf(bad)).toBeNull();
  });
});

describe("readSettings", () => {
  test("the starting point reads", () => {
    expect(readSettings(DEFAULT_SETTINGS)).toEqual({ ok: true, settings: DEFAULT_SETTINGS });
    expect(DEFAULT_SETTINGS.listener).toBe("apple-dictation");
    expect(DEFAULT_SETTINGS.fixer).toBe("none");
  });

  test("a full choice reads", () => {
    const s = { v: 1, listener: "whisper-large-v3@openrouter", fixer: "chat", fixerModel: "openai/gpt-5-mini", language: "sv", sendContext: true, maxSeconds: 90, mode: "push-to-talk" };
    expect(readSettings(s)).toEqual({ ok: true, settings: s as never });
  });

  const bad: [string, Record<string, unknown>, string][] = [
    ["an unknown listener", { listener: "siri" }, "Pick a listener from the list."],
    ["custom without its base", { listener: "custom" }, "A custom listener needs a base and a model."],
    ["custom with http", { listener: "custom", custom: { base: "http://x.example", model: "m", shape: "multipart", takesPrompt: true, keyTermsField: null } }, "The custom base must be an https address, such as https://api.example.com/v1."],
    ["chat without a model", { fixer: "chat" }, "Fixing with a chat model needs the model's id."],
    ["a model without chat", { fixerModel: "m" }, "Only chat fixing names a model."],
    ["a bad language", { language: "swedish" }, "The language must be a two-letter code, such as sv or en."],
    ["too long", { maxSeconds: 3600 }, "The longest recording must be a whole number of seconds from 5 to 600."],
    ["a bad mode", { mode: "always-on" }, "The button must be hold to talk or tap to start and stop."],
    ["key terms with a listener that takes none", { listener: "whisper-large-v3@openrouter", fixer: "keywords", sendContext: true }, "Whisper large v3 (OpenRouter) does not take key terms; pick another way to fix."],
    ["key terms without context", { listener: "gpt-transcribe@openai", fixer: "keywords", sendContext: false }, "The listener's key terms come from the page; turn on sending the page's terms."],
  ];
  for (const [name, over, reason] of bad) {
    test("refuses " + name, () => {
      const r = readSettings({ ...DEFAULT_SETTINGS, ...over });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reasons).toContain(reason);
    });
  }

  test("not an object", () => {
    expect(readSettings(null)).toEqual({ ok: false, reasons: ["The speech settings are not an object."] });
  });

  test("listenerOf finds the spec, custom included", () => {
    expect(listenerOf({ listener: "parakeet@openrouter" }).id).toBe("parakeet@openrouter");
    expect(() => listenerOf({ listener: "custom" })).toThrow();
  });
});
