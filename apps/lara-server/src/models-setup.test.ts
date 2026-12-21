import { describe, expect, test } from "bun:test";
import { startChat, startModelsOf } from "./models-setup.ts";

describe("the models the Mac starts with", () => {
  test("LARA_TUTOR and LARA_AGENT take every route Settings › Models offers", () => {
    expect(startChat("claude-code:opus", undefined)).toEqual({ route: "claude-code", model: "opus", providers: [] });
    expect(startChat("openrouter:vendor/model", "wafer,together")).toEqual({ route: "openrouter", model: "vendor/model", providers: ["wafer", "together"] });
    expect(startChat("anthropic:claude-haiku-5-5", undefined)).toEqual({ route: "anthropic", model: "claude-haiku-5-5", providers: [] });
    expect(startChat(" openai:gpt-6-luna ", undefined)).toEqual({ route: "openai", model: "gpt-6-luna", providers: [] });
  });

  test("an old Opus or Sonnet 5.5 id in LARA_TUTOR starts as its 5.6 successor", () => {
    expect(startChat("anthropic:claude-opus-5-5", undefined)).toEqual({ route: "anthropic", model: "claude-opus-5-6", providers: [] });
    expect(startChat("anthropic:claude-sonnet-5-5", undefined)).toEqual({ route: "anthropic", model: "claude-sonnet-5-6", providers: [] });
  });

  test("unset, a model straight to a company that is not listed, or anything else starts nothing", () => {
    for (const raw of [undefined, "", "  ", "anthropic:claude-unlisted", "openai:", "openrouter:vendor/model", "gpt"]) expect(startChat(raw, undefined)).toBeNull();
  });

  test("the agent starts from LARA_AGENT, with the tutor's providers when it names none", () => {
    const env: Record<string, string> = { LARA_TUTOR: "anthropic:claude-opus-5-6", LARA_AGENT: "openrouter:vendor/agent", LARA_TUTOR_PROVIDERS: "together" };
    const s = startModelsOf({}, (k) => env[k]);
    expect(s.tutor).toEqual({ route: "anthropic", model: "claude-opus-5-6", providers: [] });
    expect(s.agent).toEqual({ route: "openrouter", model: "vendor/agent", providers: ["together"] });
  });

  test("search by meaning keeps the owner's price with its model", () => {
    const s = startModelsOf({ embedSettings: { spec: { provider: "openrouter", model: "google/gemini-embedding-2" }, providers: ["google-vertex"], dimensions: 1536, maxUsdPerDay: 0.5, usdPerMillionTokens: 0.15 } }, () => undefined);
    expect(s.meaning).toEqual({ route: "openrouter", model: "google/gemini-embedding-2", providers: ["google-vertex"], usdPerMillionTokens: 0.15 });
  });
});
