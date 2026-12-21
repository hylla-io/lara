import { describe, expect, test } from "bun:test";
import { ANTHROPIC_VERSION, anthropicApi, anthropicBody } from "./anthropic.ts";
import { isModelError } from "./errors.ts";
import { openAiCompatible } from "./openai.ts";
import { printedForms } from "./printed.test-support.ts";
import type { Request } from "./types.ts";

/** A fake fetch that records each request and answers from a list: no call leaves the test. */
function recorder(replies: { status: number; body: unknown }[]) {
  const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const impl = async (input: unknown, init?: RequestInit) => {
    seen.push({ url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const reply = replies[seen.length - 1];
    if (reply === undefined) throw new Error("no more replies");
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status });
  };
  return { seen, fetch: impl as unknown as typeof fetch };
}

const KEY = "fake-key";
const picture: Request = {
  system: "Read the writing.",
  maxOutputTokens: 800,
  temperature: 0,
  messages: [{ role: "user", parts: [{ type: "image", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }, { type: "text", text: "What does it say?" }] }],
};
const said = (text: string, extra: Record<string, unknown> = {}) => ({
  status: 200,
  body: { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-6", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 900, output_tokens: 40, output_tokens_details: { thinking_tokens: 12 } }, ...extra },
});

describe("Anthropic's Messages API", () => {
  test("text and a picture in the documented shape: x-api-key, anthropic-version, max_tokens, no temperature", async () => {
    const r = recorder([said("x + 1")]);
    let reads = 0;
    const model = anthropicApi({ baseUrl: "https://fake.test/v1", model: "claude-sonnet-5-6", apiKey: () => (reads++, KEY), fetch: r.fetch });
    expect(reads).toBe(0);
    const res = await model.complete(picture);
    expect(reads).toBe(1);
    expect(r.seen[0]!.url).toBe("https://fake.test/v1/messages");
    expect(r.seen[0]!.headers["x-api-key"]).toBe(KEY);
    expect(r.seen[0]!.headers.authorization).toBeUndefined();
    expect(r.seen[0]!.headers["anthropic-version"]).toBe(ANTHROPIC_VERSION);
    expect(r.seen[0]!.body).toEqual({
      model: "claude-sonnet-5-6",
      max_tokens: 800,
      system: "Read the writing.",
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } }, { type: "text", text: "What does it say?" }] }],
    });
    expect(res).toMatchObject({ text: "x + 1", model: "claude-sonnet-5-6", usage: { inputTokens: 900, outputTokens: 40 }, reasoningTokens: 12, finishReason: "end_turn" });
    expect(res.usage.costUsd).toBeUndefined();
  });

  test("thinking is sent only as the caller says each model takes it; max_tokens is always there", () => {
    const text: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] };
    const thinking = { off: { type: "disabled" }, on: { type: "adaptive" } };
    expect(anthropicBody({ model: "claude-haiku-5-5", thinking }, { ...text, reasoning: "off" }).thinking).toEqual({ type: "disabled" });
    expect(anthropicBody({ model: "claude-haiku-5-5", thinking }, { ...text, reasoning: "on" }).thinking).toEqual({ type: "adaptive" });
    expect("thinking" in anthropicBody({ model: "claude-opus-5-6" }, { ...text, reasoning: "off" })).toBe(false);
    expect(anthropicBody({ model: "claude-opus-5-6" }, text).max_tokens).toBe(16_000);
  });

  test("a JSON answer is asked for in the system text and checked", async () => {
    const r = recorder([said('{"n": 3}')]);
    const model = anthropicApi({ model: "claude-haiku-5-5", apiKey: () => KEY, fetch: r.fetch });
    const res = await model.complete({ system: "Count.", messages: [{ role: "user", parts: [{ type: "text", text: "a b c" }] }], json: { schema: { type: "object", properties: { n: { type: "number" } }, required: ["n"] } } });
    expect(r.seen[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(String(r.seen[0]!.body.system)).toContain("JSON Schema");
    expect(res.json).toEqual({ n: 3 });
  });

  test("an answer out of room, an error status and a picture type it does not take; the key in no printed error", async () => {
    const r = recorder([said("", { stop_reason: "max_tokens", usage: { input_tokens: 5, output_tokens: 800 } }), { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }]);
    const model = anthropicApi({ model: "claude-opus-5-6", apiKey: () => KEY, fetch: r.fetch });
    const errors: unknown[] = [];
    for (const req of [picture, picture, { ...picture, messages: [{ role: "user" as const, parts: [{ type: "image" as const, mediaType: "image/tiff", data: "AA==" }] }] }]) {
      try {
        await model.complete(req);
      } catch (e) {
        errors.push(e);
      }
    }
    expect(errors.map((e) => (isModelError(e) ? [e.kind, e.status ?? null] : "other"))).toEqual([["out-of-room", null], ["provider-error", 529], ["unsupported", null]]);
    expect(r.seen.length).toBe(2);
    for (const e of errors) for (const form of printedForms(e)) expect(form).not.toContain(KEY);
  });
});

describe("OpenAI's own Chat Completions", () => {
  test("a picture as an image_url data URL, max_completion_tokens, reasoning_effort none or medium, no temperature", async () => {
    const ok = { status: 200, body: { model: "gpt-6-luna", choices: [{ message: { role: "assistant", content: "x + 1" }, finish_reason: "stop" }], usage: { prompt_tokens: 50, completion_tokens: 4, completion_tokens_details: { reasoning_tokens: 0 } } } };
    const r = recorder([ok, ok]);
    const model = openAiCompatible({ baseUrl: "https://fake.test/v1", model: "gpt-6-luna", apiKey: () => KEY, fetch: r.fetch, reasoningControl: "openai-effort", maxTokensField: "max_completion_tokens", sendTemperature: false, structuredOutput: "prompt" });
    await model.complete({ ...picture, reasoning: "off" });
    await model.complete({ ...picture, reasoning: "on" });
    expect(r.seen[0]!.url).toBe("https://fake.test/v1/chat/completions");
    expect(r.seen[0]!.headers.authorization).toBe("Bearer " + KEY);
    expect(r.seen[0]!.body).toEqual({
      model: "gpt-6-luna",
      messages: [
        { role: "system", content: "Read the writing." },
        { role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AQID" } }, { type: "text", text: "What does it say?" }] },
      ],
      max_completion_tokens: 800,
      reasoning_effort: "none",
    });
    expect(r.seen[1]!.body.reasoning_effort).toBe("medium");
    expect("provider" in r.seen[0]!.body || "reasoning" in r.seen[0]!.body || "temperature" in r.seen[0]!.body).toBe(false);
  });
});
