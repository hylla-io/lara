/**
 * The command line: run the blind reading test, or write its report.
 *   bun experiments/lastest/src/cli.ts run --set <folder> --out <file.jsonl> --cap 10 --seed 1 [--contestants <file.json>] [--style <file.json>] [--retry-lost]
 *   bun experiments/lastest/src/cli.ts report --set <folder> --out <file.jsonl>
 */
import { jsonlLedger, type Ledger } from "uttag";
import { type IntentStore, jsonlIntents } from "./intents.ts";
import { renderReport } from "./report.ts";
import { jsonlResults, latestResults, type ResultStore } from "./results.ts";
import { run, spentUsd } from "./runner.ts";
import { scoreRun } from "./scoring.ts";
import { buildContestants, type BuildDeps, DEFAULT_CONTESTANTS, missingEnv, parseArgs, parseContestantSpecs, parseStyle, sidePaths } from "./setup.ts";
import { loadTestSet, type SetFiles, TestSetError } from "./testset.ts";

export interface CliDeps extends BuildDeps {
  readonly files: SetFiles;
  readonly readJson: (path: string) => Promise<unknown>;
  readonly results: (path: string) => ResultStore;
  readonly ledger: (path: string) => Ledger;
  readonly intents: (path: string) => IntentStore;
  /**
   * True when the folder is inside a git work tree and is not ignored there, or holds a
   * tracked file: a test set there could be committed to a public repository.
   */
  readonly inGitTrackedPath: (folder: string) => Promise<boolean>;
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
    if (await deps.inGitTrackedPath(args.set)) {
      deps.printError(`lastest: the test set folder ${args.set} is inside a path git tracks; move it under an ignored folder such as data/`);
      return 2;
    }
    const specs = args.contestants !== undefined ? parseContestantSpecs(await deps.readJson(args.contestants)) : DEFAULT_CONTESTANTS;
    if (args.command === "run") {
      const missing = missingEnv(specs, deps.env);
      if (missing.length > 0) {
        for (const name of missing) deps.printError(`lastest: missing environment variable ${name}`);
        return 2;
      }
    }
    const items = await loadTestSet({ folder: args.set, files: deps.files });
    deps.print(`lastest: reading the set in ${args.set}`);
    deps.print(`lastest: writing results to ${args.out}, the ledger to ${paths.ledger}, intents to ${paths.intents} and the report to ${paths.report}`);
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
        intents: deps.intents(paths.intents),
        retryLost: args.retryLost,
        onLost: (e) =>
          deps.printError(
            `lastest: possibly paid, result lost: ${e.task} (up to $${e.possiblyPaidUsd.toFixed(4)})${args.retryLost ? "; reading it again" : "; not sent again without --retry-lost"}`,
          ),
        onLedgerError: () => deps.printError("lastest: a ledger write failed"),
        results,
        now: deps.now,
        onProgress: (e) => deps.print(`${e.done}/${e.total} ${e.task}`),
      });
      deps.print(
        `lastest: ${summary.status}: ${summary.ran} read, ${summary.skipped} already done, ${summary.failed} failed; spent $${summary.spentUsd.toFixed(4)} of $${args.capUsd}`,
      );
    }
    const lostNow = [...latestResults(await results.lines()).values()].filter((l) => l.outcome === "lost").length;
    if (lostNow > 0) deps.print(`lastest: ${lostNow} possibly paid, result lost; run with --retry-lost to read them again`);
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

/** Asks git about a folder: inside a work tree and not ignored, or holding a tracked file. */
async function gitTracks(folder: string): Promise<boolean> {
  const git = async (...args: string[]): Promise<{ code: number; out: string }> => {
    const p = Bun.spawn(["git", "-C", folder, ...args], { stdout: "pipe", stderr: "ignore" });
    const out = await new Response(p.stdout).text();
    return { code: await p.exited, out };
  };
  if ((await git("rev-parse", "--is-inside-work-tree")).out.trim() !== "true") return false;
  if ((await git("ls-files", "--", ".")).out.trim() !== "") return true;
  return (await git("check-ignore", "-q", ".")).code !== 0;
}

async function realDeps(): Promise<CliDeps> {
  const { appendFile, mkdir, open, readdir, writeFile } = await import("node:fs/promises");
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
    intents: (path) =>
      jsonlIntents({
        path,
        file: {
          appendSynced: async (p, text) => {
            await mkdir(dirname(p), { recursive: true, mode: 0o700 });
            const handle = await open(p, "a", 0o600);
            try {
              await handle.write(text);
              await handle.sync();
            } finally {
              await handle.close();
            }
          },
          read: async (p) => ((await Bun.file(p).exists()) ? Bun.file(p).text() : null),
        },
      }),
    inGitTrackedPath: gitTracks,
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
