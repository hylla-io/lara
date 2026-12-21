import { join } from "node:path";
import { type Model, type Request, withLimits } from "uttag";
import { type CliDeps, type Flags, amount, need, printSpend, recordLost, spendOf, UsageError, whole } from "../cli-common.ts";
import { DEFAULT_RETRIES, DEFAULT_RETRY_PAUSE_MS, retryUnreachable } from "../retry.ts";
import type { Graph } from "karta";
import { loadLibrary } from "../library.ts";
import { joinCount, partTokens, readMerged, setsCount, stageDCount } from "./counts.ts";
import { dryRunCourse } from "./dry-run.ts";
import { type CourseResult, courseFiles, type LoadedCourse, loadCourse, runCourse, tidyFromLogs } from "./course.ts";
import { DEFAULT_MAX_CHAPTERS, OutlineRefused } from "./outline.ts";
import { type CoursePrices, coursePlan, DEFAULT_SONNET_NOTIONAL_CAP, formatCoursePlan, planTotals, type SpentSoFar } from "./plan.ts";
import { formatHeld, heldReport } from "./held.ts";
import { type Held, heldSummary } from "./pieces.ts";
import { type BookProgress, courseProgress } from "./progress.ts";
import { statementsGuess } from "./statements.ts";
import { CREDIT_BACKUP, CREDIT_FIELDS, creditCourse } from "./credit.ts";
import { openstaxProblemsCourse } from "./openstax-problems.ts";
import { nodeMediaFolder } from "../openstax/media.ts";
import { HOLD_ADDED, HOLD_SECTIONS } from "../openstax/book-problems.ts";
import { UNIT_PROBLEMS } from "./units.ts";

/** The most one Savant request may take: a reasoning model reading half a million tokens took over five minutes. */
export const DEFAULT_CALL_TIMEOUT_SECONDS = 1200;

export const COURSE_USAGE = [
  "  lara-bok course plan --library <course folder> [--savant-usd-in <per million> --savant-usd-cached-in <per million> --savant-usd-out <per million>]",
  "      [--sonnet-usd-in <per million> --sonnet-usd-out <per million>] [--max-rounds <n>] [--max-questions <n>] [--weeks <n>] [--concepts-per-chapter <n>]",
  "      Lists every call the course run would make, per stage and model, with token and cost guesses and the caps. Sends nothing.",
  "      The chapter count is only estimated from headings; the run asks Savant for the book's outline and uses its chapters.",
  "  lara-bok course run --library <course folder> --yes-spend-up-to <usd> [all five price flags] [--sonnet-notional-cap <usd>] [--max-chapters <n>]",
  "      [--sonnet-model sonnet|opus|haiku] [--call-timeout-seconds <n>] [--retry-lost]",
  "      Runs stages A to E. Savant's key is read from SUBQ_API_KEY at call time; Sonnet is the stripped Claude Code harness.",
  "      Savant's dollars are real: --yes-spend-up-to caps them. Sonnet runs on a Claude Code subscription, so its dollars are notional:",
  "      --sonnet-notional-cap caps them (default $" + DEFAULT_SONNET_NOTIONAL_CAP + "). A worst case over either cap sends nothing.",
  "      A book whose outline lists more than --max-chapters chapters (default " + DEFAULT_MAX_CHAPTERS + ") stops the run.",
  "      Savant's answer is streamed; one request may take at most --call-timeout-seconds (default " + DEFAULT_CALL_TIMEOUT_SECONDS + ").",
  "      A Savant call that cannot reach the endpoint is sent again up to " + DEFAULT_RETRIES + " times, " + DEFAULT_RETRY_PAUSE_MS / 1000 + " seconds apart, each attempt in the ledger;",
  "      if it still fails, that book stops with its finished answers kept, the run goes on with the next book, says so at the end and exits 1.",
  "      The folder holds course.json (books and problem sets); answers are kept in its call logs, so a second run pays for nothing done.",
  "      --from D skips stages A to C and builds the curriculum and games on the library as the last run left it (library.json); Savant is not called,",
  "      so only the two Sonnet prices are needed. plan takes --from D too.",
  "      --repair-statements also asks the statement repair: for each chapter holding problems whose statement only names the exercise",
  "      (under 60 characters with no mathematics, or marked as not in the notes), one Savant question for their whole statements and one",
  "      Sonnet call a batch of up to 25 to rewrite only those; each in its own call log, so the logs of every stage replay as they are.",
  "      Without it the repair asks nothing and replays what its logs hold. plan takes --repair-statements too, and counts it.",
  "      Once a book's first repair is done, the flag also asks a second pass for the problems still thin: by section, in groups of up to 15,",
  "      one Savant question and one Sonnet rewrite a group, in their own logs; those whose first notes say the text lacks their mathematics are not asked.",
  "  lara-bok course held --library <course folder> [--max-rounds <n>] [--max-questions <n>]",
  "      What waits for a person in held.json, by book and chapter: why, and what a rerun would do about each piece (taken from the call log",
  "      with no call, asked again with so many calls, or needs a person). Replays the call logs in memory; sends nothing and writes nothing.",
  "  lara-bok course credit --library <course folder>",
  "      Writes each book's credit into the built course-graph.json, in place: the licence's name and address, the book's address,",
  "      its publisher and what was changed, from the licence records course.json points at (<slug>.source.json beside a book's items",
  "      file) and the fields course.json gives a source (licenceName, licenceUrl, url, publisher, changes; a problem set's link).",
  "      Changes nothing else in the graph; the first change keeps the graph as it was in " + CREDIT_BACKUP + ". Run again, it",
  "      changes nothing. No model, no call; sends nothing.",
  "  lara-bok course openstax-problems --library <course folder> [--dry-run]",
  "      Makes the OpenStax books' problems workable from their own items files, in the built course-graph.json: each problem that only",
  "      pointed at the book (\"Exercise 9–18: …\") is found by its chapter, section, kind and number and posed in the book's words, a range",
  "      split into one problem an exercise; a group's instruction stands above the exercises it covers and ends where one brings its own",
  "      setup; an exercise that leans on the one before carries it, closed; footnotes go and tables are tables; the book's worked solution",
  "      becomes hints one step at a time, its answer a check where it is one number or one expression the math service reads; the book's",
  "      items never listed are added where a sure rule ties them to a concept (its label, its group, the example before, its section's",
  "      concepts or title), listed only on request, and items an earlier run added are tied again by these rules; a concept that would",
  "      take more than " + HOLD_ADDED + " added problems from more than " + HOLD_SECTIONS + " sections is held back and named. Items leaning on a figure are marked so",
  "      practice picks them last. Then every teaching unit of curriculum.json lists its concepts' problems again (workable first, in the",
  "      book's order, at most " + UNIT_PROBLEMS + "), the graph's lessons and the placement checks with them, and games.json keeps only what the graph holds.",
  "      Releases the thin-statement holds of the problems now posed. Prints what it did by book and by track. Keeps each file it changes",
  "      as it was in .pre-openstax-problems.<day>.bak.json beside it. Run again, it changes nothing; run on a course an earlier pass",
  "      wrote, it gives what it gives from the course before. With --dry-run it writes nothing. No model, no call; sends nothing.",
  "  lara-bok course plan-curriculum --library <course folder> [--sonnet-usd-in <per million> --sonnet-usd-out <per million>]",
  "      Stage D read-only, from the graph of the last run (merged.json): where each chapter's concepts go and why, each call with its tokens, the total. Sends nothing.",
];

function pricesOf(f: Flags): CoursePrices {
  const s = [f["savant-usd-in"], f["savant-usd-cached-in"], f["savant-usd-out"]];
  const n = [f["sonnet-usd-in"], f["sonnet-usd-out"]];
  if (s.some((x) => x !== undefined) && s.some((x) => x === undefined)) throw new UsageError("give all three Savant prices, or none");
  if (n.some((x) => x !== undefined) && n.some((x) => x === undefined)) throw new UsageError("give both Sonnet prices, or none");
  return {
    ...(s[0] !== undefined ? { savant: { input: amount(s[0], "--savant-usd-in"), cachedInput: amount(s[1]!, "--savant-usd-cached-in"), output: amount(s[2]!, "--savant-usd-out") } } : {}),
    ...(n[0] !== undefined ? { sonnet: { input: amount(n[0], "--sonnet-usd-in"), output: amount(n[1]!, "--sonnet-usd-out") } } : {}),
  };
}

function planOptions(f: Flags) {
  return {
    ...(f["max-rounds"] !== undefined ? { maxRounds: whole(f["max-rounds"], "--max-rounds") } : {}),
    ...(f["max-questions"] !== undefined ? { maxQuestions: whole(f["max-questions"], "--max-questions") } : {}),
    ...(f.weeks !== undefined ? { weeks: whole(f.weeks, "--weeks") } : {}),
    ...(f["concepts-per-chapter"] !== undefined ? { conceptsPerChapter: whole(f["concepts-per-chapter"], "--concepts-per-chapter") } : {}),
  };
}

/** A request's cost at a price, its text at 4 characters a token and its output cap or 3000 tokens; the cache is not counted, so it is high. */
function costAt(r: Request, input: number, output: number): number {
  const chars = (r.system?.length ?? 0) + r.messages.reduce((n, m) => n + m.parts.reduce((k, x) => k + (x.type === "text" ? x.text.length : 0), 0), 0);
  return (Math.ceil(chars / 4) * input + (r.maxOutputTokens ?? 3000) * output) / 1_000_000;
}

/** lara-bok course credit: each book's credit into the built graph, and what it holds now, a line a source. */
async function creditCli(dir: string, deps: CliDeps): Promise<number> {
  const r = await creditCourse(dir, { readText: deps.readText, store: deps.store });
  for (const [id, c] of r.credits) {
    const missing = CREDIT_FIELDS.filter((k) => c[k] === undefined);
    deps.print(id + ": " + (r.changed.includes(id) ? "written" : "as it was") + (missing.length > 0 ? "; not recorded: " + missing.join(", ") : ""));
  }
  deps.print(r.changed.length === 0 ? "Nothing to change: every credit was already in the graph." : "Wrote the credit of " + r.changed.length + " sources into " + join(dir, "course-graph.json") + "; the graph as it was is in " + r.backup + ".");
  deps.print("Nothing was sent.");
  return 0;
}

/** The course commands; resolves the exit code like runCli. */
export async function runCourseCli(args: readonly string[], f: Flags, deps: CliDeps): Promise<number> {
  const [sub, ...rest] = args;
  if (rest.length > 0 || (sub !== "plan" && sub !== "run" && sub !== "plan-curriculum" && sub !== "held" && sub !== "credit" && sub !== "openstax-problems"))
    throw new UsageError("give a course command: plan, run, held, plan-curriculum, credit or openstax-problems");
  const dir = need(f.library, "--library");
  if (sub === "credit") return creditCli(dir, deps);
  if (sub === "openstax-problems") {
    const r = await openstaxProblemsCourse(dir, { readText: deps.readText, store: deps.store, now: deps.now, listDir: (p) => nodeMediaFolder(p).list() }, { dryRun: f["dry-run"] === true });
    for (const l of r.lines) deps.print(l);
    deps.print("Nothing was sent.");
    return 0;
  }
  if (f.from !== undefined && f.from !== "D") throw new UsageError("--from takes only D: the curriculum and the games");
  const from = f.from === "D" ? ("D" as const) : undefined;
  const repair = f["repair-statements"] === true;
  if (repair && from !== undefined) throw new UsageError("--repair-statements works on the books of stages A and B; leave out --from D");
  if (sub === "plan-curriculum") return planCurriculumCli(dir, f, deps);
  if (sub === "held") return heldCli(dir, f, deps);
  if (sub === "run" && f["yes-spend-up-to"] === undefined) {
    deps.print("lara-bok: course run spends money and needs --yes-spend-up-to <usd>. Nothing was sent. See the plan with: lara-bok course plan --library " + dir);
    return 2;
  }
  const course = await loadCourse(dir, { readText: deps.readText });
  const prices = pricesOf(f);
  const options = planOptions(f);
  const maxChapters = f["max-chapters"] !== undefined ? whole(f["max-chapters"], "--max-chapters") : DEFAULT_MAX_CHAPTERS;
  if (maxChapters < 1) throw new UsageError("--max-chapters must be at least 1");
  const sonnetNotionalUsd = f["sonnet-notional-cap"] !== undefined ? amount(f["sonnet-notional-cap"], "--sonnet-notional-cap") : DEFAULT_SONNET_NOTIONAL_CAP;
  // The plan reads the call logs the run replays, so it counts only calls not yet answered.
  const progress = await courseProgress(deps.store, dir, course, options);
  const files = courseFiles(dir);
  const counted = await countedStages(deps, dir, course, progress, { ...options, maxChapters, retryLost: f["retry-lost"] === true, repairStatements: repair }, from);
  if ("dryRunFailed" in counted && counted.dryRunFailed !== undefined) deps.print("lara-bok: the plan could not replay the run over its call logs (" + counted.dryRunFailed + "); stages C to E are estimated.");
  const plan = coursePlan(course, { ...options, progress, ...counted });
  const totals = planTotals(plan, prices, course);
  const soFar: SpentSoFar = { savant: spendOf(await deps.ledger(files.ledger).entries()), sonnet: spendOf(await deps.ledger(files.sonnetLedger).entries()) };
  if (sub === "plan") {
    for (const line of formatCoursePlan(plan, prices, course, { sonnetNotionalUsd, maxChapters, soFar })) deps.print(line);
    deps.print("Nothing was sent.");
    return 0;
  }
  const maxUsd = amount(need(f["yes-spend-up-to"], "--yes-spend-up-to"), "--yes-spend-up-to");
  if (prices.sonnet === undefined || (prices.savant === undefined && from === undefined)) throw new UsageError("course run needs all five price flags (with --from D the two Sonnet prices), so the cap can be checked before each call");
  // The call caps hold the worst case with as many chapters a book as the bound allows; the dollar caps bind first.
  // The ledger's limits count every call in the ledger, so the call caps are the calls so far and the worst case of those left.
  const bound = planTotals(coursePlan(course, { ...options, progress, ...counted, atLeastChapters: maxChapters }), prices, course);
  const savantCalls = soFar.savant.calls + bound.savant.worstCalls;
  const sonnetCalls = soFar.sonnet.calls + bound.sonnet.worstCalls;
  for (const line of formatCoursePlan(plan, prices, course, { maxUsd, sonnetNotionalUsd, maxChapters, savantCalls, sonnetCalls, soFar })) deps.print(line);
  const savantWorst = totals.savant.worstUsd ?? 0;
  const sonnetWorst = totals.sonnet.worstUsd ?? 0;
  if (soFar.savant.usd + savantWorst > maxUsd) {
    deps.print("lara-bok: Savant's worst case, $" + savantWorst.toFixed(4) + " for the calls left plus $" + soFar.savant.usd.toFixed(4) + " this course has spent, is over the cap of $" + maxUsd.toFixed(2) + " (--yes-spend-up-to). Nothing was sent.");
    return 1;
  }
  if (soFar.sonnet.usd + sonnetWorst > sonnetNotionalUsd) {
    deps.print("lara-bok: Sonnet's notional worst case, $" + sonnetWorst.toFixed(4) + " for the calls left plus $" + soFar.sonnet.usd.toFixed(4) + " so far, is over the cap of $" + sonnetNotionalUsd.toFixed(2) + " (--sonnet-notional-cap). Nothing was sent.");
    return 1;
  }
  if (deps.makeCourseModels === undefined) throw new Error("this build makes no course models");
  const sonnetModel = f["sonnet-model"] ?? "sonnet";
  if (sonnetModel !== "sonnet" && sonnetModel !== "opus" && sonnetModel !== "haiku") throw new UsageError("--sonnet-model must be sonnet, opus or haiku");
  const callTimeoutSeconds = f["call-timeout-seconds"] !== undefined ? whole(f["call-timeout-seconds"], "--call-timeout-seconds") : DEFAULT_CALL_TIMEOUT_SECONDS;
  if (callTimeoutSeconds < 1) throw new UsageError("--call-timeout-seconds must be at least 1");
  const made = deps.makeCourseModels({ sonnet: sonnetModel, callTimeoutMs: callTimeoutSeconds * 1000 });
  const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
  const ledger = deps.ledger(files.ledger);
  const sonnetLedger = deps.ledger(files.sonnetLedger);
  // With --from D no Savant call is made; its limit still wraps it, at no price.
  const savantPrices = prices.savant ?? { input: 0, cachedInput: 0, output: 0 };
  const sonnetPrices = prices.sonnet;
  const limit = (model: Model, on: typeof ledger, cap: { calls: number; usd: number }, input: number, output: number): Model => withLimits(model, {
    ledger: on, now: deps.now, maxCalls: cap.calls, maxCostUsd: cap.usd, estimateCostUsd: (r: Request) => costAt(r, input, output),
    onLedgerError: () => deps.print("lara-bok: could not write the ledger"),
  });
  let result: CourseResult;
  try {
    result = await runCourse({
      dir, course, store: deps.store, maxChapters,
      // The retries sit outside the limits, so each attempt is capped and written to the ledger.
      savant: retryUnreachable(limit(made.savant, ledger, { calls: savantCalls, usd: maxUsd }, savantPrices.input, savantPrices.output), {
        retries: DEFAULT_RETRIES, pauseMs: DEFAULT_RETRY_PAUSE_MS, sleep,
        onRetry: (failed, of) => deps.print("lara-bok: a Savant call could not reach the endpoint (attempt " + failed + " of " + of + "); trying again in " + DEFAULT_RETRY_PAUSE_MS / 1000 + " seconds."),
      }),
      sonnet: limit(made.sonnet, sonnetLedger, { calls: sonnetCalls, usd: sonnetNotionalUsd }, sonnetPrices.input, sonnetPrices.output),
      estimateSavantUsd: (r) => costAt(r, savantPrices.input, savantPrices.output),
      estimateSonnetUsd: (r) => costAt(r, sonnetPrices.input, sonnetPrices.output),
      retryLost: f["retry-lost"] === true,
      onLost: (lost) => recordLost(deps, ledger, lost, "lara-bok:course"),
      onStage: (line) => deps.print(line),
      ...(from !== undefined ? { from } : {}),
      ...(repair ? { repairStatements: true } : {}),
      ...options,
    });
  } catch (e) {
    if (!(e instanceof OutlineRefused)) throw e;
    await printSpend(deps, "Savant, this course so far", files.ledger);
    deps.print(e.message);
    return 1;
  }
  const g = result.courseGraph;
  deps.print("Wrote " + g.concepts.length + " concepts, " + g.edges.length + " links, " + g.problems.length + " problems, " + g.lessons.length + " units and " + result.games.games.length + " games into " + dir + ".");
  if (result.held.length > 0) deps.print(result.held.length + " held for a person: see " + join(dir, "held.json") + ".");
  for (const line of heldSummary(result.held)) deps.print("  " + line);
  await printSpend(deps, "Savant, this course so far (real dollars)", files.ledger);
  await printSpend(deps, "Sonnet, this course so far (notional dollars)", files.sonnetLedger);
  if (result.stopped.length > 0) {
    deps.print(result.stopped.length + " book" + (result.stopped.length === 1 ? "" : "s") + " stopped on a Savant call that could not reach the endpoint after " + (DEFAULT_RETRIES + 1) + " attempts: "
      + result.stopped.map((s) => s.title).join(", ") + ". Their finished answers are kept; the course above is without them. Run again with --retry-lost to ask those calls again.");
    return 1;
  }
  return 0;
}

/**
 * Stages C to E counted from what the course folder already holds. When no book has a call of
 * stages A and B left (or with --from D), by a dry run of the run itself over every call log it
 * reads (dryRunCourse): the exact windows it would ask. Otherwise estimated: the join from
 * library.json, with the books whose chapters stage B still works on counted as new; the sets'
 * batches and the curriculum from merged.json when it holds every book; and the worst case of
 * every later stage in full, as the new concepts may change them all.
 */
async function countedStages(
  deps: CliDeps, dir: string, course: LoadedCourse, progress: ReadonlyMap<string, BookProgress>,
  o: { conceptsPerChapter?: number; maxRounds?: number; maxQuestions?: number; weeks?: number; maxChapters: number; retryLost: boolean; repairStatements: boolean }, from: "D" | undefined,
) {
  const files = courseFiles(dir);
  const settled = from === "D" || course.books.every((b) => progress.get(b.source.id)?.done === true);
  let dryRunFailed: string | undefined;
  if (settled) {
    try {
      const dryRun = await dryRunCourse({
        dir, course, store: deps.store, maxChapters: o.maxChapters, retryLost: o.retryLost, ...(from !== undefined ? { from } : {}), ...(o.repairStatements ? { repairStatements: true } : {}),
        ...(o.maxRounds !== undefined ? { maxRounds: o.maxRounds } : {}), ...(o.maxQuestions !== undefined ? { maxQuestions: o.maxQuestions } : {}), ...(o.weeks !== undefined ? { weeks: o.weeks } : {}),
      });
      return { dryRun, ...(from !== undefined ? { from } : {}), ...(dryRun.statements !== undefined ? { statements: { owed: dryRun.statements, exact: true } } : {}) };
    } catch (e) {
      dryRunFailed = e instanceof Error ? e.message : String(e);
    }
  }
  const library = await loadLibrary(deps.store, dir);
  const per = o.conceptsPerChapter ?? 8;
  const guess = (book: string): number => (progress.get(book)?.chapters ?? 10) * per;
  // A chapter stage B still works on brings concepts the join has not judged, though its books' pairs are judged.
  const changed = new Map<string, number>();
  for (const b of course.books) {
    const p = progress.get(b.source.id);
    const k = (p?.rework.left.worst ?? 0) > 0 || (p?.split.left.worst ?? 0) > 0 ? (p?.rework.chapters.length ?? 0) + (p?.split.chapters.length ?? 0) : 0;
    if (k > 0) changed.set(b.source.id, k * per);
  }
  const upstreamChanges = !settled;
  const join = from === undefined && library.books.length > 0 ? joinCount(library, course, guess, changed) : undefined;
  const merged = await readMerged(deps.store, files.merged);
  const covers = merged !== null && course.books.every((b) => merged.sources.some((s) => s.id === b.source.id));
  const stageD = merged !== null && (covers || from === "D")
    ? await stageDCount(deps.store, files.curriculumCalls, (await tidyFromLogs(deps.store, dir, merged)).graph, "the graph in merged.json", course.bookTracks ? { bookTracks: course.bookTracks } : {})
    : undefined;
  // The run tags the sets against merged.json's graph, so the plan's batches are the run's own when it holds every book.
  const sets = merged !== null && (covers || from === "D") && course.sets.length > 0
    ? await setsCount(deps.store, files.setsCalls, merged, course.sets, "the graph in merged.json", course.bookTracks ? { bookTracks: course.bookTracks } : {})
    : undefined;
  // The statement repair, guessed from the book graphs of the last run until stages A and B are done.
  const statements = o.repairStatements
    ? { owed: await Promise.all(course.books.map(async (b) => statementsGuess(b.source.id, await readMerged(deps.store, files.bookGraph(b.source.id))))), exact: false }
    : undefined;
  return {
    ...(statements !== undefined ? { statements } : {}),
    ...(join !== undefined ? { join } : {}), ...(stageD !== undefined ? { stageD } : {}), ...(sets !== undefined ? { sets } : {}), ...(from !== undefined ? { from } : {}),
    ...(upstreamChanges ? { upstreamChanges } : {}), ...(dryRunFailed !== undefined ? { dryRunFailed } : {}),
  };
}

/** course held: what held.json holds, why, and what a rerun would do; replays the call logs in memory, sends and writes nothing. */
async function heldCli(dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const files = courseFiles(dir);
  const text = await deps.store.read(files.held);
  let held: Held[];
  try {
    const v = JSON.parse(text ?? "null") as { held?: unknown } | null;
    if (v === null || !Array.isArray(v.held)) throw new Error("no list");
    held = v.held as Held[];
  } catch {
    deps.print("lara-bok: " + files.held + " is not there or does not read; run the course first. Nothing was sent.");
    return 1;
  }
  const course = await loadCourse(dir, { readText: deps.readText });
  const { maxRounds, maxQuestions } = planOptions(f);
  const report = await heldReport(deps.store, dir, course, held, { ...(maxRounds !== undefined ? { maxRounds } : {}), ...(maxQuestions !== undefined ? { maxQuestions } : {}) });
  for (const line of formatHeld(report, held, files.held)) deps.print(line);
  deps.print("Nothing was sent.");
  return 0;
}

/** course plan-curriculum: stage D from merged.json, read-only, every call with its tokens. */
async function planCurriculumCli(dir: string, f: Flags, deps: CliDeps): Promise<number> {
  const files = courseFiles(dir);
  const merged = await readMerged(deps.store, files.merged);
  if (merged === null) {
    deps.print("lara-bok: " + files.merged + " is not there or does not read; run the course to stage C first. Nothing was sent.");
    return 1;
  }
  const prices = pricesOf(f).sonnet;
  let bookTracks: ReadonlyMap<string, string> | undefined;
  try {
    bookTracks = (await loadCourse(dir, { readText: deps.readText })).bookTracks;
  } catch {
    bookTracks = undefined;
  }
  const d = await stageDCount(deps.store, files.curriculumCalls, (await tidyFromLogs(deps.store, dir, merged)).graph, files.merged, bookTracks ? { bookTracks } : {});
  for (const line of formatStageD(merged, d, prices)) deps.print(line);
  deps.print("Nothing was sent.");
  return 0;
}

/** Stage D in lines: the routes of the chapters, the concepts of each track, every call with its tokens, the totals. */
export function formatStageD(graph: Graph, d: Awaited<ReturnType<typeof stageDCount>>, prices?: { input: number; output: number }): string[] {
  const n = (x: number): string => x.toLocaleString("en-US");
  const titles = new Map(graph.sources.map((s) => [s.id, s.title]));
  const lines = ["Stage D from " + d.from + ": " + n(d.concepts) + " concepts, " + n(graph.edges.filter((e) => e.kind === "prereq").length) + " prerequisite links.", "Where each chapter goes (by rule, no call):"];
  for (const r of d.layout.routed.chapters) lines.push("  " + (titles.get(r.source) ?? r.source) + " / " + (r.chapter ?? "(no chapter)") + " -> " + (r.track ?? "held") + ": " + r.why);
  lines.push("Concepts per track:");
  for (const [t, ids] of d.layout.byTrack) lines.push("  " + t + ": " + n(ids.length) + " concepts in " + d.layout.parts.filter((p) => p.track === t).length + " part(s)");
  lines.push("Held by rule: " + d.held + (d.held > 0 ? " (" + d.layout.held.slice(0, 5).map((h) => h.concept + ": " + h.reason).join("; ") + (d.held > 5 ? "; ..." : "") + ")" : ""));
  const all = partTokens(d.layout);
  lines.push("Calls (one per part; tokens at 4 characters a token, output guessed):");
  for (const p of all) lines.push("  " + p.track + " part " + p.part + " of " + p.parts + ": " + p.concepts + " concepts, about " + n(p.inputTokens) + " tokens in, " + n(p.outputTokens) + " out");
  const tin = all.reduce((k, p) => k + p.inputTokens, 0);
  const tout = all.reduce((k, p) => k + p.outputTokens, 0);
  const usd = (i: number, o: number): string => (prices === undefined ? "unknown (no prices given)" : "$" + ((i * prices.input + o * prices.output) / 1_000_000).toFixed(4));
  lines.push("Total: " + all.length + " calls, about " + n(tin) + " tokens in and " + n(tout) + " out; " + usd(tin, tout) + (prices !== undefined ? " at $" + prices.input + "/M in and $" + prices.output + "/M out" : "")
    + ". Worst case, every part asked twice: " + all.length * 2 + " calls, " + usd(2 * tin + tout + 300 * all.length, 2 * tout) + ".");
  lines.push("Already answered in the call log: " + d.answered + " of " + d.parts + "; a run asks " + d.left.length + ".");
  return lines;
}
