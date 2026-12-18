import { parseArgs } from "node:util";
import { type Graph, LICENCES, type Licence, parseGraph, sourceId, toJson, union } from "karta";
import { type Ledger, type Model, type Request, withLimits } from "uttag";
import { type CostEstimate, estimateBookCost, estimateJoinCost, formatEstimate, type Prices } from "./cost.ts";
import { joinBooks } from "./cross.ts";
import { jobKey, runBook, runSettings } from "./job.ts";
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
  /** A ledger at path, or in memory when path is undefined. */
  ledger(path: string | undefined): Ledger;
  now(): number;
}

export const USAGE = [
  "Usage:",
  "  lara-bok read <book.md|book.txt> --id <short name> --title <title> --author <name>... --licence <licence>",
  "      [--redistributable] --state <job.json> --out <graph.json> --model <name> [--model-kind claude-code|openai]",
  "      [--isolation safe-mode|bare] [--base-url <url>] [--key-env <variable>] [--max-chars <n>] [--overlap <n>]",
  "      [--max-calls <n>] [--max-cost <usd> --usd-in <per million> --usd-out <per million>] [--ledger <file>] [--yes]",
  "  lara-bok join <graph.json> <graph.json>... --out <graph.json> --model <name> [model and limit flags as above] [--yes]",
  `Licences: ${LICENCES.join(", ")}.`,
  "Without --yes, only the cost estimate is printed and nothing is sent to a model.",
];

const OPTIONS = {
  id: { type: "string" }, title: { type: "string" }, author: { type: "string", multiple: true }, licence: { type: "string" },
  redistributable: { type: "boolean" }, state: { type: "string" }, out: { type: "string" }, model: { type: "string" },
  "model-kind": { type: "string" }, isolation: { type: "string" }, "base-url": { type: "string" }, "key-env": { type: "string" },
  "max-chars": { type: "string" }, overlap: { type: "string" }, "max-calls": { type: "string" }, "max-cost": { type: "string" },
  "usd-in": { type: "string" }, "usd-out": { type: "string" }, ledger: { type: "string" }, yes: { type: "boolean" },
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
    return usage(deps, "give a command: read with one book, or join with two or more graphs");
  } catch (e) {
    if (e instanceof UsageError) return usage(deps, e.message);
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
  const statePath = need(f.state, "--state");
  const out = need(f.out, "--out");
  const split = {
    ...(f["max-chars"] !== undefined ? { maxChars: whole(f["max-chars"], "--max-chars") } : {}),
    ...(f.overlap !== undefined ? { overlapChars: whole(f.overlap, "--overlap") } : {}),
  };
  const saved = await loadState(deps.store, statePath);
  const fromWindow = saved !== null && saved.key === jobKey(book, runSettings({ split })) ? saved.windowsDone : 0;
  const prices = pricesOf(f);
  const estimate = estimateBookCost(book, { split }, { fromWindow, ...(prices ? { prices } : {}) });
  if (!proceed(deps, estimate, f)) return 0;
  const model = limited(deps, f, estimate, prices);
  const state = await runBook({
    book, model, statePath, store: deps.store, split,
    onWindow: (done, total) => deps.print(`Window ${done} of ${total} done.`),
  });
  await deps.writeText(out, toJson(state.graph));
  deps.print(
    `Wrote ${state.graph.concepts.length} concepts, ${state.graph.edges.length} links and ${state.graph.problems.length} problems to ${out}.`,
  );
  if (state.refused.length > 0) deps.print(`Windows refused twice and skipped: ${state.refused.map((r) => r.window + 1).join(", ")}.`);
  return 0;
}

async function join(paths: readonly string[], f: Flags, deps: CliDeps): Promise<number> {
  const out = need(f.out, "--out");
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
  const { graph, decisions } = await joinBooks({ books, model: limited(deps, f, estimate, prices) });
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

/** The model with uttag limits: at most the worst-case calls unless --max-calls says otherwise, and --max-cost when given. */
function limited(deps: CliDeps, f: Flags, estimate: CostEstimate, prices: Prices | undefined): Model {
  const maxCalls = f["max-calls"] !== undefined ? whole(f["max-calls"], "--max-calls") : estimate.worstCaseCalls;
  const maxCost = f["max-cost"] !== undefined ? amount(f["max-cost"], "--max-cost") : undefined;
  if (maxCost !== undefined && prices === undefined) throw new UsageError("--max-cost needs --usd-in and --usd-out");
  return withLimits(deps.makeModel(modelSpec(f)), {
    ledger: deps.ledger(f.ledger),
    now: deps.now,
    maxCalls,
    ...(maxCost !== undefined && prices !== undefined ? { maxCostUsd: maxCost, estimateCostUsd: (r: Request) => requestCost(r, prices) } : {}),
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

function usage(deps: CliDeps, why: string): number {
  deps.print(`lara-bok: ${why}`);
  for (const line of USAGE) deps.print(line);
  return 2;
}

