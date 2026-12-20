import { describe, expect, test } from "bun:test";
import { AgentReplyError, EMPTY_ANSWER, READ_WORDS, readFailureWords, readRegion, type ReaderModel } from "./reading.ts";
import { thinkFactor, thinks, thinkWords } from "./think.ts";
import { readJobChoice } from "./models.ts";

/** uttag's ModelError by its shape: an Error with kind, status, usage. */
const modelError = (kind: string, message = "x", more: Record<string, unknown> = {}): Error => Object.assign(new Error(message), { kind, ...more });

describe("the words of a reading that ran out of room", () => {
  test("out-of-room and cut-short say so, never 'could not be understood'", () => {
    expect(READ_WORDS.room).toBe("The reader ran out of room before it answered. Your ink is safe. Try again.");
    expect(readFailureWords(modelError("out-of-room", "the model used its whole allowance (4000 tokens, 4000 of them thinking) and wrote no answer"))).toBe(READ_WORDS.room);
    expect(readFailureWords(modelError("cut-short"))).toBe(READ_WORDS.room);
  });

  test("an empty answer that was not cut is a plain failure; content that fails the check is 'could not be understood'", () => {
    expect(readFailureWords(modelError("bad-response", EMPTY_ANSWER))).toBe(READ_WORDS.failed);
    expect(readFailureWords(modelError("bad-response", "the model's answer is not valid JSON"))).toBe(READ_WORDS.shape);
    expect(readFailureWords(new AgentReplyError(["kind must be \"text\""]))).toBe(READ_WORDS.shape);
  });

  test("readRegion asks with the given reasoning, and an out-of-room failure is the room sentence", async () => {
    const seen: (string | undefined)[] = [];
    const model: ReaderModel = {
      complete: async (r) => {
        seen.push(r.reasoning);
        throw modelError("out-of-room");
      },
    };
    const read = await readRegion({ model, want: "text", base64: "AA==", reasoning: "off" });
    expect(read).toEqual({ ok: false, error: READ_WORDS.room });
    expect(seen).toEqual(["off"]);
  });
});

describe("Let it think", () => {
  test("off for reading and fixing, on for the tutor, the agent and explainers; the person's choice wins", () => {
    expect([thinks("read", undefined), thinks("fix", {}), thinks("tutor", undefined), thinks("agent", undefined), thinks("explainer", undefined)]).toEqual([false, false, true, true, true]);
    expect(thinks("read", { think: true })).toBe(true);
    expect(thinks("meaning", { think: true })).toBe(false);
  });

  test("the cost factor comes from the two measurements: $0.0019 and $0.0035 against $0.00016", () => {
    expect(thinkFactor()).toEqual({ low: 12, high: 22 });
    expect(thinkWords()).toBe("Thinking is on: slower, and it can cost 12 to 22 times more for a reading (measured once on one page).");
  });

  test("a choice takes think for a chat job, as true or false only", () => {
    expect(readJobChoice({ think: true }, "c", "read")).toEqual({ think: true });
    expect(readJobChoice({ route: "openrouter", model: "a/b", think: false }, "c", "fix")).toEqual({ route: "openrouter", model: "a/b", think: false });
    expect(() => readJobChoice({ think: "yes" }, "c", "tutor")).toThrow("c.think must be true or false");
    expect(() => readJobChoice({ think: true }, "c", "meaning")).toThrow();
  });
});
