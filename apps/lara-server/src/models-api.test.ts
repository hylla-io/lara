import { describe, expect, test } from "bun:test";
import { applyModelsPatch, type ModelChoices } from "lara-delat";
import type { Effective, StartModels } from "./live-models.ts";
import { API_MODELS, createModelsApi, type JobView, type ModelsView, modelsView, patchRefusal, type Reach } from "./models-api.ts";
import type { ModelsStore } from "./models-store.ts";

const START: StartModels = {
  read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: [], providers: ["wafer", "sail-research", "together"] },
  tutor: { route: "claude-code", model: "opus", providers: [] },
  meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["google-vertex", "google-ai-studio"] },
};
const ALL: Reach = { openrouter: true, openai: false, claudeCode: true };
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

  test("every job is listed, in order; the voice is chosen elsewhere, and listening and fixing are not in use yet", () => {
    expect(view.jobs.map((j) => j.job)).toEqual(["read", "tutor", "explainer", "meaning", "listen", "fix", "voice"]);
    expect(view.jobs.filter((j) => !j.editable).map((j) => j.job)).toEqual(["listen", "fix", "voice"]);
    // Nothing takes speech yet: no choice is offered that would change nothing, and the line says so.
    expect(job(view, "listen").sends).toStartWith("Not in use yet");
    expect(job(view, "fix").sends).toStartWith("Not in use yet");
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

  test("search by meaning goes to Google, and a change is used from the next start", () => {
    expect(job(view, "meaning")).toMatchObject({ applies: "next-start", providers: ["google-vertex", "google-ai-studio"], allowedProviders: ["google-vertex", "google-ai-studio"] });
    expect(job(view, "meaning").sends).toContain("go to Google, through OpenRouter");
  });

  test("listening and fixing show the catalog's prices with the day they were checked", () => {
    const l = job(view, "listen");
    expect(l).toMatchObject({ model: "apple-dictation", name: "Apple dictation", price: { kind: "free" } });
    expect(l.routes[0]!.options.map((o) => [o.model, o.price.words, o.price.checked])).toEqual([
      ["apple-dictation", "Free", undefined],
      ["whisper-large-v3@openrouter", "$0.00045 a minute", "2026-12-20"],
      ["parakeet@openrouter", "$0.001 a minute", "2026-12-20"],
      ["gpt-transcribe@openai", "$0.0045 a minute", "2026-12-20"],
    ]);
    expect(job(view, "fix").routes[0]!.options.map((o) => o.price.words)).toEqual(["Free", "Free", "On your Claude subscription"]);
  });

  test("the voice's price is lara-rost's, marked unverified", () => {
    expect(job(view, "voice").price).toEqual({ kind: "list", words: "$4 per million characters", checked: "2026-12-18", unverified: true });
  });
});

describe("a change is checked strictly", () => {
  test.each([
    [{ read: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } }, "provider-not-allowed", "Model calls go only to wafer, sail-research and together. deepinfra is not allowed."],
    [{ meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["together"] } }, "provider-not-allowed", "Search by meaning goes only to google-vertex and google-ai-studio. together is not allowed."],
    [{ read: { route: "openai" } }, "bad-request", "Reading your handwriting cannot use OpenAI."],
    [{ meaning: { route: "openai", model: "text-embedding-3-small" } }, "bad-request", "OpenAI has no key on this Mac, so it cannot be chosen."],
    [{ read: { route: "claude-code", model: "gpt-5" } }, "bad-request", "Through Claude Code, reading your handwriting uses sonnet, opus, haiku."],
    [{ tutor: { route: "claude-code", model: "haiku" } }, "bad-request", "Through Claude Code, the tutor and the agent on the page uses opus."],
    [{ read: { route: "openrouter", model: "no-slash" } }, "bad-request", "A model id is like qwen/qwen3.8-27b."],
    [{ read: { model: "vendor/x" } }, "bad-request", "Name the route with the model."],
    [{ read: { route: "openrouter" } }, "bad-request", "Name the model with the route."],
    [{ read: { route: "claude-code", model: "haiku", providers: ["wafer"] } }, "bad-request", "A provider order goes only with OpenRouter."],
    [{ read: { route: "openrouter", model: "a/b", providers: [] } }, "bad-request", "Keep at least one provider in the order."],
    [{ listen: { model: "custom" } }, "bad-request", "Listening is one of: apple-dictation, whisper-large-v3@openrouter, parakeet@openrouter, gpt-transcribe@openai."],
    [{ fix: { model: "chat" } }, "bad-request", "Fixing what was heard is one of: none, keywords, harness."],
    [{ explainer: { route: "same-as-tutor", model: "opus" } }, "bad-request", "The tutor's choice takes no model of its own."],
  ] as const)("%p is refused", (patch, error, message) => {
    expect(patchRefusal(patch as never, ALL)).toEqual({ error, message });
  });

  test.each([
    [{ read: { route: "openrouter", model: "vendor/x", fallbacks: ["vendor/y"], providers: ["together", "wafer"] } }],
    [{ tutor: { route: "claude-code", model: "opus" }, explainer: { route: "same-as-tutor" } }],
    [{ meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["google-ai-studio"] } }],
    [{ listen: { model: "whisper-large-v3@openrouter" }, fix: { model: "harness" } }],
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
    expect(((await (await a.get(API_MODELS))!.json()) as ModelsView).jobs.length).toBe(7);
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
