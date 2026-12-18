// The command-line entry and its real edges: bun apps/lara-bok/src/main.ts read <book> ... (see USAGE in cli.ts).
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { claudeCode, jsonlLedger, type Ledger, type Model, openAiCompatible } from "uttag";
import { type CliDeps, type ModelSpec, runCli } from "./cli.ts";
import { fileStore } from "./state.ts";

function makeModel(spec: ModelSpec): Model {
  if (spec.kind === "claude-code")
    return claudeCode({ model: spec.model, isolation: spec.isolation, systemPrompt: "Answer only with the JSON asked for." });
  return openAiCompatible({
    baseUrl: spec.baseUrl,
    model: spec.model,
    apiKey: () => {
      const key = process.env[spec.keyEnv];
      if (key === undefined || key === "") throw new Error(`set the environment variable ${spec.keyEnv} to the API key`);
      return key;
    },
  });
}

/** A JSONL ledger whose folder is made before the first write. */
function folderLedger(path: string): Ledger {
  const inner = jsonlLedger({ path });
  return {
    kind: "file",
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
  fetch: (url, init) => fetch(url, init),
};

if (import.meta.main) process.exit(await runCli(process.argv.slice(2), realDeps));
