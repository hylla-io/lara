import { describe, expect, test } from "bun:test";
import { APPLE_DICTATION, fixerOf, LISTENERS } from "tal";
import { FIXER_MODELS, OWNER_SPEECH_DEFAULT } from "lara-delat";
import { checkedSpeech, contextTerms, estimateLine, goesLine, dictatedPart, hourLine, insertAt, NO_MICROPHONE, planSpeech, priceWords, readSpeechWire, speechEnv, type SpeechWire, todayWords, withSpeechSettings } from "./speech-data.ts";

const WHISPER = LISTENERS.find((l) => l.id === "whisper-large-v3@openrouter")!;
const GPT = LISTENERS.find((l) => l.id === "gpt-transcribe@openai")!;
const PAGE = "The Cauchy–Schwarz inequality. Augustin-Louis Cauchy proved it for sums; Hermann Schwarz for integrals. The Riemann integral.";

/** The Mac's answer as GET /api/speech gives it. */
function macAnswer(over: Record<string, unknown> = {}): unknown {
  return JSON.parse(
    JSON.stringify({
      settings: OWNER_SPEECH_DEFAULT,
      listeners: LISTENERS,
      listener: WHISPER,
      fixerModels: FIXER_MODELS,
      macKeys: ["openrouter"],
      harness: true,
      chatModels: FIXER_MODELS.map((m) => m.id),
      today: { turns: 2, seconds: 90, usd: 0.0007, unknownCostTurns: 0 },
      cap: { seconds: 1800, usd: 0.5 },
      ...over,
    }),
  );
}
const wire = (over: Record<string, unknown> = {}): SpeechWire => readSpeechWire(macAnswer(over))!;
const here = { macReachable: true, deviceConnections: [], audioCapture: true };

describe("settings from elsewhere: this device's own, or the log's with the Mac off", () => {
  const apple = { v: 1, listener: "apple-dictation", fixer: "none", sendContext: false, maxSeconds: 60, mode: "tap-to-toggle" };
  test("only settings that read and keep Lära's rule are used", () => {
    expect(checkedSpeech(apple)).toMatchObject({ listener: "apple-dictation" });
    expect(checkedSpeech(OWNER_SPEECH_DEFAULT)).toMatchObject({ fixer: "chat" });
    expect(checkedSpeech({ ...OWNER_SPEECH_DEFAULT, fixerModel: "elsewhere/model" })).toBeNull();
    expect(checkedSpeech({ listener: 3 })).toBeNull();
    expect(checkedSpeech(undefined)).toBeNull();
  });
  test("the listener follows the settings; none keeps the Mac's", () => {
    const w = wire();
    expect(withSpeechSettings(w, null)).toBe(w);
    const mine = withSpeechSettings(w, checkedSpeech(apple));
    expect([mine.settings.listener, mine.listener.id, mine.settings.maxSeconds]).toEqual(["apple-dictation", "apple-dictation", 60]);
    expect(mine.listeners).toBe(w.listeners);
  });
});

describe("the Mac's answer", () => {
  test("reads, with Apple dictation first and a listener outside the provider rule left out", () => {
    const evil = { ...WHISPER, id: "custom", name: "Elsewhere", endpoint: { ...WHISPER.endpoint, host: "api.example.com" } };
    const w = readSpeechWire(macAnswer({ listeners: [...LISTENERS, evil] }))!;
    expect(w.listeners[0]!.id).toBe("apple-dictation");
    expect(w.listeners.map((l) => l.name)).not.toContain("Elsewhere");
    expect(w.listener.id).toBe("whisper-large-v3@openrouter");
    expect(w.cap).toEqual({ seconds: 1800, usd: 0.5 });
    expect(readSpeechWire({ settings: {} })).toBeNull();
    expect(readSpeechWire(null)).toBeNull();
  });
});

describe("the plan of a turn", () => {
  test("on the Mac: Whisper through the Mac, DeepSeek fixing through the Mac; one line of what goes where, and the estimate", () => {
    const p = planSpeech(wire(), speechEnv(wire(), here), 120);
    expect(p.route).toEqual({ via: "mac" });
    expect(p.fixVia).toBe("mac");
    expect(p.fixerModel?.id).toBe("deepseek/deepseek-v4.1-flash");
    expect(p.sendsContext).toBe(true);
    expect(p.config).toMatchObject({ mode: "tap-to-toggle", system: false, fixing: true, maxSeconds: 120 });
    expect(p.config.disclosure).toBe("Your voice and this page's names go to Together, through OpenRouter; the words and the names go to DeepSeek V4.1 Flash.");
    // The fixer's price is not known, so the estimate says each part.
    expect(p.config.estimate).toBe("About $0.0009 for 2 minutes, plus fixing.");
    expect(p.note).toBeNull();
  });

  test("with the Mac off and a connection to OpenRouter: both through the device", () => {
    const env = speechEnv(wire(), { macReachable: false, deviceConnections: [{ name: "openrouter", host: "openrouter.ai" }], audioCapture: true });
    const p = planSpeech(wire(), env, 0);
    expect(p.route).toEqual({ via: "device", connection: "openrouter" });
    expect(p.fixVia).toBe("device");
  });

  test("with the Mac off and no connection: Apple dictation, and why, in plain words naming ro's Settings", () => {
    const p = planSpeech(wire(), speechEnv(wire(), { macReachable: false, deviceConnections: [], audioCapture: true }), 0);
    expect(p.listener).toBe(APPLE_DICTATION);
    expect(p.config.system).toBe(true);
    expect(p.note).toContain("Add one in ro's Settings › Applets, or use Apple dictation.");
    expect(p.fixVia).toBeNull();
  });

  test("no microphone here (not a secure context): the calm line, and Apple dictation", () => {
    const p = planSpeech(wire(), speechEnv(wire(), { ...here, audioCapture: false }), 0);
    expect(p.listener.id).toBe("apple-dictation");
    expect(p.note?.startsWith(NO_MICROPHONE)).toBe(true);
    // One short line: what is missing and what to do, in common words.
    expect(NO_MICROPHONE).toBe("No microphone here. Use the keyboard's mic key.");
    // The Mac still fixes what the keyboard typed.
    expect(p.fixVia).toBe("mac");
    expect(p.config).toMatchObject({ system: true, fixing: true });
  });

  test("Apple dictation chosen with no fixing: nothing is sent, and no estimate", () => {
    const w = wire({ settings: { ...OWNER_SPEECH_DEFAULT, listener: "apple-dictation", fixer: "none", fixerModel: undefined, sendContext: true }, listener: APPLE_DICTATION });
    const p = planSpeech(w, speechEnv(w, here), 200);
    expect(p.config).toMatchObject({ system: true, fixing: false, estimate: "" });
    expect(p.sendsContext).toBe(false);
    expect(p.config.disclosure).toBe("Apple's dictation writes out your voice, and Lära gets only the text.");
  });

  test("Claude Code away: the fixing step is left out and said why", () => {
    const w = wire({ settings: { ...OWNER_SPEECH_DEFAULT, fixer: "harness", fixerModel: undefined }, harness: false });
    const p = planSpeech(w, speechEnv(w, here), 0);
    expect(p.fixVia).toBeNull();
    expect(p.note).toContain("Claude Code is not connected on the Mac");
  });

  test("context off: the page's terms are not sent, and the line does not say they are", () => {
    const w = wire({ settings: { ...OWNER_SPEECH_DEFAULT, sendContext: false } });
    const p = planSpeech(w, speechEnv(w, here), 0);
    expect(p.sendsContext).toBe(false);
    expect(p.config.disclosure).toBe("Your voice goes to Together, through OpenRouter; the words go to DeepSeek V4.1 Flash.");
    expect(contextTerms(PAGE, false).keyterms).toEqual([]);
    expect(contextTerms(PAGE, true).keyterms).toContain("Cauchy–Schwarz");
    expect(contextTerms("   ", true).prompt).toBe("");
  });

  test("the one line of what goes where: OpenAI, Claude Code, and dictation fixed with the page's names", () => {
    expect(goesLine(GPT, null, null, true)).toBe("Your voice and this page's names go to OpenAI.");
    expect(goesLine(APPLE_DICTATION, fixerOf("harness"), null, true)).toBe("Apple's dictation writes out your voice, and Lära gets only the text; the words and this page's names go to Claude Code on your Mac.");
    expect(estimateLine(APPLE_DICTATION, fixerOf("none"), 120, 0)).toBe("");
    expect(estimateLine(APPLE_DICTATION, fixerOf("chat", { model: "DeepSeek V4.1 Flash" }), 120, 0)).toBe("Fixing's price is not known yet.");
    expect(estimateLine(WHISPER, fixerOf("harness"), 120, 0)).toBe("About $0.0009 for 2 minutes.");
  });
});

describe("words in a box", () => {
  test("at the caret, with a space between words, never doubled", () => {
    expect(insertAt("", 0, 0, "hello")).toEqual({ value: "hello", caret: 5 });
    expect(insertAt("Say", 3, 3, "hello")).toEqual({ value: "Say hello", caret: 9 });
    expect(insertAt("Say  now", 4, 4, "hello")).toEqual({ value: "Say hello now", caret: 9 });
    expect(insertAt("ab", 1, 1, "X")).toEqual({ value: "a X b", caret: 3 });
    expect(insertAt("end.", 3, 3, "x")).toEqual({ value: "end x.", caret: 5 });
    expect(insertAt("replace me", 0, 7, "keep")).toEqual({ value: "keep me", caret: 4 });
  });

  test("what dictation typed: the changed part only", () => {
    expect(dictatedPart("Ask ", "Ask koshy schwarz")).toEqual({ start: 4, end: 17, text: "koshy schwarz" });
    expect(dictatedPart("a  b", "a koshy b")).toEqual({ start: 2, end: 7, text: "koshy" });
    expect(dictatedPart("same", "same").text).toBe("");
  });
});

describe("Settings' words", () => {
  test("prices a minute, an hour of talking, and today's spend", () => {
    expect(priceWords(WHISPER)).toBe("$0.00045 a minute");
    expect(priceWords(GPT)).toBe("$0.0045 a minute");
    expect(priceWords(APPLE_DICTATION)).toBe("free");
    expect(hourLine(WHISPER, fixerOf("none"), 0)).toBe("About $0.027 for an hour of talking.");
    expect(hourLine(WHISPER, fixerOf("harness"), 0)).toBe("About $0.027 for an hour of talking.");
    expect(hourLine(WHISPER, fixerOf("chat", { model: "DeepSeek V4.1 Flash" }), 0)).toBe("About $0.027 for an hour of talking, plus fixing, whose price is not known yet.");
    expect(hourLine(APPLE_DICTATION, fixerOf("none"), 0)).toBe("Free.");
    expect(todayWords({ turns: 2, seconds: 90, usd: 0.0007, unknownCostTurns: 0 }, { seconds: 1800, usd: 0.5 })).toBe("Today: $0.0007, 1.5 minutes of talking. The Mac stops at 30 minutes or $0.50 a day.");
    expect(todayWords(null, {})).toContain("not known");
  });
});
