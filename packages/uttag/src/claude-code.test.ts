import { describe, expect, test } from "bun:test";
import { buildArgs, claudeCode } from "./claude-code.ts";
import { isModelError } from "./errors.ts";
import { printedForms } from "./printed.test-support.ts";
import type { PrivateFiles } from "./private-file.ts";
import type { Spawn, SpawnRequest, SpawnResult } from "./spawn.ts";
import type { Request } from "./types.ts";

function fakeSpawn(result: SpawnResult | Error) {
  const calls: SpawnRequest[] = [];
  const spawn: Spawn = async (request) => {
    calls.push(request);
    if (result instanceof Error) throw result;
    return result;
  };
  return { calls, spawn };
}

const resultLine = (fields: Record<string, unknown>) =>
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "an answer",
    total_cost_usd: 0.002,
    usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 4 },
    modelUsage: { "claude-haiku-x": { provider: "firstParty" } },
    ...fields,
  });

/** An assistant line as the CLI writes it: the model that wrote the message is on message.model. */
const assistantLine = (model: string) =>
  JSON.stringify({ type: "assistant", message: { model, role: "assistant", content: [{ type: "text", text: "x" }] } });

const stdout = (fields: Record<string, unknown> = {}, assistantModels: string[] = ["claude-haiku-x"]) =>
  [JSON.stringify({ type: "system", subtype: "init" }), ...assistantModels.map(assistantLine), resultLine(fields), ""].join("\n");

/** A fake file store: keeps each written file, its mode and whether it was removed. */
function fakeFiles() {
  const written: { path: string; text: string; mode: number; removed: boolean }[] = [];
  const files: PrivateFiles = {
    async write(text) {
      const f = { path: `/private/dir-${written.length}/system-prompt.txt`, text, mode: 0o600, removed: false };
      written.push(f);
      return { path: f.path, remove: async () => void (f.removed = true) };
    },
  };
  return { written, files };
}

const base = () => ({ isolation: "safe-mode" as const, files: fakeFiles().files });

const prompt: Request = { messages: [{ role: "user", parts: [{ type: "text", text: "SECRET PROMPT" }] }] };

describe("claudeCode", () => {
  test("runs the CLI as a tool-less model with the prompt on stdin only", async () => {
    const f = fakeSpawn({ exitCode: 0, stdout: stdout(), stderr: "" });
    const store = fakeFiles();
    const model = claudeCode({
      model: "haiku",
      systemPrompt: "you sort",
      isolation: "safe-mode",
      files: store.files,
      spawn: f.spawn,
      bin: "/x/claude",
    });
    const res = await model.complete({ ...prompt, system: "SECRET SYSTEM" });
    const call = f.calls[0];
    expect(call?.cmd).toBe("/x/claude");
    expect(call?.args).toEqual([
      "--print",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--model",
      "haiku",
      "--system-prompt-file",
      "/private/dir-0/system-prompt.txt",
      "--tools",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--system-prompt-snapshot",
      "off",
      "--permission-mode",
      "dontAsk",
      "--safe-mode",
    ]);
    expect(call?.args.join(" ")).not.toContain("SECRET PROMPT");
    expect(call?.args.join(" ")).not.toContain("you sort");
    expect(call?.args.join(" ")).not.toContain("SECRET SYSTEM");
    expect(store.written).toEqual([
      { path: "/private/dir-0/system-prompt.txt", text: "you sort\n\nSECRET SYSTEM", mode: 0o600, removed: true },
    ]);
    expect(JSON.parse(call?.stdin ?? "")).toEqual({
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "SECRET PROMPT" }] },
      parent_tool_use_id: null,
    });
    expect(res).toMatchObject({
      text: "an answer",
      usage: { inputTokens: 15, outputTokens: 4, costUsd: 0.002 },
      model: "claude-haiku-x",
      models: ["claude-haiku-x"],
      provider: "firstParty",
      providers: ["firstParty"],
    });
  });

  test("the model is the one that wrote the final message, and every model in usage is listed", async () => {
    const out = stdout(
      { modelUsage: { "claude-haiku-x": { provider: "firstParty" }, "claude-opus-y": { provider: "bedrock" } } },
      ["claude-haiku-x", "claude-opus-y"],
    );
    const res = await claudeCode({ ...base(), model: "opus", systemPrompt: "s", spawn: fakeSpawn({ exitCode: 0, stdout: out, stderr: "" }).spawn })
      .complete(prompt);
    expect([res.model, res.models, res.provider, res.providers]).toEqual([
      "claude-opus-y",
      ["claude-haiku-x", "claude-opus-y"],
      "bedrock",
      ["bedrock", "firstParty"],
    ]);
  });

  test("with no assistant line the configured model stands, and an unknown provider is left out", async () => {
    const out = stdout({ modelUsage: { "claude-haiku-x": {} } }, []);
    const res = await claudeCode({ ...base(), model: "haiku", systemPrompt: "s", spawn: fakeSpawn({ exitCode: 0, stdout: out, stderr: "" }).spawn })
      .complete(prompt);
    expect(res.model).toBe("haiku");
    expect(res.models).toEqual(["claude-haiku-x"]);
    expect(res.provider).toBeUndefined();
  });

  test("both isolation modes turn the system prompt snapshot and the saved session off", () => {
    for (const isolation of ["bare", "safe-mode"] as const) {
      const args = buildArgs({ model: "m", isolation }, prompt, "/p");
      expect(args[args.indexOf("--system-prompt-snapshot") + 1]).toBe("off");
      expect(args).toContain("--no-session-persistence");
    }
  });

  test("a spawn failure that quotes the prompt keeps it only on detail, with no cause", async () => {
    const failing = fakeSpawn(new Error("spawn failed near SECRET PROMPT"));
    const error = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: failing.spawn })
      .complete(prompt)
      .catch((e: unknown) => e);
    expect(isModelError(error, "unreachable")).toBe(true);
    for (const form of printedForms(error)) expect(form).not.toContain("SECRET PROMPT");
    expect((error as Error).cause).toBeUndefined();
    expect(isModelError(error) ? error.detail : "").toContain("SECRET PROMPT");
  });

  test("images go as base64 blocks; unsupported types are a typed error", async () => {
    const f = fakeSpawn({ exitCode: 0, stdout: stdout(), stderr: "" });
    const model = claudeCode({ ...base(), model: "haiku", systemPrompt: "s", spawn: f.spawn });
    await model.complete({
      messages: [{ role: "user", parts: [{ type: "image", mediaType: "image/png", data: "AQID" }] }],
    });
    const sent = JSON.parse(f.calls[0]?.stdin ?? "") as { message: { content: unknown[] } };
    expect(sent.message.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } },
    ]);
    const error = await model
      .complete({ messages: [{ role: "user", parts: [{ type: "image", mediaType: "image/tiff", data: "AQID" }] }] })
      .catch((e: unknown) => e);
    expect(isModelError(error, "unsupported")).toBe(true);
    expect(f.calls).toHaveLength(1);
  });

  test("a conversation is written as labelled turns in one user message", async () => {
    const f = fakeSpawn({ exitCode: 0, stdout: stdout(), stderr: "" });
    const model = claudeCode({ ...base(), model: "haiku", systemPrompt: "s", spawn: f.spawn });
    await model.complete({
      messages: [
        { role: "user", parts: [{ type: "text", text: "a" }] },
        { role: "assistant", parts: [{ type: "text", text: "b" }] },
        { role: "user", parts: [{ type: "text", text: "c" }] },
      ],
    });
    const sent = JSON.parse(f.calls[0]?.stdin ?? "") as { message: { content: { text: string }[] } };
    expect(sent.message.content.map((c) => c.text)).toEqual(["[user]", "a", "[assistant]", "b", "[user]", "c"]);
  });

  test("structured output passes the schema and checks structured_output", async () => {
    const schema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] } as const;
    expect(buildArgs({ model: "m", isolation: "bare" }, { ...prompt, json: { schema } }, "/p").slice(-2)).toEqual([
      "--json-schema",
      JSON.stringify(schema),
    ]);
    const good = fakeSpawn({ exitCode: 0, stdout: stdout({ structured_output: { ok: true } }), stderr: "" });
    const res = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: good.spawn }).complete({ ...prompt, json: { schema } });
    expect(res.json).toEqual({ ok: true });
    for (const out of [stdout(), stdout({ structured_output: { ok: "yes" } })]) {
      const bad = fakeSpawn({ exitCode: 0, stdout: out, stderr: "" });
      const error = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: bad.spawn })
        .complete({ ...prompt, json: { schema } })
        .catch((e: unknown) => e);
      expect(isModelError(error, "bad-response")).toBe(true);
    }
  });

  test("failures are typed", async () => {
    const cases: { name: string; result: SpawnResult | Error; kind: string }[] = [
      { name: "cannot start", result: new Error("ENOENT"), kind: "unreachable" },
      { name: "is_error", result: { exitCode: 1, stdout: stdout({ is_error: true }), stderr: "" }, kind: "provider-error" },
      { name: "no result", result: { exitCode: 2, stdout: "", stderr: "bad flag" }, kind: "provider-error" },
      { name: "exit 0 without result", result: { exitCode: 0, stdout: "noise", stderr: "" }, kind: "bad-response" },
    ];
    for (const c of cases) {
      const model = claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: fakeSpawn(c.result).spawn });
      const error = await model.complete(prompt).catch((e: unknown) => e);
      expect(isModelError(error) ? error.kind : "not typed", c.name).toBe(c.kind);
    }
  });

  test("an abort during the run is reported as aborted", async () => {
    const controller = new AbortController();
    const spawn: Spawn = async () => {
      controller.abort();
      return { exitCode: null, stdout: "", stderr: "" };
    };
    const error = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn })
      .complete({ ...prompt, signal: controller.signal })
      .catch((e: unknown) => e);
    expect(isModelError(error, "aborted")).toBe(true);
  });

  test("isolation picks --bare or --safe-mode, and nothing else turns them off", () => {
    expect(buildArgs({ model: "m", isolation: "bare" }, prompt, "/p")).toContain("--bare");
    expect(buildArgs({ model: "m", isolation: "bare" }, prompt, "/p")).not.toContain("--safe-mode");
    expect(buildArgs({ model: "m", isolation: "safe-mode" }, prompt, "/p")).toContain("--safe-mode");
    expect(buildArgs({ model: "m", isolation: "safe-mode" }, prompt, "/p")).not.toContain("--bare");
  });

  test("the prompt file is removed when the run fails, and no run happens if it cannot be written", async () => {
    const store = fakeFiles();
    const failing = fakeSpawn(new Error("ENOENT"));
    await claudeCode({ model: "m", systemPrompt: "s", isolation: "bare", files: store.files, spawn: failing.spawn })
      .complete(prompt)
      .catch(() => undefined);
    expect(store.written.map((w) => w.removed)).toEqual([true]);
    const f = fakeSpawn({ exitCode: 0, stdout: stdout(), stderr: "" });
    const broken: PrivateFiles = {
      write: async () => {
        throw new Error("disk full near SECRET SYSTEM");
      },
    };
    const error = await claudeCode({ model: "m", systemPrompt: "s", isolation: "bare", files: broken, spawn: f.spawn })
      .complete({ ...prompt, system: "SECRET SYSTEM" })
      .catch((e: unknown) => e);
    expect(isModelError(error, "unreachable")).toBe(true);
    for (const form of printedForms(error)) expect(form).not.toContain("SECRET");
    expect(f.calls).toHaveLength(0);
  });

  test("stderr and result text that echo the prompt stay off every printed form", async () => {
    const cases: SpawnResult[] = [
      { exitCode: 2, stdout: "", stderr: "error near SECRET PROMPT" },
      { exitCode: 1, stdout: stdout({ is_error: true, result: "I said SECRET PROMPT" }), stderr: "" },
      { exitCode: 1, stdout: stdout({ is_error: true, subtype: "SECRET PROMPT" }), stderr: "" },
    ];
    for (const c of cases) {
      const error = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: fakeSpawn(c).spawn })
        .complete(prompt)
        .catch((e: unknown) => e);
      expect(isModelError(error, "provider-error")).toBe(true);
      for (const form of printedForms(error)) expect(form).not.toContain("SECRET PROMPT");
    }
    const echoed = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: fakeSpawn(cases[0] as SpawnResult).spawn })
      .complete(prompt)
      .catch((e: unknown) => e);
    expect(isModelError(echoed) ? echoed.detail : "").toContain("SECRET PROMPT");
  });

  test("a schema mismatch names no key from the answer", async () => {
    const schema = { type: "object", additionalProperties: false } as const;
    const f = fakeSpawn({ exitCode: 0, stdout: stdout({ structured_output: { SECRET_OUTPUT: 1 } }), stderr: "" });
    const error = await claudeCode({ ...base(), model: "m", systemPrompt: "s", spawn: f.spawn })
      .complete({ ...prompt, json: { schema } })
      .catch((e: unknown) => e);
    expect(isModelError(error, "bad-response")).toBe(true);
    for (const form of printedForms(error)) expect(form).not.toContain("SECRET_OUTPUT");
  });
});
