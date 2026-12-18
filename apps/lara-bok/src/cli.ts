import { parseArgs } from "node:util";
import { type Graph, LICENCES, type Licence, parseGraph, sourceId, toJson, union } from "karta";
import { jobFiles } from "./calls.ts";
import {
  capsOf, type CliDeps, type Flags, limited, need, OPTIONS, pricesOf, printSpend, proceed, recordLost, requestCost, UsageError, whole,
} from "./cli-common.ts";
import { estimateBookCost, estimateJoinCost, estimateProblemsCost } from "./cost.ts";
import { joinBooks } from "./cross.ts";
import { COURSE_USAGE, runCourseCli } from "./course/cli.ts";
import { LIBRARY_USAGE, runLibrary } from "./library-cli.ts";
import { jobKey, runBook, runSettings, WINDOW_TAG } from "./job.ts";
import { EXERCISES_TAG, problemsProgress, runProblems } from "./problems-job.ts";
import { putGraph, PutUsageError } from "./put.ts";
import { graphReport } from "./report.ts";
import { loadState } from "./state.ts";
import { providerMessage } from "uttag";
import type { Book } from "./types.ts";

export { type CliDeps, type ModelSpec, requestCost } from "./cli-common.ts";

export const USAGE = [
  "Usage:",
  "  lara-bok read <book.md|book.txt> --id <short name> --title <title> --author <name>... --licence <licence>",
  "      [--redistributable] --state <job folder> --out <graph.json> --model <name> [--model-kind claude-code|openai]",
  "      [--isolation safe-mode|bare] [--base-url <url>] [--key-env <variable>] [--max-chars <n>] [--overlap <n>]",
  "      --max-usd <usd> --usd-in <per million> --usd-out <per million> [--max-calls <n>] [--retry-lost] [--yes]",
  "  lara-bok problems <book.md|book.txt> --graph <graph.json> --id <short name> [--chapter <text>] --state <job folder>",
  "      --out <graph.json> --model <name> [model, split and limit flags as above] [--yes]",
  "  lara-bok join <graph.json> <graph.json>... --state <job folder> --out <graph.json> --model <name> [model and limit flags as above] [--yes]",
  "  lara-bok report <graph.json> [--out <report.md>]",
  "  lara-bok put --graph <graph.json> --server <https address, or http to this machine>",
  ...LIBRARY_USAGE,
  ...COURSE_USAGE,
  `Licences: ${LICENCES.join(", ")}.`,
  "Without --yes, only the cost estimate is printed and nothing is sent to a model. With --yes, --max-usd is required;",
  "it and --max-calls hold for each pass of the job (read, problems, join), across stops, through that pass's own ledger in the job folder.",
];

/** Runs the command line; resolves the exit code. 0: done or estimate shown; 1: the run failed; 2: bad arguments. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  let flags: Flags;
  let positionals: string[];
  try {
    ({ values: flags, positionals } = parseArgs({ args: [...argv], options: OPTIONS, allowPositionals: true, strict: true }));
  } catch (e) {
    return usage(deps, e instanceof Error ? e.message : "bad arguments");
  }
  const [command, ...files] = positionals;
  try {
    if (command === "read" && files.length === 1) return await read(files[0]!, flags, deps);
    if (command === "problems" && files.length === 1) return await problems(files[0]!, flags, deps);
    if (command === "join" && files.length >= 2) return await join(files, flags, deps);
    if (command === "report" && files.length === 1) return await report(files[0]!, flags, deps);
    if (command === "library") return await runLibrary(files, flags, deps);
    if (command === "course") return await runCourseCli(files, flags, deps);
    if (command === "put" && files.length === 0) return await putGraph(need(flags.graph, "--graph"), need(flags.server, "--server"), deps);
    return usage(deps, "give a command: read or problems with one book, join with two or more graphs, report with one graph, put, library, or course");
  } catch (e) {
    if (e instanceof UsageError || e instanceof PutUsageError) return usage(deps, e.message);
    // The provider's own words (never the request or key) say why; the status alone does not.
    const says = providerMessage(e);
    deps.print(`lara-bok: ${e instanceof Error ? e.message : "the run failed"}${says !== undefined ? ` (the provider says: ${says})` : ""}`);
    return 1;
  }
}

function splitOf(f: Flags): { maxChars?: number; overlapChars?: number } {
  return {
    ...(f["max-chars"] !== undefined ? { maxChars: whole(f["max-chars"], "--max-chars") } : {}),
    ...(f.overlap !== undefined ? { overlapChars: whole(f.overlap, "--overlap") } : {}),
  };
}

async function read(path: string, f: Flags, deps: CliDeps): Promise<number> {
  const licence = need(f.licence, "--licence");
  if (!(LICENCES as readonly string[]).includes(licence)) throw new UsageError(`--licence must be one of ${LICENCES.join(", ")}`);
  const book: Book = {
    source: {
      id: sourceId(need(f.id, "--id")), title: need(f.title, "--title"), authors: f.author ?? [], licence: licence as Licence,
      redistributable: f.redistributable === true,
    },
    text: await deps.readText(path),
  };
  const stateDir = need(f.state, "--state");
  const out = need(f.out, "--out");
  const split = splitOf(f);
  const files = jobFiles(stateDir);
  const saved = await loadState(deps.store, files.state);
  const fromWindow = saved !== null && saved.key === jobKey(book, runSettings({ split })) ? saved.windowsDone : 0;
  const prices = pricesOf(f);
  const estimate = estimateBookCost(book, { split }, { fromWindow, ...(prices ? { prices } : {}) });
  if (!proceed(deps, estimate, f)) return 0;
  const full = estimateBookCost(book, { split }, prices ? { prices } : {});
  const ledger = deps.ledger(files.ledger);
  const caps = capsOf(f, full.worstCaseCalls);
  const state = await runBook({
    book, model: limited(deps, f, ledger, caps), stateDir, store: deps.store, split,
    estimateUsd: (r) => requestCost(r, caps.prices), retryLost: f["retry-lost"] === true,
    onLost: (lost) => recordLost(deps, ledger, lost, WINDOW_TAG),
    onWindow: (done, total) => deps.print(`Window ${done} of ${total} done.`),
  });
  await deps.writeText(out, toJson(state.graph));
  deps.print(
    `Wrote ${state.graph.concepts.length} concepts, ${state.graph.edges.length} links and ${state.graph.problems.length} problems to ${out}.`,
  );
  if (state.refused.length > 0) deps.print(`Windows refused twice and skipped: ${state.refused.map((r) => r.window + 1).join(", ")}.`);
  return 0;
}

async function problems(path: string, f: Flags, deps: CliDeps): Promise<number> {
  const graph = await readGraphFile(need(f.graph, "--graph"), deps);
  const id = sourceId(need(f.id, "--id"));
  const source = graph.sources.find((s) => s.id === id);
  if (source === undefined) throw new UsageError(`the graph holds no source "${id}"; give the --id the book was read with`);
  const book: Book = { source, text: await deps.readText(path) };
  const stateDir = need(f.state, "--state");
  const out = need(f.out, "--out");
  const run = { book, graph, split: splitOf(f), ...(f.chapter !== undefined ? { chapter: f.chapter } : {}) };
  const fromWindow = await problemsProgress(deps.store, stateDir, run);
  const prices = pricesOf(f);
  const estimate = estimateProblemsCost(book, run, { fromWindow, ...(prices ? { prices } : {}) });
  if (estimate.windows === 0 && fromWindow === 0) {
    deps.print("No exercise section found: no heading names exercises or problems. Nothing was sent.");
    return 0;
  }
  if (!proceed(deps, estimate, f)) return 0;
  const files = jobFiles(stateDir, "problems");
  const ledger = deps.ledger(files.ledger);
  const caps = capsOf(f, estimateProblemsCost(book, run).worstCaseCalls);
  const { state, graph: next } = await runProblems({
    ...run, model: limited(deps, f, ledger, caps), stateDir, store: deps.store,
    estimateUsd: (r) => requestCost(r, caps.prices), retryLost: f["retry-lost"] === true,
    onLost: (lost) => recordLost(deps, ledger, lost, EXERCISES_TAG),
    onWindow: (done, total) => deps.print(`Exercise window ${done} of ${total} done.`),
  });
  await deps.writeText(out, toJson(next));
  deps.print(`Wrote ${state.problems.length} exercises, ${state.problems.filter((p) => p.answer.value !== "").length} with the book's answer, to ${out}.`);
  if (state.refused.length > 0) deps.print(`Windows refused twice and skipped: ${state.refused.map((r) => r.window + 1).join(", ")}.`);
  await printSpend(deps, "This problems pass", files.ledger);
  await printSpend(deps, "The book's read pass in this folder", jobFiles(stateDir).ledger);
  return 0;
}

async function join(paths: readonly string[], f: Flags, deps: CliDeps): Promise<number> {
  const out = need(f.out, "--out");
  const stateDir = need(f.state, "--state");
  const books: Graph[] = [];
  for (const p of paths) books.push(await readGraphFile(p, deps));
  let all = books[0]!;
  for (const b of books.slice(1)) {
    const u = union(all, b);
    if (!u.ok) throw new Error(`the graphs do not fit together: ${u.faults[0]?.message ?? ""}`);
    all = u.value;
  }
  const prices = pricesOf(f);
  const estimate = estimateJoinCost(all, {}, prices);
  if (!proceed(deps, estimate, f)) return 0;
  const ledgerPath = jobFiles(stateDir, "join").ledger;
  const model = limited(deps, f, deps.ledger(ledgerPath), capsOf(f, estimate.worstCaseCalls));
  const { graph, decisions } = await joinBooks({ books, model });
  await deps.writeText(out, toJson(graph));
  const n = (o: string): number => decisions.filter((d) => d.outcome === o).length;
  deps.print(`Joined ${n("joined")}, contrasted ${n("contrasts")}, kept apart ${n("apart")}, refused ${n("refused")}. Wrote ${out}.`);
  await printSpend(deps, "This join", ledgerPath);
  await printSpend(deps, "The book's read pass in this folder", jobFiles(stateDir).ledger);
  return 0;
}

async function report(path: string, f: Flags, deps: CliDeps): Promise<number> {
  const text = graphReport(await readGraphFile(path, deps));
  if (f.out === undefined) {
    for (const line of text.replace(/\n$/u, "").split("\n")) deps.print(line);
    return 0;
  }
  await deps.writeText(f.out, text);
  deps.print(`Wrote the report to ${f.out}.`);
  return 0;
}

async function readGraphFile(path: string, deps: CliDeps): Promise<Graph> {
  const g = parseGraph(await deps.readText(path));
  if (!g.ok) throw new Error(`${path} is not a karta graph: ${g.faults[0]?.message ?? ""}`);
  return g.value;
}

// Run as a command too: bun apps/lara-bok/src/cli.ts put --graph <file> --server <address>.
if (import.meta.main) {
  const { realDeps } = await import("./main.ts");
  process.exit(await runCli(process.argv.slice(2), realDeps));
}

function usage(deps: CliDeps, why: string): number {
  deps.print(`lara-bok: ${why}`);
  for (const line of USAGE) deps.print(line);
  return 2;
}
