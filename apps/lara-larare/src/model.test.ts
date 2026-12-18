import { describe, expect, test } from "bun:test";
import { type ClaudeCodeStrippedOptions, fakeModel, type FromEnv, memoryLedger, type Model } from "uttag";
import { tutorChoice, tutorModel } from "./model.ts";
import { TUTOR_SYSTEM_LINES, TUTOR_SYSTEM_PROMPT } from "./prompt.ts";

const base = { ledger: memoryLedger(), now: () => 0, maxCalls: 2 };

describe("tutorChoice", () => {
  const cases: [Record<string, string>, unknown][] = [
    [{}, { kind: "claude-code", model: "opus" }],
    [{ LARA_TUTOR: "claude-code:opus" }, { kind: "claude-code", model: "opus" }],
    [{ LARA_TUTOR: "openrouter:qwen/some-model", LARA_TUTOR_PROVIDERS: "a, b" }, { kind: "openrouter", model: "qwen/some-model", providers: ["a", "b"] }],
  ];
  for (const [env, want] of cases) test(JSON.stringify(env), () => expect(tutorChoice(env)).toEqual(want as never));
  test("refuses what it does not know", () => {
    expect(tutorChoice({ LARA_TUTOR: "openrouter:" })).toHaveProperty("error");
    expect(tutorChoice({ LARA_TUTOR: "openrouter:x" })).toHaveProperty("error");
    expect(tutorChoice({ LARA_TUTOR: "claude-code:haiku" })).toHaveProperty("error");
  });
});

test("the system prompt is about ten lines", () => {
  expect(TUTOR_SYSTEM_LINES.length).toBeLessThanOrEqual(12);
  expect(TUTOR_SYSTEM_PROMPT.split("\n").length).toBe(TUTOR_SYSTEM_LINES.length);
});

describe("tutorModel", () => {
  test("by default: the stripped Claude Code harness on opus, carrying the prompt once", async () => {
    let made: ClaudeCodeStrippedOptions | undefined;
    const inner = fakeModel([{ text: "ok" }], { id: "claude-code-stripped:opus" });
    const m = tutorModel({}, { ...base, ledger: memoryLedger(), makeClaude: (o) => ((made = o), inner) });
    expect(made).toEqual({ model: "opus", systemPrompt: TUTOR_SYSTEM_PROMPT });
    await m.complete({ system: TUTOR_SYSTEM_PROMPT, messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] });
    expect(inner.requests[0]?.system).toBeUndefined();
  });

  test("caps calls through the ledger", async () => {
    const ledger = memoryLedger();
    const inner = fakeModel([{ text: "1" }, { text: "2" }, { text: "3" }], { id: "claude-code-stripped:opus" });
    const m = tutorModel({}, { ledger, now: () => 0, maxCalls: 2, makeClaude: () => inner });
    const ask = () => m.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "q" }] }] });
    await ask();
    await ask();
    await expect(ask()).rejects.toMatchObject({ kind: "refused-by-limits" });
    expect((await ledger.entries()).length).toBe(3);
  });

  test("openrouter: built by fromEnv with the provider allow-list, which is also checked on the reply", async () => {
    const seen: { model: string; providers: readonly string[] | undefined }[] = [];
    const inner = fakeModel([{ text: "ok", provider: "elsewhere" }], { id: "qwen/x" });
    const makeEnv = (): FromEnv => ({
      found: ["OPENROUTER_API_KEY"],
      openRouter: (model, o) => (seen.push({ model, providers: o?.allowedProviders }), inner as Model),
    });
    const m = tutorModel({ LARA_TUTOR: "openrouter:qwen/x", LARA_TUTOR_PROVIDERS: "Good" }, { ...base, ledger: memoryLedger(), makeEnv });
    expect(seen).toEqual([{ model: "qwen/x", providers: ["Good"] }]);
    await expect(m.complete({ messages: [{ role: "user", parts: [{ type: "text", text: "q" }] }] })).rejects.toMatchObject({ kind: "provider-not-allowed" });
  });

  test("openrouter with no key is refused at once", () => {
    expect(() => tutorModel({ LARA_TUTOR: "openrouter:x", LARA_TUTOR_PROVIDERS: "a" }, { ...base, makeEnv: () => ({ found: [] }) })).toThrow("OPENROUTER_API_KEY");
  });
});
