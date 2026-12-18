import { parseArgs } from "node:util";
import { type Graph, LICENCES, type Licence, parseGraph, sourceId, toJson, union } from "karta";
import { type Ledger, type Model, type Request, withLimits } from "uttag";
import { jobFiles, type LostCall, missingFromLedger } from "./calls.ts";
import { type CostEstimate, estimateBookCost, estimateJoinCost, formatEstimate, type Prices } from "./cost.ts";
import { joinBooks } from "./cross.ts";
import { jobKey, runBook, runSettings } from "./job.ts";
import { type PutDeps, putGraph, PutUsageError } from "./put.ts";
import { loadState, type StateStore } from "./state.ts";
import type { Book } from "./types.ts";

/** Which model to make; the key, when one is needed, is read from the environment by name at call time. */
export type ModelSpec =
  | { kind: "claude-code"; model: string; isolation: "safe-mode" | "bare" }
  | { kind: "openai"; model: string; baseUrl: string; keyEnv: string };

export interface CliDeps {
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  print(line: string): void;
  makeModel(spec: ModelSpec): Model;
  store: StateStore;
  /** The JSONL ledger at path, inside the job's state folder. */
  ledger(path: string): Ledger;
  now(): number;
  fetch: PutDeps["fetch"];
}

export const USAGE = [
  "Usage:",
  "  lara-bok read <book.md|book.txt> --id <short name> --title <title> --author <name>... --licence <licence>",
  "      [--redistributable] --state <job folder> --out <graph.json> --model <name> [--model-kind claude-code|openai]",
  "      [--isolation safe-mode|bare] [--base-url <url>] [--key-env <variable>] [--max-chars <n>] [--overlap <n>]",
  "      --max-usd <usd> --usd-in <per million> --usd-out <per million> [--max-calls <n>] [--retry-lost] [--yes]",
  "  lara-bok join <graph.json> <graph.json>... --state <job folder> --out <graph.json> --model <name> [model and limit flags as above] [--yes]",
  "  lara-bok put --graph <graph.json> --server <https address, or http to this machine>",
  `Licences: ${LICENCES.join(", ")}.`,
  "Without --yes, only the cost estimate is printed and nothing is sent to a model. With --yes, --max-usd is required;",
  "it and --max-calls hold for the whole job, across stops, through the ledger in the job folder.",
];

const OPTIONS = {
  id: { type: "string" }, title: { type: "string" }, author: { type: "string", multiple: true }, licence: { type: "string" },
  redistributable: { type: "boolean" }, state: { type: "string" }, out: { type: "string" }, model: { type: "string" },
  "model-kind": { type: "string" }, isolation: { type: "string" }, "base-url": { type: "string" }, "key-env": { type: "string" },
  "max-chars": { type: "string" }, overlap: { type: "string" }, "max-calls": { type: "string" }, "max-usd": { type: "string" },
  "usd-in": { type: "string" }, "usd-out": { type: "string" }, "retry-lost": { type: "boolean" }, yes: { type: "boolean" },
  graph: { type: "string" }, server: { type: "string" },
} as const;

type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

class UsageError extends Error {}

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
    if (command === "join" && files.length >= 2) return await join(files, flags, deps);
    if (command === "put" && files.length === 0) return await putGraph(need(flags.graph, "--graph"), need(flags.server, "--server"), deps);
    return usage(deps, "give a command: read with one book, join with two or more graphs, or put");
  } catch (e) {
    if (e instanceof UsageError || e instanceof PutUsageError) return usage(deps, e.message);
    deps.print(`lara-bok: ${e instanceof Error ? e.message : "the run failed"}`);
    return 1;
  }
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
  const split = {
    ...(f["max-chars"] !== undefined ? { maxChars: whole(f["max-chars"], "--max-chars") } : {}),
    ...(f.overlap !== undefined ? { overlapChars: whole(f.overlap, "--overlap") } : {}),
  };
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
    onLost: (lost, sent) => recordLost(deps, ledger, lost, sent),
    onWindow: (done, total) => deps.print(`Window ${done} of ${total} done.`),
  });
  await deps.writeText(out, toJson(state.graph));
  deps.print(
    `Wrote ${state.graph.concepts.length} concepts, ${state.graph.edges.length} links and ${state.graph.problems.length} problems to ${out}.`,
  );
  if (state.refused.length > 0) deps.print(`Windows refused twice and skipped: ${state.refused.map((r) => r.window + 1).join(", ")}.`);
  return 0;
}

const WINDOW_TAG = "lara-bok:window";

/** Each lost call the ledger lacks goes into it at its estimate, so the caps count it once; each is told. */
async function recordLost(deps: CliDeps, ledger: Ledger, lost: readonly LostCall[], sent: number): Promise<void> {
  const entries = (await ledger.entries()).filter((e) => e.tag === WINDOW_TAG && e.outcome !== "refused-by-limits").length;
  const missing = new Set(missingFromLedger(lost, sent, entries).map((l) => l.id));
  for (const l of lost) {
    if (missing.has(l.id)) {
      await ledger.record({
        at: deps.now(), tag: WINDOW_TAG, model: "(lost)", inputTokens: 0, outputTokens: 0,
        costEstimateUsd: l.estimateUsd, requests: l.requests, outcome: "error",
      });
    }
    const counted = missing.has(l.id) ? `Counted at its estimate, $${l.estimateUsd.toFixed(4)}.` : "Its ledger entry already counts it.";
    deps.print(`Window ${l.window + 1}: a call was possibly paid, result lost. ${counted}`);
  }
}

async function join(paths: readonly string[], f: Flags, deps: CliDeps): Promise<number> {
  const out = need(f.out, "--out");
  const stateDir = need(f.state, "--state");
  const books: Graph[] = [];
  for (const p of paths) {
    const g = parseGraph(await deps.readText(p));
    if (!g.ok) throw new Error(`${p} is not a karta graph: ${g.faults[0]?.message ?? ""}`);
    books.push(g.value);
  }
  let all = books[0]!;
  for (const b of books.slice(1)) {
    const u = union(all, b);
    if (!u.ok) throw new Error(`the graphs do not fit together: ${u.faults[0]?.message ?? ""}`);
    all = u.value;
  }
  const prices = pricesOf(f);
  const estimate = estimateJoinCost(all, {}, prices);
  if (!proceed(deps, estimate, f)) return 0;
  const model = limited(deps, f, deps.ledger(jobFiles(stateDir).ledger), capsOf(f, estimate.worstCaseCalls));
  const { graph, decisions } = await joinBooks({ books, model });
  await deps.writeText(out, toJson(graph));
  const n = (o: string): number => decisions.filter((d) => d.outcome === o).length;
  deps.print(`Joined ${n("joined")}, contrasted ${n("contrasts")}, kept apart ${n("apart")}, refused ${n("refused")}. Wrote ${out}.`);
  return 0;
}

function proceed(deps: CliDeps, estimate: CostEstimate, f: Flags): boolean {
  for (const line of formatEstimate(estimate)) deps.print(line);
  if (f.yes === true) return true;
  deps.print("Nothing was sent. Run again with --yes to proceed.");
  return false;
}

interface Caps {
  maxCalls: number;
  maxUsd: number;
  prices: Prices;
}

/** The caps of a real run: --max-usd with its prices is required; --max-calls defaults to the worst case of the whole job. */
function capsOf(f: Flags, worstCaseCalls: number): Caps {
  const maxUsd = amount(need(f["max-usd"], "--max-usd"), "--max-usd");
  const prices = pricesOf(f);
  if (prices === undefined) throw new UsageError("--max-usd needs --usd-in and --usd-out");
  const maxCalls = f["max-calls"] !== undefined ? whole(f["max-calls"], "--max-calls") : worstCaseCalls;
  return { maxCalls, maxUsd, prices };
}

/** The model with uttag limits over the job's ledger, so the caps hold across stops. */
function limited(deps: CliDeps, f: Flags, ledger: Ledger, caps: Caps): Model {
  return withLimits(deps.makeModel(modelSpec(f)), {
    ledger,
    now: deps.now,
    maxCalls: caps.maxCalls,
    maxCostUsd: caps.maxUsd,
    estimateCostUsd: (r: Request) => requestCost(r, caps.prices),
    onLedgerError: () => deps.print("lara-bok: could not write the ledger"),
  });
}

/** A guess at one request's cost: its text at 4 characters a token, and its output cap or 1500 tokens. */
export function requestCost(r: Request, p: Prices): number {
  const chars = (r.system?.length ?? 0) + r.messages.reduce((n, m) => n + m.parts.reduce((k, x) => k + (x.type === "text" ? x.text.length : 0), 0), 0);
  return (Math.ceil(chars / 4) * p.usdPerMillionInput + (r.maxOutputTokens ?? 1500) * p.usdPerMillionOutput) / 1_000_000;
}

function modelSpec(f: Flags): ModelSpec {
  const model = need(f.model, "--model");
  const kind = f["model-kind"] ?? "claude-code";
  if (kind === "openai") return { kind, model, baseUrl: need(f["base-url"], "--base-url"), keyEnv: f["key-env"] ?? "LARA_BOK_API_KEY" };
  if (kind !== "claude-code") throw new UsageError("--model-kind must be claude-code or openai");
  const isolation = f.isolation ?? "safe-mode";
  if (isolation !== "safe-mode" && isolation !== "bare") throw new UsageError("--isolation must be safe-mode or bare");
  return { kind, model, isolation };
}

function pricesOf(f: Flags): Prices | undefined {
  if (f["usd-in"] === undefined && f["usd-out"] === undefined) return undefined;
  return { usdPerMillionInput: amount(need(f["usd-in"], "--usd-in"), "--usd-in"), usdPerMillionOutput: amount(need(f["usd-out"], "--usd-out"), "--usd-out") };
}

function need(value: string | undefined, flag: string): string {
  if (value === undefined || value.trim() === "") throw new UsageError(`${flag} is required`);
  return value;
}

function whole(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`${flag} must be a whole number`);
  return n;
}

function amount(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new UsageError(`${flag} must be a number of at least 0`);
  return n;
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

