import { describe, expect, test } from "bun:test";
import { fakeModel, isModelError } from "uttag";
import { effectiveModels, liveModel, liveReader, type StartModels, startTutor, tutorVars } from "./live-models.ts";
import type { Reader } from "./reader.ts";

const START: StartModels = {
  read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: ["vendor/b"], providers: ["wafer", "together"] },
  tutor: { route: "claude-code", model: "opus", providers: [] },
  meaning: { route: "openrouter", model: "google/gemini-embedding-2", providers: ["google-vertex"] },
};

describe("the choice used now", () => {
  test("with nothing saved, every job is as the Mac was started", () => {
    expect(effectiveModels(START, {})).toEqual({
      read: { ...START.read, think: false },
      tutor: START.tutor,
      explainer: "same-as-tutor",
      meaning: START.meaning,
      listen: "apple-dictation",
      fix: "none",
      agent: "same-as-tutor",
      fixThink: false,
    });
  });

  test("the agent on the page: the tutor's choice, else LARA_AGENT's, else its own saved choice", () => {
    expect(effectiveModels(START, {}).agent).toBe("same-as-tutor");
    const lara = { route: "openrouter" as const, model: "vendor/agent", providers: ["wafer"] };
    expect(effectiveModels({ ...START, agent: lara }, {}).agent).toEqual(lara);
    expect(effectiveModels({ ...START, agent: lara }, { agent: { route: "same-as-tutor" } }).agent).toBe("same-as-tutor");
    expect(effectiveModels(START, { agent: { route: "claude-code" } }).agent).toEqual({ route: "claude-code", model: "opus", providers: [] });
    expect(effectiveModels(START, { agent: { route: "openrouter", model: "vendor/mine", providers: ["together"] } }).agent).toEqual({ route: "openrouter", model: "vendor/mine", providers: ["together"] });
  });

  test("a saved part wins over the start; the parts not saved stay as started", () => {
    const e = effectiveModels(START, { read: { route: "openrouter", model: "vendor/other" } });
    expect(e.read).toEqual({ route: "openrouter", model: "vendor/other", fallbacks: ["vendor/b"], providers: ["wafer", "together"], think: false });
  });

  test("moving reading to Claude Code takes haiku and drops OpenRouter's parts", () => {
    expect(effectiveModels(START, { read: { route: "claude-code" } }).read).toEqual({ route: "claude-code", model: "haiku", fallbacks: [], providers: [], think: false });
  });

  test("the tutor through OpenRouter, and explainers with their own model", () => {
    const e = effectiveModels(START, { tutor: { route: "openrouter", model: "vendor/t", providers: ["together"] }, explainer: { route: "claude-code" } });
    expect(e.tutor).toEqual({ route: "openrouter", model: "vendor/t", providers: ["together"] });
    expect(e.explainer).toEqual({ route: "claude-code", model: "opus", providers: [] });
    expect(tutorVars(e.tutor!)).toEqual({ LARA_TUTOR: "openrouter:vendor/t", LARA_TUTOR_PROVIDERS: "together" });
    expect(tutorVars({ route: "claude-code", model: "opus", providers: [] })).toEqual({ LARA_TUTOR: "claude-code:opus", LARA_TUTOR_PROVIDERS: "" });
  });

  test("a tutor that was off at the start is on once a choice names one", () => {
    const off = { ...START, tutor: null };
    expect(effectiveModels(off, {}).tutor).toBeNull();
    expect(effectiveModels(off, { tutor: { route: "claude-code" } }).tutor).toEqual({ route: "claude-code", model: "opus", providers: [] });
  });

  test("LARA_TUTOR as lara-larare reads it", () => {
    expect(startTutor({ kind: "openrouter", model: "m/x", providers: ["wafer"] })).toEqual({ route: "openrouter", model: "m/x", providers: ["wafer"] });
    expect(startTutor({ error: "no" })).toBeNull();
    expect(startTutor(null)).toBeNull();
  });
});

describe("live models", () => {
  test("a live reader shows the current reader's parts at each read", () => {
    const off: Reader = { ready: false, kind: "openrouter", why: "no key" };
    const on: Reader = { ready: true, kind: "openrouter", model: fakeModel([{ text: "x" }]), modelName: "m/1", providers: ["wafer"] };
    const live = liveReader(off);
    const r = live.reader;
    expect(r.ready).toBe(false);
    expect(r.ready ? "" : r.why).toBe("no key");
    live.set(on);
    expect(r.ready && r.modelName).toBe("m/1");
    expect(r.ready && r.providers).toEqual(["wafer"]);
  });

  test("a live model sends to the current one, and refuses before sending when there is none", async () => {
    const a = fakeModel([{ text: "from a" }]);
    const live = liveModel(a);
    const hi = { messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] }] };
    expect((await live.model.complete(hi)).text).toBe("from a");
    live.set(fakeModel([{ text: "from b" }]));
    expect((await live.model.complete(hi)).text).toBe("from b");
    live.set(null);
    expect(isModelError(await live.model.complete(hi).catch((e: unknown) => e), "unsupported")).toBe(true);
  });
});
