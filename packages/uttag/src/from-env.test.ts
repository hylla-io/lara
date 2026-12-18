import { describe, expect, test } from "bun:test";
import { isModelError } from "./errors.ts";
import { fromEnv } from "./from-env.ts";
import { printedForms } from "./printed.test-support.ts";
import type { Request } from "./types.ts";

function fakeFetch() {
  const seen: { url: string; auth: string; model: unknown }[] = [];
  const impl = async (input: unknown, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    seen.push({ url: String(input), auth: headers.authorization ?? "", model: (JSON.parse(String(init?.body)) as { model: unknown }).model });
    const body = { model: "served", choices: [{ message: { role: "assistant", content: "ok" } }], usage: {} };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { seen, fetch: impl as unknown as typeof fetch };
}

const hello: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] };

describe("fromEnv", () => {
  test("reports the key variables it found by name only, and builds only those models", () => {
    const cases: { env: Record<string, string | undefined>; found: string[] }[] = [
      { env: {}, found: [] },
      { env: { OPENAI_API_KEY: "sk-a", OTHER: "x" }, found: ["OPENAI_API_KEY"] },
      { env: { OPENROUTER_API_KEY: "or-b", ANTHROPIC_API_KEY: "an-c" }, found: ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY"] },
      { env: { OPENAI_API_KEY: "  ", ANTHROPIC_API_KEY: undefined }, found: [] },
    ];
    for (const c of cases) {
      const made = fromEnv({ env: c.env });
      expect<string[]>([...made.found]).toEqual(c.found);
      expect(made.openRouter !== undefined).toBe(c.found.includes("OPENROUTER_API_KEY"));
      expect(made.openAi !== undefined).toBe(c.found.includes("OPENAI_API_KEY"));
      expect(made.anthropic !== undefined).toBe(c.found.includes("ANTHROPIC_API_KEY"));
      for (const value of Object.values(c.env)) {
        if (value !== undefined && value.trim() !== "") expect(JSON.stringify(made)).not.toContain(value);
      }
    }
  });

  test("each model goes to its endpoint with the caller's model name and its own key", async () => {
    const f = fakeFetch();
    const env = { OPENROUTER_API_KEY: "or-1", OPENAI_API_KEY: "sk-2", ANTHROPIC_API_KEY: "an-3" };
    const made = fromEnv({ env, fetch: f.fetch });
    await made.openRouter?.("vendor/a").complete(hello);
    await made.openAi?.("gpt-b").complete(hello);
    await made.anthropic?.("claude-c").complete(hello);
    expect(f.seen).toEqual([
      { url: "https://openrouter.ai/api/v1/chat/completions", auth: "Bearer or-1", model: "vendor/a" },
      { url: "https://api.openai.com/v1/chat/completions", auth: "Bearer sk-2", model: "gpt-b" },
      { url: "https://api.anthropic.com/v1/chat/completions", auth: "Bearer an-3", model: "claude-c" },
    ]);
    expect(made.openAi?.("gpt-b").id).toBe("gpt-b");
  });

  test("a model name is required", () => {
    expect(() => fromEnv({ env: { OPENAI_API_KEY: "k" } }).openAi?.(" ")).toThrow("a model name is required");
  });

  test("the key is read at each call; a key removed later is a typed error that names only the variable", async () => {
    const f = fakeFetch();
    const env: Record<string, string | undefined> = { OPENAI_API_KEY: "sk-first" };
    const model = fromEnv({ env, fetch: f.fetch }).openAi?.("m");
    env.OPENAI_API_KEY = "sk-second";
    await model?.complete(hello);
    expect(f.seen[0]?.auth).toBe("Bearer sk-second");
    delete env.OPENAI_API_KEY;
    const error = await model?.complete(hello).catch((e: unknown) => e);
    expect(isModelError(error, "unreachable")).toBe(true);
    expect((error as Error).message).toBe("OPENAI_API_KEY is no longer set");
    for (const form of printedForms(error)) expect(form).not.toContain("sk-");
  });
});
