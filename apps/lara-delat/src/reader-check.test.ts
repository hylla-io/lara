import { describe, expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { CHECK_TEXT, type CheckCall, checkPicture, runReaderCheck, stepWords } from "./reader-check.ts";
import { READ_WORDS, type ReaderModel } from "./reading.ts";

const reply = (text: string) => {
  const json = { kind: "text", text, latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
  return { text: JSON.stringify(json), json, usage: { inputTokens: 900, outputTokens: 60, costUsd: 0.0002 }, model: "fake/reader", provider: "Wafer" };
};

describe("the test picture", () => {
  test("a valid grayscale PNG whose pixels draw five characters, the same bytes each time", () => {
    const { png, width, height } = checkPicture();
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(png.buffer, png.byteOffset);
    expect([view.getUint32(16), view.getUint32(20), png[24], png[25]]).toEqual([width, height, 8, 0]);
    const idatLength = view.getUint32(33);
    const raw = inflateSync(png.subarray(41, 41 + idatLength));
    expect(raw.length).toBe((width + 1) * height);
    // Columns with ink: five runs, one per character.
    const inked = Array.from({ length: width }, (_, x) => Array.from({ length: height }, (_, y) => raw[y * (width + 1) + 1 + x]).some((p) => p === 0));
    const runs = inked.reduce((n, on, x) => n + (on && !inked[x - 1] ? 1 : 0), 0);
    expect(runs).toBe([...CHECK_TEXT].length);
    expect(checkPicture().png).toEqual(png);
  });
});

describe("the self-check", () => {
  test("right: one step answered, its words and cost", async () => {
    const calls: CheckCall[] = [];
    const model: ReaderModel = {
      complete: async (r) => {
        calls.push({ model: "fake/reader", provider: "Wafer", ms: 2100, inputTokens: 900, outputTokens: 60, reasoningTokens: 0, costUsd: 0.0002, finish: "stop", ...(r.reasoning ? { reasoning: r.reasoning } : {}), outcome: "ok" });
        return reply("2 + 2 = 4");
      },
    };
    const r = await runReaderCheck({ model, calls, reasoning: "off" });
    expect(r).toEqual({ ok: true, words: "The reader read the test picture right: 2+2=4.", steps: [{ ...calls[0]!, words: "Answered (thinking off)." }], costUsd: 0.0002 });
  });

  test("out of room every time: the person's sentence, and each billed step", async () => {
    const calls: CheckCall[] = [];
    const model: ReaderModel = {
      complete: async () => {
        calls.push({ model: "fake/reader", ms: 9000, inputTokens: 900, outputTokens: 4000, reasoningTokens: 4000, costUsd: 0.0019, finish: "length", reasoning: "off", maxOutputTokens: 4000, outcome: "out-of-room" });
        throw Object.assign(new Error("room"), { kind: "out-of-room" });
      },
    };
    const r = await runReaderCheck({ model, calls });
    expect(r.ok).toBe(false);
    expect(r.words).toBe(READ_WORDS.room);
    expect(r.steps[0]?.words).toBe("Ran out of room: it used all 4000 tokens and wrote no answer (thinking off).");
    expect(r.costUsd).toBe(0.0019);
  });

  test("a wrong reading says so without quoting it", async () => {
    const r = await runReaderCheck({ model: { complete: async () => reply("2+2=5") }, calls: [] });
    expect(r).toMatchObject({ ok: false, words: "The reader answered, but not with 2+2=4. Your settings work; this model may read badly." });
  });

  test("the words of each ending", () => {
    expect(stepWords({ outcome: "provider-error", status: 429 })).toBe("The provider was busy (429).");
    expect(stepWords({ outcome: "cut-short", maxOutputTokens: 8000 })).toBe("Its answer was cut short at 8000 tokens.");
    expect(stepWords({ outcome: "refused-by-limits" })).toBe("Stopped by Lära's daily cap; nothing was sent.");
  });
});
