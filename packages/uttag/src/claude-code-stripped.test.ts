import { describe, expect, test } from "bun:test";
import { buildArgs } from "./claude-code.ts";
import { claudeCodeStripped, LOADING_FLAGS, strippedArgFaults, strippedArgs } from "./claude-code-stripped.ts";
import type { PrivateFiles } from "./private-file.ts";
import type { Spawn, SpawnRequest } from "./spawn.ts";
import type { Request } from "./types.ts";

const result = JSON.stringify({
  type: "result", subtype: "success", is_error: false, result: "", structured_output: { ok: true },
  usage: { input_tokens: 3, output_tokens: 2 }, modelUsage: { "claude-sonnet-x": { provider: "firstParty" } },
});

function harness() {
  const calls: SpawnRequest[] = [];
  const written: { text: string; mode: number; removed: boolean }[] = [];
  const spawn: Spawn = async (r) => {
    calls.push(r);
    return { exitCode: 0, stdout: `${result}\n`, stderr: "" };
  };
  const files: PrivateFiles = {
    async write(text) {
      const f = { text, mode: 0o600, removed: false };
      written.push(f);
      return { path: "/private/p/system-prompt.txt", remove: async () => void (f.removed = true) };
    },
  };
  return { calls, written, spawn, files };
}

const ask = (json?: boolean): Request => ({
  messages: [{ role: "user", parts: [{ type: "text", text: "THE PROMPT TEXT" }] }],
  ...(json === true ? { json: { schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } } } : {}),
});

describe("claudeCodeStripped", () => {
  test("nothing else is loaded: every argument list it sends passes the stripped check", async () => {
    for (const model of ["sonnet", "opus", "haiku"] as const) {
      for (const json of [false, true]) {
        const h = harness();
        await claudeCodeStripped({ model, systemPrompt: "TEN LINES", spawn: h.spawn, files: h.files }).complete(ask(json));
        const args = h.calls[0]!.args;
        expect(strippedArgFaults(args)).toEqual([]);
        expect(args[args.indexOf("--model") + 1]).toBe(model);
        expect(args.includes("--json-schema")).toBe(json);
      }
    }
  });

  test("the prompt goes on stdin, the system prompt only into a 0600 file that is removed, never onto the command line", async () => {
    const h = harness();
    const r = await claudeCodeStripped({ model: "sonnet", systemPrompt: "TEN LINES", spawn: h.spawn, files: h.files }).complete(ask(true));
    const line = h.calls[0]!.args.join(" ");
    expect(line).not.toContain("THE PROMPT TEXT");
    expect(line).not.toContain("TEN LINES");
    expect(h.calls[0]!.stdin).toContain("THE PROMPT TEXT");
    expect(h.written).toEqual([{ text: "TEN LINES", mode: 0o600, removed: true }]);
    expect(r.json).toEqual({ ok: true });
  });

  test("the check refuses each way of loading more", () => {
    const good = strippedArgs("sonnet", ask(), "/p");
    expect(strippedArgFaults(good)).toEqual([]);
    for (const flag of LOADING_FLAGS) expect(strippedArgFaults([...good, flag, "x"]).length).toBeGreaterThan(0);
    const without = (flag: string, n = 1): string[] => {
      const i = good.indexOf(flag);
      return [...good.slice(0, i), ...good.slice(i + n)];
    };
    for (const flag of ["--safe-mode", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--print"])
      expect(strippedArgFaults(without(flag))).toEqual([`${flag} is missing`]);
    const tools = [...good];
    tools[tools.indexOf("--tools") + 1] = "default";
    expect(strippedArgFaults(tools)).toEqual(['--tools must be ""']);
    expect(strippedArgFaults([...good, "--mcp-config=x.json"]).join(";")).toContain('given with "="');
    expect(strippedArgFaults([...good, "--model", "opus"])).toEqual(["--model is given 2 times"]);
    // claudeCode's own safe mode lacks only the prompt rule; the preset adds it.
    expect(strippedArgFaults(buildArgs({ model: "sonnet", isolation: "safe-mode" }, ask(), "/p"))).toEqual(["--permission-prompts is missing"]);
  });

  test("an unknown model or an empty system prompt is refused before any call", () => {
    const h = harness();
    expect(() => claudeCodeStripped({ model: "gpt" as "sonnet", systemPrompt: "x", spawn: h.spawn })).toThrow("must be one of sonnet, opus, haiku");
    expect(() => claudeCodeStripped({ model: "opus", systemPrompt: "  ", spawn: h.spawn })).toThrow("give a system prompt");
    expect(h.calls).toHaveLength(0);
  });
});
