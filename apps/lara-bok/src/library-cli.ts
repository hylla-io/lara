import { LICENCES, type Licence, parseGraph, sourceId, toJson } from "karta";
import { fakeModel, type Request, type Response, withLimits } from "uttag";
import { jobFiles } from "./calls.ts";
import { capsOf, type CliDeps, type Flags, limited, need, pricesOf, printSpend, proceed, recordLost, requestCost, UsageError, whole } from "./cli-common.ts";
import { DEFAULT_BATCH_SIZE, estimateLibraryJoin, joinLibrary, joinPlan, LIBRARY_JOIN_TAG, placeOf } from "./library-join.ts";
import { mergeLibrary } from "./library-merge.ts";
import { libraryReport } from "./library-report.ts";
import { addBook, JOIN_VERDICTS, type Library, loadLibrary, overrule, saveLibrary } from "./library.ts";
import { memoryStore } from "./state.ts";
import type { Book } from "./types.ts";
import { estimateWholeBook, formatWholeBookEstimate, wholeBookRefusal } from "./whole-cost.ts";
import { runWholeBook, SUBQ_SAVANT, WHOLE_TAG, wholeBookPlan } from "./whole-book.ts";

export const LIBRARY_USAGE = [
  "  lara-bok library add <graph.json> --library <folder> [--replace]",
  "  lara-bok library add <book.md> --whole-book --library <folder> --id <short name> --title <title> --author <name>... --licence <licence>",
  "      [--redistributable] [--replace] [--state <job folder>] [--model <name>] [--base-url <url>] [--key-env <variable>] [--context-tokens <n>]",
  "      [--dry-run] [--usd-in <per million> --usd-cached-in <per million> --usd-out <per million> [--prices-note <where they come from>]]",
  "      [--max-usd <usd> --yes]",
  "      The whole-book route sends the book once per pass as a cached prefix to SubQ Savant (by default) and asks one question each pass;",
  "      the key is read from SUBQ_API_KEY at call time. --dry-run runs the plan against a fake model and sends nothing.",
  "  lara-bok library join --library <folder> [--batch-size <n>] [--dry-run] --model <name> [model and limit flags as for read] [--retry-lost] [--yes]",
  "  lara-bok library report --library <folder> [--out <report.md>]",
  "  lara-bok library overrule <decision> --library <folder> (--verdict same|different|a-generalises|b-generalises --reason <why> --by <name> | --clear)",
];

/** The library commands; resolves the exit code like runCli. */
export async function runLibrary(args: readonly string[], f: Flags, deps: CliDeps): Promise<number> {
  const [sub, ...rest] = args;
  const dir = need(f.library, "--library");
  if (sub === "add" && rest.length === 1) return f["whole-book"] === true ? addWhole(rest[0]!, dir, f, deps) : addGraph(rest[0]!, dir, f, deps);
  if (sub === "join" && rest.length === 0) return join(dir, f, deps);
  if (sub === "report" && rest.length === 0) return report(dir, f, deps);
  if (sub === "overrule" && rest.length === 1) return rule(rest[0]!, dir, f, deps);
  throw new UsageError("give a library command: add with one file, join, report, or overrule with one decision");
}

async function addGraph(path: string, dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const g = parseGraph(await deps.readText(path));
  if (!g.ok) throw new Error(`${path} is not a karta graph: ${g.faults[0]?.message ?? ""}`);
  const library = addBook(await loadLibrary(deps.store, dir), g.value, { replace: f.replace === true });
  await saveLibrary(deps.store, dir, library);
  deps.print(`Added "${g.value.sources[0]!.title}" with ${g.value.concepts.length} concepts. The library holds ${library.books.length} books.`);
  return 0;
}

function bookOf(f: Flags, text: string): Book {
  const licence = need(f.licence, "--licence");
  if (!(LICENCES as readonly string[]).includes(licence)) throw new UsageError(`--licence must be one of ${LICENCES.join(", ")}`);
  return {
    source: { id: sourceId(need(f.id, "--id")), title: need(f.title, "--title"), authors: f.author ?? [], licence: licence as Licence, redistributable: f.redistributable === true },
    text,
  };
}

async function addWhole(path: string, dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const book = bookOf(f, await deps.readText(path));
  const library = await loadLibrary(deps.store, dir);
  if (library.books.some((b) => b.source.id === book.source.id) && f.replace !== true)
    throw new UsageError(`the library holds the book "${book.source.id}" already; give --replace to read it in again`);
  const prices = cachedPricesOf(f);
  const contextTokens = f["context-tokens"] !== undefined ? whole(f["context-tokens"], "--context-tokens") : SUBQ_SAVANT.contextTokens;
  const estimate = estimateWholeBook(book, { ...(prices ? { prices } : {}), contextTokens });
  const plan = wholeBookPlan(book);
  deps.print(`Plan for "${book.source.title}", the whole-book route (${SUBQ_SAVANT.model} at ${SUBQ_SAVANT.baseUrl} unless --model and --base-url say otherwise):`);
  for (const p of plan.passes)
    deps.print(`  Pass ${p.index + 1}: ${p.kind === "concepts" ? `the concepts of ${p.chapter !== undefined ? `"${p.chapter}"` : "the book"}` : p.kind === "dependencies" ? "the dependencies among all concepts" : "the problems"}`);
  for (const line of formatWholeBookEstimate(estimate)) deps.print(line);
  if (!estimate.fits) {
    deps.print("lara-bok: the book does not fit the model's context; nothing was sent.");
    return 1;
  }
  if (f["dry-run"] === true) {
    const fake = fakeModel(Array.from({ length: estimate.worstCaseCalls }, () => emptyAnswer));
    const dry = await runWholeBook({ book, model: fake, stateDir: "dry-run", store: memoryStore() });
    const prefixes = new Set(fake.requests.map((r) => { const p = r.messages[0]?.parts[0]; return p?.type === "text" ? p.text : ""; }));
    deps.print(`Dry run with a fake model: ${fake.requests.length} calls, ${prefixes.size === 1 ? "each starting with the same book prefix" : "with different prefixes"}; ${dry.graph.concepts.length} concepts. Nothing was sent and nothing was written.`);
    return 0;
  }
  if (f.yes !== true) {
    deps.print("Nothing was sent. Run again with --yes to proceed, or with --dry-run to try the plan on a fake model.");
    return 0;
  }
  const maxUsd = Number(need(f["max-usd"], "--max-usd"));
  if (!Number.isFinite(maxUsd) || maxUsd < 0) throw new UsageError("--max-usd must be a number of at least 0");
  if (prices === undefined) throw new UsageError("--yes on the whole-book route needs --usd-in, --usd-cached-in and --usd-out");
  const refusal = wholeBookRefusal(estimate, maxUsd);
  if (refusal !== null) {
    deps.print(`lara-bok: refused before any call: ${refusal}.`);
    return 1;
  }
  const stateDir = f.state ?? `${dir.replace(/\/+$/u, "")}/jobs/${book.source.id}`;
  const files = jobFiles(stateDir, "whole");
  const ledger = deps.ledger(files.ledger);
  const fresh = (r: Request): number => requestCost(r, prices);
  const model = withLimits(
    deps.makeModel({
      kind: "openai", model: f.model ?? SUBQ_SAVANT.model, baseUrl: f["base-url"] ?? SUBQ_SAVANT.baseUrl, keyEnv: f["key-env"] ?? SUBQ_SAVANT.keyEnv,
      // SubQ's endpoint refuses any temperature; another --base-url gets the request's own.
      ...(f["base-url"] === undefined ? { sendTemperature: SUBQ_SAVANT.sendTemperature } : {}),
    }),
    // Each call may send two requests when the endpoint refuses structured output, so the call cap doubles the worst case.
    { ledger, now: deps.now, maxCalls: 2 * estimate.worstCaseCalls, maxCostUsd: maxUsd, estimateCostUsd: fresh, onLedgerError: () => deps.print("lara-bok: could not write the ledger") },
  );
  const result = await runWholeBook({
    book, model, stateDir, store: deps.store, maxOutputTokens: 4000, estimateUsd: fresh, retryLost: f["retry-lost"] === true,
    onLost: (lost) => recordLost(deps, ledger, lost, WHOLE_TAG),
    onPass: (done, total) => deps.print(`Pass ${done} of ${total} done.`),
  });
  const next = addBook(library, result.graph, { replace: f.replace === true });
  await saveLibrary(deps.store, dir, next);
  deps.print(`Added "${book.source.title}": ${result.graph.concepts.length} concepts, ${result.graph.edges.length} links, ${result.graph.problems.length} problems.`);
  if (result.refused.length > 0) deps.print(`Passes refused twice and skipped: ${result.refused.map((r) => r.window + 1).join(", ")}.`);
  await printSpend(deps, "This whole-book read", files.ledger);
  return 0;
}

/** Valid empty answers, by the schema the request names: what the dry run's fake model says. */
function emptyAnswer(r: Request): Response {
  const name = r.json?.name ?? "";
  const json = name === "book_concepts" ? { concepts: [] } : name === "book_dependencies" ? { links: [] } : { problems: [] };
  return { text: JSON.stringify(json), json, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake" };
}

function cachedPricesOf(f: Flags) {
  const given = [f["usd-in"], f["usd-cached-in"], f["usd-out"]].filter((x) => x !== undefined).length;
  if (given === 0) return undefined;
  if (given !== 3) throw new UsageError("give all three of --usd-in, --usd-cached-in and --usd-out, or none");
  const n = (v: string | undefined, flag: string): number => {
    const x = Number(v);
    if (!Number.isFinite(x) || x < 0) throw new UsageError(`${flag} must be a number of at least 0`);
    return x;
  };
  return {
    usdPerMillionInput: n(f["usd-in"], "--usd-in"), usdPerMillionCachedInput: n(f["usd-cached-in"], "--usd-cached-in"),
    usdPerMillionOutput: n(f["usd-out"], "--usd-out"), note: f["prices-note"] ?? `${SUBQ_SAVANT.reported} by you`,
  };
}

async function join(dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const library = await loadLibrary(deps.store, dir);
  if (library.books.length < 2) throw new UsageError("the library needs two or more books to join");
  const batchSize = f["batch-size"] !== undefined ? whole(f["batch-size"], "--batch-size") : DEFAULT_BATCH_SIZE;
  const prices = pricesOf(f);
  const estimate = estimateLibraryJoin(library, { batchSize, ...(prices ? { prices } : {}) });
  if (f["dry-run"] === true) {
    for (const [i, b] of joinPlan(library, { batchSize }).entries()) {
      deps.print(`Batch ${i + 1}:`);
      for (const p of b.pairs) deps.print(`  ${describe(library, p.a.book, p.a.concept)} and ${describe(library, p.b.book, p.b.concept)} (name ${p.name.toFixed(2)}, definition ${p.definition.toFixed(2)})`);
    }
  }
  if (estimate.calls === 0) {
    deps.print("No pair is left to judge.");
    await writeMerged(library, dir, deps);
    return 0;
  }
  if (f["dry-run"] === true) {
    for (const line of [`Batches to judge: ${estimate.calls}`, ...formatLines(estimate)]) deps.print(line);
    deps.print("Dry run: nothing was sent.");
    return 0;
  }
  if (!proceed(deps, estimate, f)) return 0;
  const files = jobFiles(dir, "library-join");
  const ledger = deps.ledger(files.ledger);
  const caps = capsOf(f, estimate.worstCaseCalls);
  const result = await joinLibrary({
    library, dir, store: deps.store, model: limited(deps, f, ledger, caps), batchSize, retryLost: f["retry-lost"] === true,
    estimateUsd: (r) => requestCost(r, caps.prices),
    onLost: (lost) => recordLost(deps, ledger, lost, LIBRARY_JOIN_TAG),
    onBatch: (done, total) => deps.print(`Batch ${done} of ${total} judged.`),
  });
  if (result.skipped > 0) deps.print(`${result.skipped} batch${result.skipped === 1 ? "" : "es"} not asked: the last call was possibly paid and lost. Give --retry-lost to ask again.`);
  await writeMerged(result.library, dir, deps);
  await printSpend(deps, "This join", files.ledger);
  return 0;
}

function formatLines(e: ReturnType<typeof estimateLibraryJoin>): string[] {
  const money = (x: number | undefined): string => (x === undefined ? "unknown (no prices given)" : `$${x.toFixed(4)}`);
  return [`Tokens: about ${e.inputTokens} in and ${e.outputTokens} out`, `Cost: about ${money(e.costUsd)} (at most ${money(e.worstCaseCostUsd)})`];
}


function describe(library: Library, book: string, id: string): string {
  const b = library.books.find((x) => x.source.id === book);
  const c = b?.graph.concepts.find((x) => x.id === id);
  return c === undefined ? id : `"${c.title}" (${b!.source.title}, ${placeOf(c)})`;
}

/** Rebuilds the merged graph and the concept map from the library and writes both into its folder. */
async function writeMerged(library: Library, dir: string, deps: CliDeps): Promise<void> {
  const merged = mergeLibrary(library);
  const base = dir.replace(/\/+$/u, "");
  await deps.writeText(`${base}/merged.json`, toJson(merged.graph));
  await deps.writeText(`${base}/concept-map.json`, `${JSON.stringify(merged.concepts, null, 2)}\n`);
  const shared = merged.concepts.filter((c) => new Set(c.books.map((b) => b.book)).size > 1).length;
  deps.print(
    `Merged ${library.books.length} books: ${merged.graph.concepts.length} concepts, ${shared} found in more than one book; ${merged.applied.length} decisions applied, ${merged.refused.length} refused, ${merged.stale.length} stale. Wrote ${base}/merged.json and ${base}/concept-map.json.`,
  );
}

async function report(dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const library = await loadLibrary(deps.store, dir);
  const text = libraryReport(library, mergeLibrary(library));
  if (f.out === undefined) {
    for (const line of text.replace(/\n$/u, "").split("\n")) deps.print(line);
    return 0;
  }
  await deps.writeText(f.out, text);
  deps.print(`Wrote the library report to ${f.out}.`);
  return 0;
}

async function rule(decision: string, dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const library = await loadLibrary(deps.store, dir);
  let next: Library;
  if (f.clear === true) next = overrule(library, { decision, clear: true });
  else {
    const v = need(f.verdict, "--verdict");
    const verdict = v === "a-generalises" || v === "b-generalises" ? "one-generalises-the-other" : v;
    if (!(JOIN_VERDICTS as readonly string[]).includes(verdict)) throw new UsageError("--verdict must be same, different, a-generalises or b-generalises");
    next = overrule(library, {
      decision, verdict: verdict as (typeof JOIN_VERDICTS)[number], reason: need(f.reason, "--reason"), by: need(f.by, "--by"),
      ...(v === "a-generalises" ? { general: "a" as const } : v === "b-generalises" ? { general: "b" as const } : {}),
    });
  }
  await saveLibrary(deps.store, dir, next);
  deps.print(f.clear === true ? `Cleared every ruling on ${decision}.` : `Ruled on ${decision}.`);
  await writeMerged(next, dir, deps);
  return 0;
}
