// The command-line entry: bun run apps/lara-bok/src/main.ts read <book> ... (see USAGE in cli.ts).
import { claudeCode, jsonlLedger, memoryLedger, type Model, openAiCompatible } from "uttag";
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

export const realDeps: CliDeps = {
  readText: (path) => Bun.file(path).text(),
  writeText: async (path, text) => {
    await Bun.write(path, text);
  },
  print: (line) => console.log(line),
  makeModel,
  store: fileStore,
  ledger: (path) => (path === undefined ? memoryLedger() : jsonlLedger({ path })),
  now: () => Date.now(),
};

if (import.meta.main) process.exit(await runCli(process.argv.slice(2), realDeps));
