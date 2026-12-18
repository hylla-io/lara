/**
 * The command line: run the blind reading test, or write its report.
 *   bun experiments/lastest/src/cli.ts run --set <folder> --out <file.jsonl> --cap 10 --seed 1 [--contestants <file.json>] [--style <file.json>]
 *   bun experiments/lastest/src/cli.ts report --set <folder> --out <file.jsonl>
 */
import { jsonlLedger, type Ledger } from "uttag";
import { renderReport } from "./report.ts";
import { jsonlResults, type ResultStore } from "./results.ts";
import { run, spentUsd } from "./runner.ts";
import { scoreRun } from "./scoring.ts";
import { buildContestants, type BuildDeps, DEFAULT_CONTESTANTS, missingEnv, parseArgs, parseContestantSpecs, parseStyle, sidePaths } from "./setup.ts";
import { loadTestSet, type SetFiles, TestSetError } from "./testset.ts";

export interface CliDeps extends BuildDeps {
  readonly files: SetFiles;
  readonly readJson: (path: string) => Promise<unknown>;
  readonly results: (path: string) => ResultStore;
  readonly ledger: (path: string) => Ledger;
  readonly writeText: (path: string, text: string) => Promise<void>;
  readonly now: () => number;
  readonly print: (line: string) => void;
  readonly printError: (line: string) => void;
  readonly defaults: { readonly set: string; readonly out: string };
}

/** A ledger that, once a write has failed, refuses to be read, so the run stops instead of losing count. */
export function failClosed(ledger: Ledger): Ledger {
  let broken = false;
  return {
    kind: "file",
    async record(entry) {
      try {
        await ledger.record(entry);
      } catch (error) {
        broken = true;
        throw error;
      }
    },
    async entries() {
      if (broken) throw new Error("lastest: a ledger write failed, so the spending cap cannot be kept; stopping");
      return ledger.entries();
    },
  };
}

/** Runs the command; resolves the exit code. */
export async function main(argv: readonly string[], deps: CliDeps): Promise<number> {
  const args = parseArgs(argv, deps.defaults);
  if ("error" in args) {
    deps.printError(args.error);
    return 2;
  }
  const paths = sidePaths(args.out);
  try {
    const specs = args.contestants !== undefined ? parseContestantSpecs(await deps.readJson(args.contestants)) : DEFAULT_CONTESTANTS;
    if (args.command === "run") {
      const missing = missingEnv(specs, deps.env);
      if (missing.length > 0) {
        for (const name of missing) deps.printError(`lastest: missing environment variable ${name}`);
        return 2;
      }
    }
    const items = await loadTestSet({ folder: args.set, files: deps.files });
    const results = deps.results(args.out);
    const ledger = failClosed(deps.ledger(paths.ledger));
    if (args.command === "run") {
      const style = args.style !== undefined ? parseStyle(await deps.readJson(args.style)) : undefined;
      const summary = await run({
        items,
        contestants: buildContestants(specs, deps),
        ...(style ? { style } : {}),
        capUsd: args.capUsd,
        seed: args.seed,
        ledger,
        onLedgerError: () => deps.printError("lastest: a ledger write failed"),
        results,
        now: deps.now,
        onProgress: (e) => deps.print(`${e.done}/${e.total} ${e.task}`),
      });
      deps.print(
        `lastest: ${summary.status}: ${summary.ran} read, ${summary.skipped} already done, ${summary.failed} failed; spent $${summary.spentUsd.toFixed(4)} of $${args.capUsd}`,
      );
    }
    const report = renderReport({
      scores: scoreRun({ items, results: await results.lines() }),
      seed: args.seed,
      capUsd: args.capUsd,
      spentUsd: spentUsd(await ledger.entries()),
      itemIds: items.map((i) => i.id),
    });
    await deps.writeText(paths.report, report);
    deps.print(`lastest: report written to ${paths.report}`);
    return 0;
  } catch (error) {
    if (error instanceof TestSetError) {
      deps.printError("lastest: the test set cannot be run:");
      for (const p of error.problems) deps.printError(`- ${p}`);
      return 1;
    }
    // Only this package's own messages are printed: they never hold a key, an image or a reading.
    deps.printError(error instanceof Error && error.message.startsWith("lastest:") ? error.message : `lastest: stopped by ${error instanceof Error ? error.name : "an error"}`);
    return 1;
  }
}

async function realDeps(): Promise<CliDeps> {
  const { appendFile, mkdir, readdir, writeFile } = await import("node:fs/promises");
  const { dirname, join } = await import("node:path");
  const data = join(import.meta.dir, "../../../data/lastest");
  return {
    env: (name) => process.env[name],
    fetch,
    files: {
      list: (folder) => readdir(folder),
      readText: (path) => Bun.file(path).text(),
      readBytes: async (path) => new Uint8Array(await Bun.file(path).arrayBuffer()),
    },
    readJson: (path) => Bun.file(path).json() as Promise<unknown>,
    results: (path) => jsonlResults({ path }),
    ledger: (path) =>
      jsonlLedger({
        path,
        file: {
          append: async (p, text) => {
            await mkdir(dirname(p), { recursive: true, mode: 0o700 });
            await appendFile(p, text, { encoding: "utf8", mode: 0o600 });
          },
          read: async (p) => ((await Bun.file(p).exists()) ? Bun.file(p).text() : null),
        },
      }),
    writeText: async (path, text) => {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, text, { encoding: "utf8", mode: 0o600 });
    },
    now: () => Date.now(),
    print: (line) => console.log(line),
    printError: (line) => console.error(line),
    defaults: { set: join(data, "set"), out: join(data, "results.jsonl") },
  };
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2), await realDeps()));
}
