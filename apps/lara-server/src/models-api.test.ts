import { describe, expect, test } from "bun:test";
import { applyModelsPatch, type ModelChoices, OWNER_SPEECH_DEFAULT } from "lara-delat";
import { readSettings } from "tal";
import type { Effective, StartModels } from "./live-models.ts";
import { API_MODELS, createModelsApi, type JobView, type ModelsView, modelsView, patchRefusal, type Reach } from "./models-api.ts";
import type { ModelsStore } from "./models-store.ts";

const START: StartModels = {
  read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: [], providers: ["wafer", "sail-research", "together"] },
  tutor: { route: "claude-code", model: "opus", providers: [] },
  meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["google-vertex", "google-ai-studio"] },
};
const ALL: Reach = { openrouter: true, openai: false, claudeCode: true };
const { fixerModel: _chatOnly, ...ownerBase } = OWNER_SPEECH_DEFAULT;
const apple = readSettings({ ...ownerBase, listener: "apple-dictation", fixer: "harness" });
if (!apple.ok) throw new Error("the test's speech settings do not read");
const SPEECH_APPLE = apple.settings;
const job = (v: ModelsView, j: string): JobView => v.jobs.find((x) => x.job === j)!;

function memoryStore(): ModelsStore & { saved: ModelChoices } {
  const s = {
    saved: {} as ModelChoices,
    async get() {
      return s.saved;
    },
    async patch(p: Parameters<ModelsStore["patch"]>[0]) {
      s.saved = applyModelsPatch(s.saved, p);
      return s.saved;
    },
  };
  return s;
}

describe("the models view", () => {
  const view = modelsView({ start: START, saved: {}, reach: ALL, spend: { read: { today: { usd: 0.0002, calls: 1, unknownCalls: 0, subscriptionCalls: 0 }, month: { usd: 0.01, calls: 9, unknownCalls: 0, subscriptionCalls: 0 } } }, voice: "openrouter:hexgrad/kokoro-82m:af_heart" });

  test("every job is listed, in order; the voice is chosen elsewhere, listening and fixing in Speech", () => {
    expect(view.jobs.map((j) => j.job)).toEqual(["read", "tutor", "explainer", "agent", "meaning", "listen", "fix", "voice"]);
    expect(view.jobs.filter((j) => !j.editable).map((j) => j.job)).toEqual(["listen", "fix", "voice"]);
    // One setting, one editor: listening and fixing link to Settings › Speech.
    expect(view.jobs.filter((j) => j.changeIn === "speech").map((j) => j.job)).toEqual(["listen", "fix"]);
  });

  test("the agent on the page: the tutor's choice by default, or its own; its spend is its own ledger's", () => {
    expect(job(view, "agent")).toMatchObject({ title: "The agent on the page", route: "same-as-tutor", where: "The tutor's choice", model: "opus", editable: true, applies: "now" });
    expect(job(view, "agent").sends).toBe("With the tutor's model: a short description of the page (no picture), its recent changes and your words go to Anthropic, through Claude Code on your Mac.");
    expect(job(view, "agent").routes.map((r) => r.route)).toEqual(["same-as-tutor", "openrouter", "claude-code"]);
    const own = modelsView({ start: START, saved: { agent: { route: "openrouter", model: "vendor/agent", providers: ["together"] } }, reach: ALL, spend: { agent: { today: { usd: 0.01, calls: 2, unknownCalls: 0, subscriptionCalls: 0 }, month: { usd: 0.02, calls: 3, unknownCalls: 0, subscriptionCalls: 0 } } }, voice: null, tutorLive: false });
    expect(job(own, "agent")).toMatchObject({ route: "openrouter", model: "vendor/agent", providers: ["together"], saved: true, applies: "now" });
    expect(job(own, "agent").sends).toBe("A short description of the page (no picture), its recent changes and your words go to Together, through OpenRouter.");
    expect(job(own, "agent").spend?.today.usd).toBe(0.01);
  });

  test("reading: where, the model, its price not known, the order of the allowed providers and one plain line of what is sent", () => {
    const r = job(view, "read");
    expect(r).toMatchObject({ route: "openrouter", where: "On your Mac, through OpenRouter", model: "qwen/qwen3.8-27b", price: { kind: "unknown", words: "Price not known" } });
    expect(r.providers).toEqual(["wafer", "sail-research", "together"]);
    expect(r.allowedProviders).toEqual(["wafer", "sail-research", "together"]);
    expect(r.sends).toBe("Your writing goes as a picture to Wafer, Sail Research or Together, through OpenRouter.");
    expect(r.spend?.today.usd).toBe(0.0002);
    expect(r.routes.map((x) => x.route)).toEqual(["openrouter", "claude-code"]);
    expect(r.routes[1]!.options.map((o) => [o.model, o.price.words])).toEqual([["sonnet", "On your Claude subscription"], ["opus", "On your Claude subscription"], ["haiku", "On your Claude subscription"]]);
  });

  test("a route the Mac cannot reach is not offered", () => {
    const v = modelsView({ start: START, saved: {}, reach: { openrouter: false, openai: false, claudeCode: true }, spend: {}, voice: null });
    expect(job(v, "read").routes.map((x) => x.route)).toEqual(["claude-code"]);
  });

  test("the tutor on Claude Code is on the subscription; explainers use the tutor's choice", () => {
    expect(job(view, "tutor")).toMatchObject({ route: "claude-code", model: "opus", price: { kind: "subscription" }, spendKind: "list-price-subscription" });
    expect(job(view, "tutor").sends).toBe("Your question and the text you ask about go to Anthropic, through Claude Code on your Mac.");
    expect(job(view, "explainer")).toMatchObject({ route: "same-as-tutor", where: "The tutor's choice", model: "opus" });
    // Moving to OpenRouter needs the allowed list even while the job runs elsewhere.
    expect([job(view, "tutor").allowedProviders, job(view, "tutor").providers]).toEqual([["wafer", "sail-research", "together"], undefined]);
  });

  test("search by meaning's price: the Mac's own figure for its started model, else where the price is listed", () => {
    // No price is given at the start here: the line says where to see one, never a figure made up.
    expect(job(view, "meaning").price).toEqual({ kind: "unknown", words: "Price not known here: OpenRouter's page for the model lists it" });
    const given = modelsView({ start: { ...START, meaning: { ...START.meaning!, usdPerMillionTokens: 0.15 } }, saved: {}, reach: { ...ALL, openai: true }, spend: {}, voice: null });
    expect(job(given, "meaning").price).toEqual({ kind: "list", words: "$0.15 per million tokens, as set on your Mac" });
    // The figure is the started model's only: another model, or the same id on another route, is not given it.
    const offered = job(given, "meaning").routes.flatMap((r) => r.options.map((o) => r.route + " " + o.model + ": " + o.price.words));
    expect(offered).toContain("openrouter google/gemini-embedding-2: $0.15 per million tokens, as set on your Mac");
    const other = modelsView({ start: { ...START, meaning: { ...START.meaning!, usdPerMillionTokens: 0.15 } }, saved: { meaning: { route: "openai", model: "text-embedding-3-small" } }, reach: { ...ALL, openai: true }, spend: {}, voice: null });
    expect(job(other, "meaning").price).toEqual({ kind: "unknown", words: "Price not known here: OpenAI's page for the model lists it" });
  });

  test("search by meaning goes to Google, and a change is used from the next start", () => {
    expect(job(view, "meaning")).toMatchObject({ applies: "next-start", providers: ["google-vertex", "google-ai-studio"], allowedProviders: ["google-vertex", "google-ai-studio"] });
    expect(job(view, "meaning").sends).toContain("go to Google, through OpenRouter");
  });

  test("listening and fixing show Settings › Speech's real choice, with its price", () => {
    // Nothing kept: the owner's default, Whisper large v3 on Together, fixed by DeepSeek V4.1 Flash.
    const l = job(view, "listen");
    expect(l).toMatchObject({ model: "whisper-large-v3@openrouter", where: "On your Mac, through OpenRouter", price: { words: "$0.00045 a minute", checked: "2026-12-20" }, changeIn: "speech", editable: false });
    expect(l.routes).toEqual([]);
    const f = job(view, "fix");
    expect(f).toMatchObject({ model: "deepseek/deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", where: "On your Mac, through OpenRouter", changeIn: "speech" });
    expect(f.sends).toBe("What was heard goes to Wafer, Sail Research or Together, through OpenRouter, to be fixed.");
    const kept = modelsView({ start: START, saved: {}, reach: ALL, spend: {}, voice: null, speech: SPEECH_APPLE });
    expect(job(kept, "listen")).toMatchObject({ model: "apple-dictation", name: "Apple dictation", price: { kind: "free" }, where: "On this device" });
    expect(job(kept, "fix")).toMatchObject({ model: "harness", where: "On your Mac, through Claude Code", price: { words: "On your Claude subscription" }, spendKind: "list-price-subscription" });
  });

  test("the voice's price is lara-rost's, marked unverified", () => {
    expect(job(view, "voice").price).toEqual({ kind: "list", words: "$4 per million characters", checked: "2026-12-18", unverified: true });
  });

  test("the voice is shown by its name; its id stays the row's model", () => {
    expect(job(view, "voice")).toMatchObject({ model: "openrouter:hexgrad/kokoro-82m:af_heart", name: "Heart" });
  });
});

describe("a change is checked strictly", () => {
  test.each([
    [{ read: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } }, "provider-not-allowed", "Model calls go only to wafer, sail-research and together. deepinfra is not allowed."],
    [{ meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["together"] } }, "provider-not-allowed", "Search by meaning goes only to google-vertex and google-ai-studio. together is not allowed."],
    [{ read: { route: "openai" } }, "bad-request", "OpenAI has no key on this Mac, so it cannot be chosen."],
    [{ meaning: { route: "anthropic", model: "claude-haiku-5-5" } }, "bad-request", "Search by meaning cannot use Anthropic."],
    [{ meaning: { route: "openai", model: "text-embedding-3-small" } }, "bad-request", "OpenAI has no key on this Mac, so it cannot be chosen."],
    [{ read: { route: "claude-code", model: "gpt-5" } }, "bad-request", "Through Claude Code, reading your handwriting uses sonnet, opus, haiku."],
    [{ tutor: { route: "claude-code", model: "haiku" } }, "bad-request", "Through Claude Code, the tutor uses opus."],
    [{ agent: { route: "claude-code", model: "haiku" } }, "bad-request", "Through Claude Code, the agent on the page uses opus."],
    [{ agent: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } }, "provider-not-allowed", "Model calls go only to wafer, sail-research and together. deepinfra is not allowed."],
    [{ read: { route: "openrouter", model: "no-slash" } }, "bad-request", "A model id is like qwen/qwen3.8-27b."],
    [{ read: { model: "vendor/x" } }, "bad-request", "Name the route with the model."],
    [{ read: { route: "openrouter" } }, "bad-request", "Name the model with the route."],
    [{ read: { route: "claude-code", model: "haiku", providers: ["wafer"] } }, "bad-request", "A provider order goes only with OpenRouter."],
    [{ read: { route: "openrouter", model: "a/b", providers: [] } }, "bad-request", "Keep at least one provider in the order."],
    [{ listen: { model: "whisper-large-v3@openrouter" } }, "bad-request", "Listening is chosen in Settings › Speech."],
    [{ fix: { model: "harness" } }, "bad-request", "Fixing what was heard is chosen in Settings › Speech."],
    [{ explainer: { route: "same-as-tutor", model: "opus" } }, "bad-request", "The tutor's choice takes no model of its own."],
  ] as const)("%p is refused", (patch, error, message) => {
    expect(patchRefusal(patch as never, ALL)).toEqual({ error, message });
  });

  test.each([
    [{ read: { route: "openrouter", model: "vendor/x", fallbacks: ["vendor/y"], providers: ["together", "wafer"] } }],
    [{ tutor: { route: "claude-code", model: "opus" }, explainer: { route: "same-as-tutor" } }],
    [{ meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["google-ai-studio"] } }],
    [{ agent: { route: "same-as-tutor" } }],
    [{ read: null }],
  ] as const)("%p is allowed", (patch) => expect(patchRefusal(patch as never, ALL)).toBeNull());
});

describe("GET and PUT /api/models", () => {
  function api() {
    const store = memoryStore();
    const applied: Effective[] = [];
    const a = createModelsApi({ store, start: START, reach: () => ALL, spend: async () => null, voice: async () => null, applied: (e) => void applied.push(e), log: () => undefined });
    return { a, store, applied };
  }

  test("a saved change is answered with the new view and used at once", async () => {
    const { a, store, applied } = api();
    const res = (await a.put(API_MODELS, JSON.stringify({ patch: { read: { route: "openrouter", model: "vendor/new", providers: ["together"] } } })))!;
    expect(res.status).toBe(200);
    const v = (await res.json()) as ModelsView;
    expect(job(v, "read")).toMatchObject({ model: "vendor/new", providers: ["together"], saved: true });
    expect(store.saved).toEqual({ read: { route: "openrouter", model: "vendor/new", providers: ["together"] } });
    expect(applied[0]?.read.model).toBe("vendor/new");
    expect(((await (await a.get(API_MODELS))!.json()) as ModelsView).jobs.length).toBe(8);
  });

  test("a provider outside the list is refused with its plain reason and nothing is saved", async () => {
    const { a, store, applied } = api();
    const res = (await a.put(API_MODELS, JSON.stringify({ patch: { tutor: { route: "openrouter", model: "vendor/t", providers: ["novita"] } } })))!;
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "provider-not-allowed", message: "Model calls go only to wafer, sail-research and together. novita is not allowed." });
    expect(store.saved).toEqual({});
    expect(applied).toHaveLength(0);
  });

  test.each([
    ["not json", "the body is not JSON"],
    [JSON.stringify({}), "send { patch }"],
    [JSON.stringify({ patch: {}, extra: 1 }), "send { patch }"],
    [JSON.stringify({ patch: { read: { apiKey: "x" } } }), "patch.read has an unknown key apiKey"],
  ])("%p is a bad request", async (raw, message) => {
    const res = (await api().a.put(API_MODELS, raw))!;
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(message);
  });

  test("other paths are not this route's", async () => {
    expect(await api().a.get("/api/model")).toBeNull();
    expect(await api().a.put("/api/settings", "{}")).toBeNull();
  });
});
