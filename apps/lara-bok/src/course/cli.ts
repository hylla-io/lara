import { join } from "node:path";
import { type Model, type Request, withLimits } from "uttag";
import { type CliDeps, type Flags, amount, need, printSpend, recordLost, UsageError, whole } from "../cli-common.ts";
import { type CourseResult, courseFiles, loadCourse, runCourse } from "./course.ts";
import { type CoursePrices, coursePlan, formatCoursePlan, planTotals } from "./plan.ts";

export const COURSE_USAGE = [
  "  lara-bok course plan --library <course folder> [--savant-usd-in <per million> --savant-usd-cached-in <per million> --savant-usd-out <per million>]",
  "      [--sonnet-usd-in <per million> --sonnet-usd-out <per million>] [--max-rounds <n>] [--max-questions <n>] [--weeks <n>] [--concepts-per-chapter <n>]",
  "      Lists every call the course run would make, per stage and model, with token and cost guesses and the caps. Sends nothing.",
  "  lara-bok course run --library <course folder> --yes-spend-up-to <usd> [all five price flags] [--sonnet-model sonnet|opus|haiku] [--retry-lost]",
  "      Runs stages A to E. Savant's key is read from SUBQ_API_KEY at call time; Sonnet is the stripped Claude Code harness.",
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
  const plan = coursePlan(course, options);
  const totals = planTotals(plan, prices, course);
  if (sub === "plan") {
    for (const line of formatCoursePlan(plan, prices, course)) deps.print(line);
    deps.print("Nothing was sent.");
    return 0;
  }
  const maxUsd = amount(need(f["yes-spend-up-to"], "--yes-spend-up-to"), "--yes-spend-up-to");
  if (prices.savant === undefined || prices.sonnet === undefined) throw new UsageError("course run needs all five price flags, so the cap can be checked before each call");
  for (const line of formatCoursePlan(plan, prices, course, { maxUsd })) deps.print(line);
  if (totals.usd !== undefined && totals.usd > maxUsd) {
    deps.print("lara-bok: the expected cost, $" + totals.usd.toFixed(4) + ", is over the cap of $" + maxUsd.toFixed(2) + ". Nothing was sent.");
    return 1;
  }
  if (deps.makeCourseModels === undefined) throw new Error("this build makes no course models");
  const sonnetModel = f["sonnet-model"] ?? "sonnet";
  if (sonnetModel !== "sonnet" && sonnetModel !== "opus" && sonnetModel !== "haiku") throw new UsageError("--sonnet-model must be sonnet, opus or haiku");
  const made = deps.makeCourseModels({ sonnet: sonnetModel });
  const files = courseFiles(dir);
  const ledger = deps.ledger(files.ledger);
  const savantPrices = prices.savant;
  const sonnetPrices = prices.sonnet;
  const limit = (model: Model, input: number, output: number): Model => withLimits(model, {
    ledger, now: deps.now, maxCalls: totals.worstCalls, maxCostUsd: maxUsd, estimateCostUsd: (r: Request) => costAt(r, input, output),
    onLedgerError: () => deps.print("lara-bok: could not write the ledger"),
  });
  const result: CourseResult = await runCourse({
    dir, course, store: deps.store,
    savant: limit(made.savant, savantPrices.input, savantPrices.output),
    sonnet: limit(made.sonnet, sonnetPrices.input, sonnetPrices.output),
    estimateSavantUsd: (r) => costAt(r, savantPrices.input, savantPrices.output),
    estimateSonnetUsd: (r) => costAt(r, sonnetPrices.input, sonnetPrices.output),
    retryLost: f["retry-lost"] === true,
    onLost: (lost) => recordLost(deps, ledger, lost, "lara-bok:course"),
    onStage: (line) => deps.print(line),
    ...options,
  });
  const g = result.courseGraph;
  deps.print("Wrote " + g.concepts.length + " concepts, " + g.edges.length + " links, " + g.problems.length + " problems, " + g.lessons.length + " units and " + result.games.games.length + " games into " + dir + ".");
  if (result.held.length > 0) deps.print(result.held.length + " held for a person: see " + join(dir, "held.json") + ".");
  await printSpend(deps, "This course run, all stages so far", files.ledger);
  return 0;
}
