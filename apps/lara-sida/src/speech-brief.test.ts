import { describe, expect, test } from "bun:test";
import { APPLE_DICTATION, fixerOf, type ListenerSpec } from "tal";
import { clockWords, listeningBrief, listeningWords, voiceShort } from "./speech-brief.ts";

const together: ListenerSpec = { ...APPLE_DICTATION, id: "whisper-large-v3@openrouter", name: "Whisper on Together", capture: "audio", endpoint: { host: "openrouter.ai", path: "/api/v1/audio/transcriptions" } as never, price: { per: "minute", usd: 0.00045 } as never } as ListenerSpec;

describe("the listening line, short", () => {
  test("the time as m:ss of the longest turn", () => {
    expect(clockWords(3_400)).toBe("0:03");
    expect(clockWords(125_000)).toBe("2:05");
    expect(listeningWords(3_400, 120)).toBe("Listening 0:03 of 2:00.");
  });
  test("where the voice goes in one word, and about what the longest turn costs", () => {
    expect(voiceShort(together)).toBe("Together");
    const line = listeningBrief(together, fixerOf("none"), 120, 0);
    expect(line).toBe("to Together · about $0.0009");
    // Short enough to sit beside the time on a phone: one line of about 40 characters.
    expect((listeningWords(3_400, 120) + " " + line).length).toBeLessThan(60);
  });
  test("a fixer is named as such; nothing leaves the device with Apple dictation", () => {
    // Claude Code on the Mac fixes on the subscription: the listening's own price is the turn's.
    expect(listeningBrief(together, fixerOf("harness"), 120, 0)).toBe("to Together · about $0.0009");
    // A chat fixer whose price is not known yet.
    expect(listeningBrief(together, fixerOf("chat"), 120, 0)).toBe("to Together · about $0.0009 + fixing");
    expect(listeningBrief(APPLE_DICTATION, fixerOf("none"), 120, 0)).toBe("");
  });
});
