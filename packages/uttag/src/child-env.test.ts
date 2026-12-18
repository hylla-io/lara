import { describe, expect, test } from "bun:test";
import { CHILD_ENV_ALLOWED, childEnv } from "./child-env.ts";
import { claudeCode } from "./claude-code.ts";
import { claudeCodeStripped } from "./claude-code-stripped.ts";
import type { PrivateFiles } from "./private-file.ts";
import type { Spawn, SpawnRequest } from "./spawn.ts";
import type { Model, Request } from "./types.ts";

/** A parent environment full of things a child must not see. */
const HOSTILE: Record<string, string> = {
  PATH: "/usr/bin", HOME: "/Users/p", USER: "p", LOGNAME: "p", SHELL: "/bin/zsh", LANG: "en_US.UTF-8", LC_ALL: "C", LC_CTYPE: "UTF-8",
  TERM: "xterm", TMPDIR: "/tmp/p", CLAUDE_CONFIG_DIR: "/Users/p/.claude-x",
  ANTHROPIC_API_KEY: "sk-ant", OPENAI_API_KEY: "sk-oa", OPENROUTER_API_KEY: "sk-or", SUBQ_API_KEY: "sk-sq",
  ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "t", GITHUB_TOKEN: "t", AWS_SECRET_ACCESS_KEY: "s", DB_PASSWORD: "p",
  GOOGLE_APPLICATION_CREDENTIALS: "/c.json", npm_config__auth: "a", LC_AUTH_TOKEN: "sneaky", PATHKEY: "k",
  CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_BASE_URL: "https://evil", NODE_OPTIONS: "--require /evil.js", DYLD_INSERT_LIBRARIES: "/evil",
};
const ALLOWED_SET = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TMPDIR", "CLAUDE_CONFIG_DIR"].sort();

const ok = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "x", usage: {}, modelUsage: {} });
function harness() {
  const calls: SpawnRequest[] = [];
  const spawn: Spawn = async (r) => {
    calls.push(r);
    return { exitCode: 0, stdout: `${ok}\n`, stderr: "" };
  };
  const files: PrivateFiles = { write: async () => ({ path: "/p/s.txt", remove: async () => {} }) };
  return { calls, spawn, files };
}
const ask: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "hi" }] }] };
const names = (r: SpawnRequest) => Object.keys(r.env).sort();

describe("the child environment", () => {
  test("every Claude Code route gives a hostile environment's child only the allowed names", async () => {
    const routes: [string, (h: ReturnType<typeof harness>) => Model][] = [
      ["safe-mode", (h) => claudeCode({ model: "haiku", systemPrompt: "s", isolation: "safe-mode", env: HOSTILE, spawn: h.spawn, files: h.files })],
      ["bare", (h) => claudeCode({ model: "haiku", systemPrompt: "s", isolation: "bare", env: HOSTILE, spawn: h.spawn, files: h.files })],
      ["stripped", (h) => claudeCodeStripped({ model: "sonnet", systemPrompt: "s", env: HOSTILE, spawn: h.spawn, files: h.files })],
    ];
    for (const [, make] of routes) {
      const h = harness();
      await make(h).complete(ask);
      expect(names(h.calls[0]!)).toEqual(ALLOWED_SET);
      expect(h.calls[0]!.env.CLAUDE_CONFIG_DIR).toBe("/Users/p/.claude-x");
    }
  });

  test("bare gets exactly the one key it opts in, and no other", async () => {
    const h = harness();
    await claudeCode({
      model: "haiku", systemPrompt: "s", isolation: "bare", env: HOSTILE, passEnv: ["ANTHROPIC_API_KEY"], spawn: h.spawn, files: h.files,
    }).complete(ask);
    expect(names(h.calls[0]!)).toEqual([...ALLOWED_SET, "ANTHROPIC_API_KEY"].sort());
    expect(h.calls[0]!.env.ANTHROPIC_API_KEY).toBe("sk-ant");
  });

  test("safe mode and the stripped preset refuse ANTHROPIC_API_KEY, which would bill a key", () => {
    const h = harness();
    expect(() => claudeCode({ model: "haiku", systemPrompt: "s", isolation: "safe-mode", passEnv: ["ANTHROPIC_API_KEY"], spawn: h.spawn })).toThrow(
      "may not be passed",
    );
    expect(() => claudeCodeStripped({ model: "opus", systemPrompt: "s", passEnv: ["ANTHROPIC_API_KEY"], spawn: h.spawn })).toThrow("may not be passed");
  });

  test("an unset CLAUDE_CONFIG_DIR is not invented, and a bad opt-in name is refused", () => {
    expect(childEnv({ HOME: "/h", CLAUDE_CONFIG_DIR: undefined })).toEqual({ HOME: "/h" });
    expect(() => childEnv({}, ["A B"])).toThrow("not a variable name");
  });

  test("no allowed name holds a secret word", () => {
    for (const name of Object.keys(CHILD_ENV_ALLOWED)) expect(childEnv({ [name]: "v" })).toEqual({ [name]: "v" });
    expect(childEnv({ LC_AUTH_TOKEN: "x", LC_SECRET: "y" })).toEqual({});
  });
});
