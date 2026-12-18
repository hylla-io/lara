// The command-line entry and its real edges: bun apps/lara-bok/src/main.ts read <book> ... (see USAGE in cli.ts).
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { claudeCode, claudeCodeStripped, jsonlLedger, type Ledger, type Model, openAiCompatible } from "uttag";
import { type CliDeps, type ModelSpec, runCli } from "./cli.ts";
import { GRAPH_BUILDER_SYSTEM } from "./course/prompts.ts";
import { fileStore } from "./state.ts";
import { savantModel, SUBQ_SAVANT } from "./whole-book.ts";

function makeModel(spec: ModelSpec): Model {
  if (spec.kind === "claude-code")
    // The child gets a minimal environment; bare needs an API key, so it, and only it, is opted in.
    return claudeCode({
      model: spec.model, isolation: spec.isolation, systemPrompt: "Answer only with the JSON asked for.",
      ...(spec.isolation === "bare" ? { passEnv: ["ANTHROPIC_API_KEY"] } : {}),
    });
  return openAiCompatible({
    baseUrl: spec.baseUrl,
    model: spec.model,
    ...(spec.sendTemperature !== undefined ? { sendTemperature: spec.sendTemperature } : {}),
    apiKey: () => {
      const key = process.env[spec.keyEnv];
      if (key === undefined || key === "") throw new Error(`set the environment variable ${spec.keyEnv} to the API key`);
      return key;
    },
  });
}

/** A JSONL ledger whose folder is made before the first write. */
export function folderLedger(path: string): Ledger {
  const inner = jsonlLedger({ path });
  return {
    kind: "file",
    // The same file, the same reservations: withLimits gates by this key (see uttag's Ledger.key).
    ...(inner.key !== undefined ? { key: inner.key } : {}),
    async record(entry) {
      await mkdir(dirname(path), { recursive: true });
      await inner.record(entry);
    },
    entries: () => inner.entries(),
  };
}

export const realDeps: CliDeps = {
  readText: (path) => Bun.file(path).text(),
  writeText: async (path, text) => {
    await Bun.write(path, text);
  },
  print: (line) => console.log(line),
  makeModel,
  store: fileStore,
  ledger: (path) => folderLedger(path),
  now: () => Date.now(),
  sleep: (ms) => Bun.sleep(ms),
  fetch: (url, init) => fetch(url, init),
  makeCourseModels: ({ sonnet, callTimeoutMs }) => ({
    savant: savantModel({ readKey: () => process.env[SUBQ_SAVANT.keyEnv], callTimeoutMs }),
    sonnet: claudeCodeStripped({ model: sonnet, systemPrompt: GRAPH_BUILDER_SYSTEM }),
  }),
};

if (import.meta.main) process.exit(await runCli(process.argv.slice(2), realDeps));
