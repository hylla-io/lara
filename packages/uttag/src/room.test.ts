import { describe, expect, test } from "bun:test";
import { isModelError, ModelError } from "./errors.ts";
import { memoryLedger } from "./ledger.ts";
import { withLimits } from "./limits.ts";
import { observed, type CallStep, withReasoning } from "./observe.ts";
import { buildBody, EMPTY_ANSWER, openAiChat, streamedBody } from "./openai-core.ts";
import { withFallbacks } from "./retry.ts";
import { ROOM_MAX_TOKENS, roomPlan, withRoom } from "./room.ts";
import type { Model, Request, Response } from "./types.ts";

const schema = { type: "object", additionalProperties: false, required: ["kind"], properties: { kind: { type: "string" } } } as const;
const ask: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "read it" }] }], json: { schema, name: "region" }, maxOutputTokens: 4000 };

/** The reply the owner measured: Wafer spent all 4000 tokens thinking and wrote nothing. */
const OUT_OF_ROOM = {
  model: "deepseek/deepseek-v4.1-flash",
  provider: "Wafer",
  choices: [{ finish_reason: "length", message: { role: "assistant", content: null, reasoning: "x".repeat(50) } }],
  usage: { prompt_tokens: 1200, completion_tokens: 4000, completion_tokens_details: { reasoning_tokens: 4000 }, cost: 0.0019 },
};
const GOOD = {
  model: "deepseek/deepseek-v4.1-flash",
  provider: "Wafer",
  choices: [{ finish_reason: "stop", message: { role: "assistant", content: '{"kind":"text"}' } }],
  usage: { prompt_tokens: 1200, completion_tokens: 221, completion_tokens_details: { reasoning_tokens: 0 }, cost: 0.00016 },
};
const CUT = { ...GOOD, choices: [{ finish_reason: "length", message: { role: "assistant", content: '{"kind":"te' } }], usage: { prompt_tokens: 1200, completion_tokens: 4000, cost: 0.002 } };

/** A transport that answers each body with the next reply, and keeps every body sent. */
function scripted(answer: (body: Record<string, unknown>, n: number) => { status: number; body: unknown }) {
  const bodies: Record<string, unknown>[] = [];
  const transport = async (call: { body: string }) => {
    const body = JSON.parse(call.body) as Record<string, unknown>;
    bodies.push(body);
    const a = answer(body, bodies.length);
    return { status: a.status, body: typeof a.body === "string" ? a.body : JSON.stringify(a.body) };
  };
  return { bodies, transport };
}

describe("the reasoning control", () => {
  test("OpenRouter's unified field: off is enabled false, on is enabled true, absent says nothing", () => {
    const o = { model: "m" };
    expect(buildBody(o, { ...ask, reasoning: "off" }, true, true).reasoning).toEqual({ enabled: false });
    expect(buildBody(o, { ...ask, reasoning: "on" }, true, true).reasoning).toEqual({ enabled: true });
    expect(buildBody(o, ask, true, true).reasoning).toBeUndefined();
    expect(buildBody(o, { ...ask, reasoning: "off" }, true).reasoning).toBeUndefined();
  });

  test("sent to OpenRouter, never to a plain OpenAI-compatible endpoint unless configured", async () => {
    const s = scripted(() => ({ status: 200, body: GOOD }));
    await openAiChat({ transport: s.transport, model: "m", openRouter: true }).complete({ ...ask, reasoning: "off" });
    await openAiChat({ transport: s.transport, model: "m" }).complete({ ...ask, reasoning: "off" });
    await openAiChat({ transport: s.transport, model: "m", reasoningControl: "openrouter" }).complete({ ...ask, reasoning: "on" });
    expect(s.bodies.map((b) => b.reasoning)).toEqual([{ enabled: false }, undefined, { enabled: true }]);
  });

  test("an endpoint that refuses the field is asked again without it once, and never sent it again", async () => {
    const s = scripted((b) => (b.reasoning !== undefined ? { status: 400, body: { error: { message: "Unknown parameter: reasoning" } } } : { status: 200, body: GOOD }));
    const model = openAiChat({ transport: s.transport, model: "m", openRouter: true });
    expect(model.maxRequests?.({ ...ask, reasoning: "off" })).toBe(3);
    const r = await model.complete({ ...ask, reasoning: "off" });
    expect(r.usage.requests).toBe(2);
    await model.complete({ ...ask, reasoning: "off" });
    expect(s.bodies.map((b) => b.reasoning !== undefined)).toEqual([true, false, false]);
    expect(model.maxRequests?.({ ...ask, reasoning: "off" })).toBe(2);
  });

  test("a refusal of the field, then of structured output: each step back once", async () => {
    const s = scripted((b) =>
      b.reasoning !== undefined ? { status: 422, body: "reasoning is not supported" } : b.response_format !== undefined ? { status: 400, body: "response_format is not supported" } : { status: 200, body: GOOD },
    );
    const r = await openAiChat({ transport: s.transport, model: "m", openRouter: true }).complete({ ...ask, reasoning: "on" });
    expect(r.json).toEqual({ kind: "text" });
    expect(s.bodies).toHaveLength(3);
  });

  test("withReasoning fills a request that says nothing; a request's own setting wins", async () => {
    const seen: (string | undefined)[] = [];
    const inner: Model = { complete: async (r) => (seen.push(r.reasoning), { text: "", usage: { inputTokens: 0, outputTokens: 0 }, model: "m" }) };
    await withReasoning(inner, "on").complete(ask);
    await withReasoning(inner, "on").complete({ ...ask, reasoning: "off" });
    expect(seen).toEqual(["on", "off"]);
  });
});

describe("reading why the model stopped", () => {
  test("an empty answer at the allowance is out-of-room, with the real usage and cost and no content", async () => {
    const s = scripted(() => ({ status: 200, body: OUT_OF_ROOM }));
    const e = await openAiChat({ transport: s.transport, model: "m", openRouter: true }).complete(ask).catch((x: unknown) => x);
    expect(isModelError(e, "out-of-room")).toBe(true);
    const err = e as ModelError;
    expect(err.message).toBe("the model used its whole allowance (4000 tokens, 4000 of them thinking) and wrote no answer");
    expect(err.usage).toEqual({ inputTokens: 1200, outputTokens: 4000, reasoningTokens: 4000, costUsd: 0.0019 });
    expect(err.finish).toBe("length");
    expect(JSON.stringify(err)).not.toContain("xxxxx");
  });

  test("an answer cut at the allowance is cut-short; a good one names its finish and thinking tokens", async () => {
    const cut = await openAiChat({ transport: scripted(() => ({ status: 200, body: CUT })).transport, model: "m" }).complete(ask).catch((x: unknown) => x);
    expect(isModelError(cut, "cut-short")).toBe(true);
    expect((cut as ModelError).usage?.costUsd).toBe(0.002);
    const good = await openAiChat({ transport: scripted(() => ({ status: 200, body: GOOD })).transport, model: "m" }).complete(ask);
    expect(good.finishReason).toBe("stop");
    expect(good.reasoningTokens).toBe(0);
    expect(good.usage.costUsd).toBe(0.00016);
  });

  test("an empty answer that was not cut is a bad response that says so, never the JSON parser's words", async () => {
    const empty = { ...GOOD, choices: [{ finish_reason: "stop", message: { content: "" } }] };
    const e = await openAiChat({ transport: scripted(() => ({ status: 200, body: empty })).transport, model: "m" }).complete(ask).catch((x: unknown) => x);
    expect(isModelError(e, "bad-response") && (e as Error).message === EMPTY_ANSWER).toBe(true);
    expect((e as ModelError).usage?.costUsd).toBe(0.00016);
  });

  test("a streamed reply carries its finish reason, so a streamed empty answer is out-of-room too", async () => {
    const sse = [
      { model: "m", choices: [{ delta: { reasoning: "hmm" } }] },
      { choices: [{ delta: {}, finish_reason: "length" }] },
      { choices: [], usage: OUT_OF_ROOM.usage },
    ].map((c) => "data: " + JSON.stringify(c) + "\n\n").join("") + "data: [DONE]\n\n";
    expect((JSON.parse(streamedBody(sse)) as { choices: { finish_reason?: string }[] }).choices[0]?.finish_reason).toBe("length");
    const e = await openAiChat({ transport: async () => ({ status: 200, body: sse }), model: "m", stream: true }).complete(ask).catch((x: unknown) => x);
    expect(isModelError(e, "out-of-room")).toBe(true);
    expect((e as ModelError).usage?.reasoningTokens).toBe(4000);
  });
});

describe("the ledger books a billed failure at its real cost", () => {
  test("out of room: the reported cost and tokens, no estimate, and why in numbers", async () => {
    const ledger = memoryLedger();
    const model = withLimits(openAiChat({ transport: scripted(() => ({ status: 200, body: OUT_OF_ROOM })).transport, model: "m", openRouter: true }), {
      ledger, now: () => 1, maxCostUsd: 1, estimateCostUsd: () => 0.05,
    });
    await model.complete({ ...ask, reasoning: "on" }).catch(() => undefined);
    const [e] = await ledger.entries();
    expect(e).toMatchObject({ outcome: "out-of-room", costUsd: 0.0019, inputTokens: 1200, outputTokens: 4000, why: { kind: "out-of-room", finish: "length", completionTokens: 4000, reasoningTokens: 4000 } });
    expect(e?.costEstimateUsd).toBeUndefined();
    expect(JSON.stringify(e)).not.toContain("xxxxx");
  });

  test("a failure with no usage keeps its estimate and says its kind and status", async () => {
    const ledger = memoryLedger();
    const model = withLimits({ id: "m", complete: async () => Promise.reject(new ModelError({ kind: "unreachable", message: "no answer" })) }, { ledger, now: () => 1, maxCostUsd: 1, estimateCostUsd: () => 0.05 });
    await model.complete(ask).catch(() => undefined);
    expect((await ledger.entries())[0]).toMatchObject({ outcome: "unreachable", costEstimateUsd: 0.05, why: { kind: "unreachable" } });
  });
});

/** A model that answers by a list of outcomes in turn, keeping each request. */
function turns(outcomes: (Response | ModelError)[]): Model & { asked: Request[] } {
  const asked: Request[] = [];
  return {
    id: "m",
    asked,
    async complete(r) {
      asked.push(r);
      const o = outcomes[asked.length - 1];
      if (o === undefined) throw new Error("asked once too often");
      if (o instanceof ModelError) throw o;
      return o;
    },
  };
}
const room = (cost: number) => new ModelError({ kind: "out-of-room", message: "room", finish: "length", usage: { inputTokens: 10, outputTokens: 4000, reasoningTokens: 4000, costUsd: cost } });
const answered = (cost: number): Response => ({ text: "{}", json: {}, usage: { inputTokens: 10, outputTokens: 200, costUsd: cost }, model: "m" });

describe("withRoom: out of room, ask again with thinking off, then with more room", () => {
  test("the plan: off first when on, then twice the allowance, never past 16,000", () => {
    expect(roomPlan({ reasoning: "on", maxOutputTokens: 4000 })).toEqual([{ reasoning: "off", maxOutputTokens: 4000 }, { reasoning: "off", maxOutputTokens: 8000 }]);
    expect(roomPlan({ reasoning: "off", maxOutputTokens: 12_000 })).toEqual([{ reasoning: "off", maxOutputTokens: ROOM_MAX_TOKENS }]);
    expect(roomPlan({ reasoning: "off", maxOutputTokens: 16_000 })).toEqual([]);
    expect(roomPlan({ reasoning: "off" })).toEqual([]);
  });

  test("thinking on runs out of room; off answers; the answer's cost is both calls'", async () => {
    const m = turns([room(0.0019), answered(0.00016)]);
    const r = await withRoom(m, { reasoning: "on" }).complete(ask);
    expect(m.asked.map((a) => [a.reasoning, a.maxOutputTokens])).toEqual([["on", 4000], ["off", 4000]]);
    expect(r.usage.costUsd).toBeCloseTo(0.00206, 10);
  });

  test("asks with thinking off by default; still out of room, once more with twice the room; then the failure, with the chain's cost", async () => {
    const m = turns([room(0.0019), room(0.0035)]);
    const e = await withRoom(m).complete(ask).catch((x: unknown) => x);
    expect(m.asked.map((a) => [a.reasoning, a.maxOutputTokens])).toEqual([["off", 4000], ["off", 8000]]);
    expect(isModelError(e, "out-of-room")).toBe(true);
    expect((e as ModelError).usage?.costUsd).toBeCloseTo(0.0054, 10);
  });

  test("another failure is not asked again", async () => {
    const m = turns([new ModelError({ kind: "provider-error", status: 401, message: "no" })]);
    expect(isModelError(await withRoom(m).complete(ask).catch((x: unknown) => x), "provider-error")).toBe(true);
    expect(m.asked).toHaveLength(1);
  });

  test("a fallback model is asked once the first is out of room after its tries, and the chain's cost is summed", async () => {
    const first = turns([room(0.001), room(0.002)]);
    const second = turns([answered(0.0003)]);
    const r = await withFallbacks([withRoom(first), withRoom(second)]).complete(ask);
    expect(first.asked).toHaveLength(2);
    expect(r.usage.costUsd).toBeCloseTo(0.0033, 10);
  });
});

describe("observed: each call as a step, numbers only", () => {
  test("an answer and an out-of-room failure", async () => {
    const steps: CallStep[] = [];
    let t = 0;
    const m = observed(turns([room(0.0019), { ...answered(0.00016), provider: "Wafer", reasoningTokens: 0, finishReason: "stop" }]), (s) => steps.push(s), () => (t += 100));
    await withRoom(m, { reasoning: "on" }).complete(ask);
    expect(steps).toEqual([
      { model: "m", ms: 100, inputTokens: 10, outputTokens: 4000, reasoningTokens: 4000, costUsd: 0.0019, finish: "length", reasoning: "on", maxOutputTokens: 4000, outcome: "out-of-room" },
      { model: "m", provider: "Wafer", ms: 100, inputTokens: 10, outputTokens: 200, reasoningTokens: 0, costUsd: 0.00016, finish: "stop", reasoning: "off", maxOutputTokens: 4000, outcome: "ok" },
    ]);
  });
});
