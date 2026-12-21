/**
 * The two direct chat routes (direct-models.ts): Anthropic's and OpenAI's own APIs, each offered and taken only when
 * its key is in the server's environment, the key read at the moment of each call and never in a reply, the ledger or
 * a log line. Every call goes to a fake fetch that records it and answers in the API's documented shape: no real call.
 */
import { describe, expect, test } from "bun:test";
import { ModelError, memoryLedger, type LedgerEntry, type Model, withLimits } from "uttag";
import type { StartModels } from "./live-models.ts";
import { effectiveModels, thinking } from "./live-models.ts";
import { currentDirectId, DIRECT_MODELS, directModel, listCost, thinkable, withListPrice } from "./direct-models.ts";
import { chatPrice, fixerChatPrice } from "./model-prices.ts";
import { ledgerSpent, sumSince } from "./model-spend.ts";
import { type JobView, modelsView, patchRefusal, type Reach } from "./models-api.ts";
import { reachOf } from "./models-setup.ts";
import { makeReader } from "./reader.ts";

const ANTHROPIC_KEY = "fake-anthropic-key";
const OPENAI_KEY = "fake-openai-key";

/** The fake HTTP edge: each request recorded, each answered by answer(). */
function recorder(answer: (url: string) => { status: number; body: unknown }) {
  const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const replies: string[] = [];
  const fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const a = answer(url);
    const text = JSON.stringify(a.body);
    replies.push(text);
    return new Response(text, { status: a.status });
  }) as unknown as typeof globalThis.fetch;
  return { seen, replies, fetch };
}
const anthropicSaid = (model: string, text: string) => ({ status: 200, body: { id: "msg_1", type: "message", role: "assistant", model, content: [{ type: "text", text }], stop_reason: "end_turn", usage: { input_tokens: 1000, output_tokens: 100 } } });
const openaiSaid = (model: string, text: string) => ({ status: 200, body: { model, choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 100 } } });

/** An environment read by name, counting each read of a key. */
function envWith(values: Record<string, string>) {
  const reads: string[] = [];
  return { reads, env: (name: string) => (name.endsWith("_API_KEY") && name in values ? (reads.push(name), values[name]) : values[name]) };
}

const START: StartModels = {
  read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: [], providers: ["wafer", "sail-research", "together"] },
  tutor: { route: "claude-code", model: "opus", providers: [] },
  meaning: null,
};
const job = (jobs: readonly JobView[], j: string): JobView => jobs.find((x) => x.job === j)!;

describe("the routes offered", () => {
  test("each direct route only with its key, by name only: never a value", () => {
    expect(reachOf((n) => ({ ANTHROPIC_API_KEY: ANTHROPIC_KEY })[n])).toEqual({ openrouter: false, openai: false, anthropic: true, claudeCode: true });
    expect(reachOf(() => undefined)).toEqual({ openrouter: false, openai: false, anthropic: false, claudeCode: true });
    const none = modelsView({ start: START, saved: {}, reach: { openrouter: true, openai: false, anthropic: false, claudeCode: true }, spend: {}, voice: null });
    for (const j of ["read", "tutor", "explainer", "agent"]) expect(job(none.jobs, j).routes.map((r) => r.route).filter((r) => r === "anthropic" || r === "openai")).toEqual([]);
    const both = modelsView({ start: START, saved: {}, reach: { openrouter: true, openai: true, anthropic: true, claudeCode: true }, spend: {}, voice: null });
    expect(job(both.jobs, "read").routes.map((r) => r.route)).toEqual(["openrouter", "claude-code", "anthropic", "openai"]);
    expect(job(both.jobs, "agent").routes.map((r) => r.route)).toEqual(["same-as-tutor", "openrouter", "claude-code", "anthropic", "openai"]);
    expect(JSON.stringify(both)).not.toContain(ANTHROPIC_KEY);
  });

  test("plain words, the listed models with names and list prices, and the one sends-line", () => {
    const reach: Reach = { openrouter: true, openai: true, anthropic: true, claudeCode: true };
    const v = modelsView({ start: START, saved: { read: { route: "anthropic", model: "claude-sonnet-5-6" }, tutor: { route: "openai", model: "gpt-6.3-astra" } }, reach, spend: {}, voice: null });
    const read = job(v.jobs, "read");
    expect(read).toMatchObject({ route: "anthropic", where: "On your Mac, straight to Anthropic", model: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", sends: "Your writing goes as a picture to Anthropic.", spendKind: "reported" });
    expect(read.price).toEqual({ kind: "list", words: "$2 in, $10 out per million tokens", checked: "2026-12-21" });
    const anthropic = read.routes.find((r) => r.route === "anthropic")!;
    expect(anthropic.options.map((o) => [o.model, o.name, o.price.words])).toEqual([
      ["claude-opus-5-6", "Claude Opus 5.6", "$4 in, $20 out per million tokens"],
      ["claude-sonnet-5-6", "Claude Sonnet 5.6", "$2 in, $10 out per million tokens"],
      ["claude-haiku-5-5", "Claude Haiku 5.5", "$0.1 in, $0.5 out per million tokens"],
    ]);
    expect(anthropic.other).toBe(false);
    expect(read.routes.find((r) => r.route === "openai")!.sends).toBe("Your writing goes as a picture to OpenAI.");
    expect(read.providers).toBeUndefined();
    const tutor = job(v.jobs, "tutor");
    expect(tutor).toMatchObject({ where: "On your Mac, straight to OpenAI", name: "GPT-6.3 Astra", sends: "Your question and the text you ask about go to OpenAI." });
    expect(job(v.jobs, "explainer").sends).toBe("Made with the tutor's model: the question and the course's text go to OpenAI.");
  });

  test("Let it think only where the docs give a switch; absent where the model always thinks", () => {
    expect(DIRECT_MODELS.filter((m) => m.think === "switch").map((m) => m.id)).toEqual(["claude-haiku-5-5", "gpt-6.1-terra", "gpt-6-luna"]);
    const reach: Reach = { openrouter: true, openai: true, anthropic: true, claudeCode: true };
    const v = modelsView({ start: START, saved: { read: { route: "anthropic", model: "claude-haiku-5-5" }, tutor: { route: "anthropic", model: "claude-opus-5-6" }, agent: { route: "openai", model: "gpt-6-luna", think: false } }, reach, spend: {}, voice: null });
    expect(job(v.jobs, "read").think).toEqual({ on: false, words: null });
    expect(job(v.jobs, "tutor").think).toBeUndefined();
    expect(job(v.jobs, "agent").think).toEqual({ on: false, words: null });
    // On, its words are what the companies' docs say, not the one measurement made through OpenRouter.
    const on = modelsView({ start: START, saved: { tutor: { route: "anthropic", model: "claude-haiku-5-5" } }, reach, spend: {}, voice: null });
    expect(job(on.jobs, "tutor").think).toEqual({ on: true, words: "Thinking is on: slower, and its thinking is paid as output tokens." });
    expect([thinkable("anthropic", "claude-opus-5-6"), thinkable("anthropic", "claude-sonnet-5-6"), thinkable("openai", "gpt-6.2-sol"), thinkable("claude-code", "opus"), thinkable("openrouter", "a/b")]).toEqual([false, false, false, false, true]);
  });
});

describe("a change is checked", () => {
  const noAnthropic: Reach = { openrouter: true, openai: true, anthropic: false, claudeCode: true };
  const all: Reach = { ...noAnthropic, anthropic: true };
  test.each([
    [{ tutor: { route: "anthropic", model: "claude-opus-5-6" } }, noAnthropic, "Anthropic has no key on this Mac, so it cannot be chosen."],
    [{ read: { route: "openai", model: "gpt-6-luna" } }, { ...all, openai: false }, "OpenAI has no key on this Mac, so it cannot be chosen."],
    [{ read: { route: "anthropic", model: "claude-3-opus" } }, all, "Straight to Anthropic, reading your handwriting uses claude-opus-5-6, claude-sonnet-5-6, claude-haiku-5-5."],
    [{ agent: { route: "openai", model: "gpt-4o" } }, all, "Straight to OpenAI, the agent on the page uses gpt-6.3-astra, gpt-6.2-sol, gpt-6.1-terra, gpt-6-luna."],
    [{ read: { route: "anthropic" } }, all, "Name the model with the route."],
    [{ tutor: { route: "anthropic", model: "claude-haiku-5-5", providers: ["wafer"] } }, all, "A provider order goes only with OpenRouter."],
  ] as const)("%p is refused", (patch, reach, message) => {
    expect(patchRefusal(patch as never, reach)).toEqual({ error: "bad-request", message });
  });
  test("a listed model with its key is taken; a provider outside Lära's list is still refused the same way", () => {
    expect(patchRefusal({ read: { route: "anthropic", model: "claude-haiku-5-5", think: true }, explainer: { route: "openai", model: "gpt-6.2-sol" } }, all)).toBeNull();
    expect(patchRefusal({ read: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } }, all)).toEqual({ error: "provider-not-allowed", message: "Model calls go only to wafer, sail-research and together. deepinfra is not allowed." });
  });
  test("an old Opus or Sonnet 5.5 id, saved, is read as its 5.6 successor; other ids are left alone", () => {
    const eff = effectiveModels(START, { read: { route: "anthropic", model: "claude-opus-5-5" }, tutor: { route: "anthropic", model: "claude-sonnet-5-5", think: false }, agent: { route: "anthropic", model: "claude-haiku-5-5" } });
    expect(eff.read).toMatchObject({ route: "anthropic", model: "claude-opus-5-6" });
    expect(eff.tutor).toEqual({ route: "anthropic", model: "claude-sonnet-5-6", providers: [], think: false });
    expect(eff.agent).toMatchObject({ model: "claude-haiku-5-5" });
    const reach: Reach = { openrouter: true, openai: true, anthropic: true, claudeCode: true };
    const v = modelsView({ start: START, saved: { tutor: { route: "anthropic", model: "claude-sonnet-5-5" } }, reach, spend: {}, voice: null });
    expect(job(v.jobs, "tutor")).toMatchObject({ model: "claude-sonnet-5-6", name: "Claude Sonnet 5.6" });
    expect([currentDirectId("anthropic", "claude-opus-5-5"), currentDirectId("anthropic", "claude-sonnet-5-5"), currentDirectId("anthropic", "claude-haiku-5-5"), currentDirectId("openai", "claude-opus-5-5"), currentDirectId("openrouter", "anthropic/claude-sonnet-5.5")]).toEqual(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-opus-5-5", "anthropic/claude-sonnet-5.5"]);
  });
  test("a saved direct choice is used as it was saved", () => {
    const eff = effectiveModels(START, { read: { route: "openai", model: "gpt-6.1-terra", think: true }, tutor: { route: "anthropic", model: "claude-sonnet-5-6" } });
    expect(eff.read).toEqual({ route: "openai", model: "gpt-6.1-terra", fallbacks: [], providers: [], think: true });
    expect(eff.tutor).toEqual({ route: "anthropic", model: "claude-sonnet-5-6", providers: [] });
  });
});

const page = { messages: [{ role: "user" as const, parts: [{ type: "image" as const, mediaType: "image/png", data: "iVBORw0KGgo=" }, { type: "text" as const, text: "Read it." }] }], system: "You read handwriting.", maxOutputTokens: 1200, temperature: 0 };

describe("the reader straight to each API", () => {
  test("Anthropic: the picture as a base64 image block to /v1/messages, the key read at the call only, booked at the list price", async () => {
    const r = recorder(() => anthropicSaid("claude-haiku-5-5", '{"text":"x"}'));
    const e = envWith({ ANTHROPIC_API_KEY: ANTHROPIC_KEY });
    const ledger = memoryLedger();
    const logs: string[] = [];
    const reader = makeReader({ kind: "anthropic", env: e.env, readModel: "claude-haiku-5-5", providers: [], maxUsdPerDay: 1, estimateUsdPerCall: 0.05, ledger, now: () => 1000, onLedgerError: (x) => logs.push(String(x)), fetch: r.fetch });
    if (!reader.ready) throw new Error(reader.why);
    const readsAtSetUp = e.reads.length;
    const res = await (reader.model as unknown as Model).complete(page);
    expect(e.reads.length).toBe(readsAtSetUp + 1);
    expect(r.seen[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(r.seen[0]!.headers["x-api-key"]).toBe(ANTHROPIC_KEY);
    expect(r.seen[0]!.body.messages).toEqual([{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo=" } }, { type: "text", text: "Read it." }] }]);
    // "Let it think" off for reading, sent as Haiku 5.5 takes it; no temperature under the API version sent.
    expect(r.seen[0]!.body.thinking).toEqual({ type: "disabled" });
    expect("temperature" in r.seen[0]!.body).toBe(false);
    expect(res.usage.costUsd).toBeCloseTo((1000 * 0.1 + 100 * 0.5) / 1e6, 12);
    const entries = await ledger.entries();
    expect(entries.map((x) => [x.model, x.provider, x.outcome])).toEqual([["claude-haiku-5-5", "anthropic-api", "ok"]]);
    // Paid per call, not on a subscription, though its id has no maker.
    expect(sumSince(ledgerSpent(entries), 0, 2000)).toMatchObject({ calls: 1, subscriptionCalls: 0, unknownCalls: 0 });
    for (const text of [JSON.stringify(entries), JSON.stringify(res.raw), res.text, ...logs, ...r.replies]) expect(text).not.toContain(ANTHROPIC_KEY);
  });

  test("OpenAI: the picture as an image_url data URL to /v1/chat/completions; Opus-like always-thinking models are never told", async () => {
    const r = recorder(() => openaiSaid("gpt-6.2-sol", '{"text":"x"}'));
    const e = envWith({ OPENAI_API_KEY: OPENAI_KEY });
    const reader = makeReader({ kind: "openai", env: e.env, readModel: "gpt-6.2-sol", providers: [], maxUsdPerDay: 1, estimateUsdPerCall: 0.05, ledger: memoryLedger(), now: () => 1000, onLedgerError: () => undefined, fetch: r.fetch });
    if (!reader.ready) throw new Error(reader.why);
    await (reader.model as unknown as Model).complete(page);
    expect(r.seen[0]!.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(r.seen[0]!.headers.authorization).toBe("Bearer " + OPENAI_KEY);
    const body = r.seen[0]!.body;
    expect((body.messages as unknown[])[1]).toEqual({ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } }, { type: "text", text: "Read it." }] });
    expect(body.max_completion_tokens).toBe(1200);
    expect(["max_tokens", "temperature", "reasoning_effort", "reasoning", "provider"].filter((k) => k in body)).toEqual([]);
  });

  test("a failed call is booked with its provider and $0 when the API reported nothing; with what it reported, when it did", async () => {
    for (const [route, model, provider, said] of [["anthropic", "claude-haiku-5-5", "anthropic-api", anthropicSaid], ["openai", "gpt-6.2-sol", "openai-api", openaiSaid]] as const) {
      const ledger = memoryLedger();
      const r = recorder(() => ({ status: 400, body: { error: { type: "invalid_request_error", message: "bad" } } }));
      const keys = route === "anthropic" ? { ANTHROPIC_API_KEY: ANTHROPIC_KEY } : { OPENAI_API_KEY: OPENAI_KEY };
      const reader = makeReader({ kind: route, env: envWith(keys).env, readModel: model, providers: [], maxUsdPerDay: 1, estimateUsdPerCall: 0.05, ledger, now: () => 1000, onLedgerError: () => undefined, fetch: r.fetch });
      if (!reader.ready) throw new Error(reader.why);
      expect(await (reader.model as unknown as Model).complete(page).catch((x: unknown) => x)).toBeInstanceOf(ModelError);
      const failed = (await ledger.entries()).filter((e) => e.outcome !== "ok");
      expect(failed.length).toBeGreaterThan(0);
      for (const e of failed) expect([e.provider, e.costUsd]).toEqual([provider, 0]);
      expect(sumSince(ledgerSpent(await ledger.entries()), 0, 2000)).toMatchObject({ usd: 0, unknownCalls: 0 });
      // The tutor's chat model, booked the same way (index.ts chatModel): its key gone, nothing sent, $0 at that provider.
      const chat = memoryLedger();
      await withLimits(directModel(route, model, { env: () => undefined, fetch: recorder(() => said(model, "x")).fetch }), { ledger: chat, now: () => 1, provider }).complete(page).catch(() => undefined);
      expect((await chat.entries()).map((e) => [e.provider, e.costUsd, e.outcome])).toEqual([[provider, 0, "unreachable"]]);
    }
  });

  test("without its key the reader is not ready and says which variable, never a value", () => {
    const reader = makeReader({ kind: "anthropic", env: () => undefined, readModel: "claude-haiku-5-5", providers: [], maxUsdPerDay: 1, estimateUsdPerCall: 0.05, ledger: memoryLedger(), now: () => 1, onLedgerError: () => undefined });
    expect(reader).toEqual({ ready: false, kind: "anthropic", why: "ANTHROPIC_API_KEY is not set in the server's environment" });
  });

  test("a key taken away after the start stops the next call before anything is sent", async () => {
    const r = recorder(() => anthropicSaid("claude-opus-5-6", "hi"));
    const values: Record<string, string> = { ANTHROPIC_API_KEY: ANTHROPIC_KEY };
    const m = directModel("anthropic", "claude-opus-5-6", { env: (n) => values[n], fetch: r.fetch });
    delete values.ANTHROPIC_API_KEY;
    const error = await m.complete(page).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).message).toBe("ANTHROPIC_API_KEY is not set in the server's environment");
    expect(r.seen.length).toBe(0);
  });

  test("the tutor's thinking: a model with a switch is told, one that always thinks is not", async () => {
    const r = recorder((url) => (url.includes("anthropic") ? anthropicSaid("claude-haiku-5-5", "hi") : openaiSaid("gpt-6.3-astra", "hi")));
    const env = (n: string) => ({ ANTHROPIC_API_KEY: ANTHROPIC_KEY, OPENAI_API_KEY: OPENAI_KEY })[n];
    const ask = { messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "why?" }] }] };
    await thinking({ route: "anthropic", model: "claude-haiku-5-5", providers: [], think: false }, directModel("anthropic", "claude-haiku-5-5", { env, fetch: r.fetch })).complete(ask);
    await thinking({ route: "anthropic", model: "claude-haiku-5-5", providers: [] }, directModel("anthropic", "claude-haiku-5-5", { env, fetch: r.fetch })).complete(ask);
    // Sonnet 5.6 and Opus 5.6 think always: no thinking field is sent, even for think: false.
    await thinking({ route: "anthropic", model: "claude-sonnet-5-6", providers: [], think: false }, directModel("anthropic", "claude-sonnet-5-6", { env, fetch: r.fetch })).complete(ask);
    await thinking({ route: "openai", model: "gpt-6.3-astra", providers: [], think: false }, directModel("openai", "gpt-6.3-astra", { env, fetch: r.fetch })).complete(ask);
    expect(r.seen.map((s) => s.body.thinking ?? s.body.reasoning_effort ?? null)).toEqual([{ type: "disabled" }, { type: "adaptive" }, null, null]);
  });
});

describe("prices and the spend cap", () => {
  test("a model with no price in the repository shows Price not known", () => {
    expect(chatPrice("anthropic", "claude-unlisted")).toEqual({ kind: "unknown", words: "Price not known" });
    expect(chatPrice("openai", "text-embedding-3-small")).toEqual({ kind: "unknown", words: "Price not known" });
    expect(chatPrice("openrouter", "qwen/qwen3.8-27b")).toEqual({ kind: "unknown", words: "Price not known" });
  });

  test("a fixer's own price is shown; it was dropped before, as chatPrice has none for OpenRouter", () => {
    expect(fixerChatPrice({ price: { inputPerMTokUsd: 0.1, outputPerMTokUsd: 0.4 } })).toEqual({ kind: "list", words: "$0.1 in, $0.4 out per million tokens" });
    expect(fixerChatPrice({})).toEqual({ kind: "unknown", words: "Price not known" });
    expect(fixerChatPrice(undefined)).toEqual({ kind: "unknown", words: "Price not known" });
  });

  test("the list price takes the higher tier when a prompt passes it", () => {
    const haiku = DIRECT_MODELS.find((m) => m.id === "claude-haiku-5-5")!.price;
    expect(listCost(haiku, { inputTokens: 100_000, outputTokens: 0 })).toBeCloseTo(0.01, 12);
    expect(listCost(haiku, { inputTokens: 100_001, outputTokens: 1_000_000 })).toBeCloseTo(100_001 * 0.5e-6 + 2.5, 9);
    expect(listCost(undefined, { inputTokens: 1, outputTokens: 1 })).toBeUndefined();
  });

  test("an unknown price never lets spend run uncapped: each call counts at its estimate, and the cap refuses before sending", async () => {
    let sent = 0;
    const unpriced: Model = { id: "x", complete: async () => (sent++, { text: "ok", usage: { inputTokens: 10_000_000, outputTokens: 0 }, model: "x" }) };
    const ledger = memoryLedger();
    const capped = withLimits(withListPrice(unpriced, undefined), { ledger, now: () => 1, maxCostUsd: 0.1, estimateCostUsd: () => 0.05, onLedgerError: () => undefined });
    const ask = { messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "a" }] }] };
    await capped.complete(ask);
    await capped.complete(ask);
    const third = await capped.complete(ask).catch((e: unknown) => e);
    expect((third as ModelError).kind).toBe("refused-by-limits");
    expect(sent).toBe(2);
    const entries: readonly LedgerEntry[] = await ledger.entries();
    expect(entries.map((e) => [e.costUsd ?? null, e.costEstimateUsd ?? null])).toEqual([[null, 0.05], [null, 0.05], [null, null]]);
    // The spend view says the calls' cost was not reported, never $0.
    expect(sumSince(ledgerSpent(entries), 0, 2)).toMatchObject({ usd: null, calls: 2, unknownCalls: 2 });
  });

  test("a priced direct model is capped at its real tokens: a large call is counted at its list cost", async () => {
    const r = recorder(() => ({ status: 200, body: { model: "gpt-6.3-astra", choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 20_000, completion_tokens: 2_000 } } }));
    const ledger = memoryLedger();
    const m = withLimits(directModel("openai", "gpt-6.3-astra", { env: () => OPENAI_KEY, fetch: r.fetch }), { ledger, now: () => 1, maxCostUsd: 0.3, estimateCostUsd: () => 0.01, onLedgerError: () => undefined });
    const ask = { messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "a" }] }] };
    await m.complete(ask);
    await m.complete(ask);
    // Each call cost 20,000 × $8 + 2,000 × $40 per million = $0.24, so the third is refused though the estimate is $0.01.
    expect(((await m.complete(ask).catch((e: unknown) => e)) as ModelError).kind).toBe("refused-by-limits");
    expect(r.seen.length).toBe(2);
  });
});
