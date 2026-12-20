import { describe, expect, test } from "bun:test";
import { applyModelsPatch, type ModelChoices, OWNER_SPEECH_DEFAULT, READ_WORDS, readRegion, thinkWords } from "lara-delat";
import { readSettings } from "tal";
import { type LedgerEntry, memoryLedger } from "uttag";
import type { StartModels } from "./live-models.ts";
import { API_MODELS_READ_CHECK, createModelsApi, modelsView, patchRefusal, type Reach } from "./models-api.ts";
import type { ModelsStore } from "./models-store.ts";
import { makeReader, type ReaderSetup } from "./reader.ts";
import { readCheck } from "./reader-check-route.ts";

const REGION = { kind: "text", text: "2+2=4", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
const outOfRoom = (cost: number, tokens: number) => ({
  model: "deepseek/deepseek-v4.1-flash", provider: "Wafer",
  choices: [{ finish_reason: "length", message: { role: "assistant", content: null, reasoning: "thinking text that must never be kept" } }],
  usage: { prompt_tokens: 1200, completion_tokens: tokens, completion_tokens_details: { reasoning_tokens: tokens }, cost },
});
const good = { model: "deepseek/deepseek-v4.1-flash", provider: "Wafer", choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(REGION) } }], usage: { prompt_tokens: 1200, completion_tokens: 221, completion_tokens_details: { reasoning_tokens: 0 }, cost: 0.00016 } };

/** A fake OpenRouter: answers each body as told, keeps every body. Nothing leaves this process. */
function fakeOpenRouter(answer: (body: Record<string, unknown>) => unknown) {
  const bodies: Record<string, unknown>[] = [];
  const fetch = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    bodies.push(body);
    return new Response(JSON.stringify(answer(body)), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { bodies, fetch };
}

function setup(o: { fetch: typeof globalThis.fetch; think?: boolean; fallbacks?: string[]; onCall?: ReaderSetup["onCall"] }) {
  const ledger = memoryLedger();
  const reader = makeReader({
    env: (n) => (n === "OPENROUTER_API_KEY" ? "test-placeholder" : undefined),
    readModel: "deepseek/deepseek-v4.1-flash",
    providers: ["wafer", "sail-research", "together"],
    maxUsdPerDay: 1,
    estimateUsdPerCall: 0.05,
    ledger,
    now: () => 1,
    onLedgerError: () => undefined,
    fetch: o.fetch,
    sleep: async () => undefined,
    ...(o.think !== undefined ? { think: o.think } : {}),
    ...(o.fallbacks !== undefined ? { fallbackModels: o.fallbacks } : {}),
    ...(o.onCall !== undefined ? { onCall: o.onCall } : {}),
  });
  if (!reader.ready) throw new Error("the test reader is not ready");
  return { reader, ledger };
}

const thinking = (b: Record<string, unknown>) => (b.reasoning as { enabled?: boolean } | undefined)?.enabled;

describe("the reader out of room (the owner's five calls, as fakes)", () => {
  test("asks with thinking off by default, in Wafer, Sail Research, Together order and no other", async () => {
    const or = fakeOpenRouter(() => good);
    const { reader } = setup({ fetch: or.fetch });
    const read = await readRegion({ model: reader.model, want: "text", base64: "AA==" });
    expect(read.ok).toBe(true);
    expect(or.bodies[0]!.reasoning).toEqual({ enabled: false });
    expect(or.bodies[0]!.max_tokens).toBe(4000);
    expect(or.bodies[0]!.provider).toEqual({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false });
  });

  test("thinking on runs out of room; asked again with thinking off it reads; both calls booked at their real cost with why", async () => {
    const or = fakeOpenRouter((b) => (thinking(b) === false ? good : outOfRoom(0.0019, 4000)));
    const { reader, ledger } = setup({ fetch: or.fetch, think: true });
    const read = await readRegion({ model: reader.model, want: "text", base64: "AA==" });
    expect(read).toMatchObject({ ok: true, model: "deepseek/deepseek-v4.1-flash", provider: "Wafer" });
    expect(read.ok && read.costUsd).toBeCloseTo(0.00206, 10);
    expect(or.bodies.map(thinking)).toEqual([true, false]);
    const entries: LedgerEntry[] = [...(await ledger.entries())];
    expect(entries.map((e) => [e.outcome, e.costUsd, e.costEstimateUsd])).toEqual([["out-of-room", 0.0019, undefined], ["ok", 0.00016, undefined]]);
    expect(entries[0]!.why).toEqual({ kind: "out-of-room", finish: "length", completionTokens: 4000, reasoningTokens: 4000 });
    expect(JSON.stringify(entries)).not.toContain("must never be kept");
  });

  test("out of room every time: thinking off, then twice the room, then the person's sentence; each call booked", async () => {
    const or = fakeOpenRouter((b) => outOfRoom(b.max_tokens === 8000 ? 0.0035 : 0.0019, Number(b.max_tokens)));
    const { reader, ledger } = setup({ fetch: or.fetch, think: true });
    const read = await readRegion({ model: reader.model, want: "text", base64: "AA==" });
    expect(read).toEqual({ ok: false, error: READ_WORDS.room });
    expect(or.bodies.map((b) => [thinking(b), b.max_tokens])).toEqual([[true, 4000], [false, 4000], [false, 8000]]);
    expect((await ledger.entries()).map((e) => e.costUsd)).toEqual([0.0019, 0.0019, 0.0035]);
  });

  test("the first model out of room after its tries: the fallback model reads, and the chain's cost is summed", async () => {
    const or = fakeOpenRouter((b) => (b.model === "vendor/fallback" ? good : outOfRoom(0.001, Number(b.max_tokens))));
    const { reader } = setup({ fetch: or.fetch, fallbacks: ["vendor/fallback"] });
    const read = await readRegion({ model: reader.model, want: "text", base64: "AA==" });
    expect(or.bodies.map((b) => b.model)).toEqual(["deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4.1-flash", "vendor/fallback"]);
    expect(read.ok && read.costUsd).toBeCloseTo(0.00216, 10);
  });
});

describe("the reader's self-check on the Mac", () => {
  test("each call is a step with model, provider, tokens, thinking tokens, cost and plain words", async () => {
    const or = fakeOpenRouter((b) => (thinking(b) === false ? good : outOfRoom(0.0019, 4000)));
    const answer = await readCheck({ reader: (onCall) => setup({ fetch: or.fetch, think: true, onCall }).reader, think: () => true, timeoutMs: 5000 });
    if (!answer.ready) throw new Error(answer.why);
    expect(answer.ok).toBe(true);
    expect(answer.words).toBe("The reader read the test picture right: 2+2=4.");
    expect(answer.steps.map((s) => [s.provider ?? null, s.outputTokens, s.reasoningTokens, s.costUsd, s.words])).toEqual([
      [null, 4000, 4000, 0.0019, "Ran out of room: it used all 4000 tokens and wrote no answer (thinking on)."],
      ["Wafer", 221, 0, 0.00016, "Answered (thinking off)."],
    ]);
    expect(answer.costUsd).toBeCloseTo(0.00206, 10);
    // The picture went as a PNG, and nothing of a person's.
    const parts = (or.bodies[0]!.messages as { content: { type: string; image_url?: { url: string } }[] }[]).at(-1)!.content;
    expect(parts.find((p) => p.type === "image_url")?.image_url?.url.startsWith("data:image/png;base64,iVBORw0KGgo")).toBe(true);
  });

  test("POST /api/models/read-check answers the check, and a reader not set up is a plain 409", async () => {
    const store: ModelsStore = { get: async () => ({}), patch: async (p) => applyModelsPatch({}, p) };
    const base = { store, start: START, reach: () => ALL, spend: async () => null, voice: async () => null, applied: () => undefined, log: () => undefined };
    const api = createModelsApi({ ...base, readCheck: async () => ({ ready: false, why: "The reader is not set up on your Mac: no key." }) });
    const refused = await api.post(API_MODELS_READ_CHECK, "{}");
    expect(refused?.status).toBe(409);
    expect(await api.post("/api/models", "{}")).toBeNull();
    const ok = createModelsApi({ ...base, readCheck: async () => ({ ready: true, model: "m", think: false, ok: true, words: "w", steps: [] }) });
    expect(await (await ok.post(API_MODELS_READ_CHECK, "{}"))!.json()).toEqual({ v: 1, ready: true, model: "m", think: false, ok: true, words: "w", steps: [] });
  });
});

const START: StartModels = {
  read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: [], providers: ["wafer", "sail-research", "together"] },
  tutor: { route: "openrouter", model: "vendor/tutor", providers: ["wafer"] },
  meaning: null,
};
const ALL: Reach = { openrouter: true, openai: false, claudeCode: true };

describe("Let it think in Settings › Models", () => {
  const { fixerModel: _f, ...ownerBase } = OWNER_SPEECH_DEFAULT;
  const view = (saved: ModelChoices, fixer = "harness") => {
    const s = readSettings({ ...ownerBase, listener: "apple-dictation", fixer, ...(fixer === "chat" ? { fixerModel: OWNER_SPEECH_DEFAULT.fixerModel } : {}) });
    if (!s.ok) throw new Error("speech settings");
    return modelsView({ start: START, saved, reach: ALL, spend: {}, voice: null, speech: s.settings });
  };
  const think = (v: ReturnType<typeof view>, j: string) => v.jobs.find((x) => x.job === j)?.think;

  test("off for reading, on for the tutor; the price words only when on; none on Claude Code or the tutor's choice", () => {
    const v = view({});
    expect(think(v, "read")).toEqual({ on: false, words: null });
    expect(think(v, "tutor")).toEqual({ on: true, words: thinkWords() });
    expect(think(v, "explainer")).toBeUndefined();
    expect(think(v, "agent")).toBeUndefined();
    expect(think(v, "fix")).toBeUndefined();
    expect(think(view({ read: { route: "claude-code" } }), "read")).toBeUndefined();
    expect(think(view({ read: { route: "openrouter", model: "a/b", think: true } }), "read")).toEqual({ on: true, words: thinkWords() });
  });

  test("fixing with a chat model: off by default, and its switch alone may be saved here", () => {
    expect(think(view({}, "chat"), "fix")).toEqual({ on: false, words: null });
    expect(think(view({ fix: { think: true } }, "chat"), "fix")?.on).toBe(true);
    expect(patchRefusal({ fix: { think: true } }, ALL)).toBeNull();
    expect(patchRefusal({ fix: { model: "a/b", think: true } }, ALL)?.message).toBe("Fixing what was heard is chosen in Settings › Speech.");
  });
});
