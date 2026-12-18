import { join } from "node:path";
import { type Model, type Request, withLimits } from "uttag";
import { type CliDeps, type Flags, amount, need, printSpend, recordLost, spendOf, UsageError, whole } from "../cli-common.ts";
import { DEFAULT_RETRIES, DEFAULT_RETRY_PAUSE_MS, retryUnreachable } from "../retry.ts";
import { type CourseResult, courseFiles, loadCourse, runCourse } from "./course.ts";
import { DEFAULT_MAX_CHAPTERS, OutlineRefused } from "./outline.ts";
import { type CoursePrices, coursePlan, DEFAULT_SONNET_NOTIONAL_CAP, formatCoursePlan, planTotals, type SpentSoFar } from "./plan.ts";
import { heldSummary } from "./pieces.ts";
import { courseProgress } from "./progress.ts";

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

/** The course commands; resolves the exit code like runCli. */
export async function runCourseCli(args: readonly string[], f: Flags, deps: CliDeps): Promise<number> {
  const [sub, ...rest] = args;
  if (rest.length > 0 || (sub !== "plan" && sub !== "run")) throw new UsageError("give a course command: plan or run");
  const dir = need(f.library, "--library");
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
  const plan = coursePlan(course, { ...options, progress });
  const totals = planTotals(plan, prices, course);
  const files = courseFiles(dir);
  const soFar: SpentSoFar = { savant: spendOf(await deps.ledger(files.ledger).entries()), sonnet: spendOf(await deps.ledger(files.sonnetLedger).entries()) };
  if (sub === "plan") {
    for (const line of formatCoursePlan(plan, prices, course, { sonnetNotionalUsd, maxChapters, soFar })) deps.print(line);
    deps.print("Nothing was sent.");
    return 0;
  }
  const maxUsd = amount(need(f["yes-spend-up-to"], "--yes-spend-up-to"), "--yes-spend-up-to");
  if (prices.savant === undefined || prices.sonnet === undefined) throw new UsageError("course run needs all five price flags, so the cap can be checked before each call");
  // The call caps hold the worst case with as many chapters a book as the bound allows; the dollar caps bind first.
  // The ledger's limits count every call in the ledger, so the call caps are the calls so far and the worst case of those left.
  const bound = planTotals(coursePlan(course, { ...options, progress, atLeastChapters: maxChapters }), prices, course);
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
  const savantPrices = prices.savant;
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
