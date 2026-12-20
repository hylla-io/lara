import { describe, expect, test } from "bun:test";
import { APPLE_DICTATION, fixerOf, type ListenerSpec } from "tal";
import { centsWords, clockWords, dictateBrief, doneCostWords, listeningBrief, listeningWords, voiceShort } from "./speech-brief.ts";

const together: ListenerSpec = { ...APPLE_DICTATION, id: "whisper-large-v3@openrouter", name: "Whisper on Together", capture: "audio", endpoint: { host: "openrouter.ai", path: "/api/v1/audio/transcriptions" } as never, price: { per: "minute", usd: 0.00045 } as never } as ListenerSpec;

describe("the listening line, short", () => {
  test("the time as m:ss of the longest turn", () => {
    expect(clockWords(3_400)).toBe("0:03");
    expect(clockWords(125_000)).toBe("2:05");
    expect(listeningWords(3_400, 120)).toBe("Listening 0:03 of 2:00.");
  });
  test("where the voice goes in one word, and about what the longest turn costs, in plain words", () => {
    expect(voiceShort(together)).toBe("Together");
    const line = listeningBrief(together, fixerOf("none"), 120, 0);
    expect(line).toBe("to Together · under a cent");
    // Short enough to sit beside the time on a phone: one line of about 40 characters.
    expect((listeningWords(3_400, 120) + " " + line).length).toBeLessThan(60);
  });
  test("a fixer is named as such; nothing leaves the device with Apple dictation", () => {
    // Claude Code on the Mac fixes on the subscription: the listening's own price is the turn's.
    expect(listeningBrief(together, fixerOf("harness"), 120, 0)).toBe("to Together · under a cent");
    // A chat fixer whose price is not known yet.
    expect(listeningBrief(together, fixerOf("chat"), 120, 0)).toBe("to Together · under a cent, plus fixing");
    expect(listeningBrief(APPLE_DICTATION, fixerOf("none"), 120, 0)).toBe("");
  });
});

describe("cost in plain words", () => {
  test("never a raw fraction of a cent", () => {
    expect(centsWords(0)).toBe("free");
    expect(centsWords(0.000035)).toBe("under a cent");
    expect(centsWords(0.0099)).toBe("under a cent");
    expect(centsWords(0.012)).toBe("about $0.01");
    expect(centsWords(1.5)).toBe("about $1.50");
  });
  test("a finished turn's cost, once", () => {
    expect(doneCostWords([])).toBe("");
    expect(doneCostWords([{ usd: 0.000015, kind: "reported" }, { usd: 0.00002, kind: "reported" }])).toBe("Under a cent.");
    expect(doneCostWords([{ usd: 0.03, kind: "estimated" }])).toBe("About $0.03.");
    expect(doneCostWords([{ usd: null, kind: "unknown" }])).toBe("Cost not known.");
    expect(doneCostWords([{ usd: 0, kind: "subscription" }])).toBe("No charge (subscription).");
    expect(doneCostWords([{ usd: 0, kind: "free" }])).toBe("Free.");
  });
  test("with the keyboard's dictation: who fixes, and about what it costs; nothing when nothing is fixed", () => {
    expect(dictateBrief("", fixerOf("none"), 120, 0)).toBe("");
    expect(dictateBrief("DeepSeek V4.1 Flash", fixerOf("chat"), 120, 0)).toBe("fixed by DeepSeek V4.1 Flash · price not known");
    expect(dictateBrief("Claude Code", fixerOf("harness"), 120, 0)).toBe("fixed by Claude Code · no charge per call");
  });
});
