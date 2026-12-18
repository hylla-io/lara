/**
 * The run: every item read by every contestant, under a hard spending cap.
 *
 * Paying twice is prevented by an intent line, written and synced before every paid call
 * (model calls and Mathpix alike), and a ledger entry written after it. On resume, a task with
 * no result line whose tag has an intent or a ledger entry is "possibly paid, result lost": it
 * is reported, written as a "lost" result, and not sent again unless retryLost is set. Each
 * intent no ledger entry settles counts at its estimate against the cap, for good.
 */
import { read, READ_MAX_CALLS, type StyleSheet } from "blicka";
import { isModelError, type Ledger, type LedgerEntry, type Model, withLimits } from "uttag";
import { checkContestants, type Contestant } from "./contestants.ts";
import { type IntentLine, type IntentStore, settles, unsettled, unsettledUsd } from "./intents.ts";
import { type Condition, latestResults, type ResultLine, type ResultStore, resultKey } from "./results.ts";
import { opaqueId, shuffled } from "./seed.ts";
import type { TestItem } from "./testset.ts";

export const DEFAULT_CAP_USD = 10;

export interface RunOptions {
  readonly items: readonly TestItem[];
  readonly contestants: readonly Contestant[];
  /** With a style sheet, a second condition runs: the blicka contestants again, given the sheet. */
  readonly style?: StyleSheet;
  /** Total spend across the whole ledger, this run and earlier ones. */
  readonly capUsd?: number;
  readonly seed: number;
  /** Every call is recorded here; it persists across runs so the cap holds across them. */
  readonly ledger: Ledger;
  /** Every paid call is announced here, on disk, before it is sent. */
  readonly intents: IntentStore;
  /** Send again a task found possibly paid with its result lost. Off by default. */
  readonly retryLost?: boolean;
  /** Told of each task found possibly paid with its result lost, by opaque id only. */
  readonly onLost?: (event: { readonly task: string; readonly possiblyPaidUsd: number }) => void;
  readonly onLedgerError: (error: unknown) => void;
  readonly results: ResultStore;
  /** Milliseconds; the time taken is measured with it. */
  readonly now: () => number;
  /** Told after each task, by opaque id only. */
  readonly onProgress?: (event: { readonly done: number; readonly total: number; readonly task: string }) => void;
}

export interface RunSummary {
  readonly status: "done" | "cap-reached";
  readonly total: number;
  readonly ran: number;
  readonly skipped: number;
  readonly failed: number;
  /** Tasks found possibly paid with their result lost, in this run. */
  readonly lost: number;
  /** The ledger total plus the estimates of calls that may have been paid. */
  readonly spentUsd: number;
}

/** An intent could not be written: the run stops before the call, so nothing is paid unannounced. */
export class IntentError extends Error {
  constructor() {
    super("lastest: an intent line could not be written, so a stop could make a call be paid twice; stopping");
    this.name = "IntentError";
  }
}

interface Task {
  readonly condition: Condition;
  readonly contestant: Contestant;
  readonly item: TestItem;
  readonly opaque: string;
  readonly key: string;
  readonly tag: string;
}

const counted = settles;
const costOf = (e: LedgerEntry): number => e.costUsd ?? e.costEstimateUsd ?? 0;

/** The ledger total that the cap is held against: reported costs, else estimates. */
export function spentUsd(entries: readonly LedgerEntry[]): number {
  return entries.filter(counted).reduce((n, e) => n + costOf(e), 0);
}

/** The tasks in run order: the plain condition first, each condition shuffled by the seed. */
export function planTasks(options: Pick<RunOptions, "items" | "contestants" | "seed"> & { readonly withStyle: boolean }): Task[] {
  const conditions: Condition[] = options.withStyle ? ["plain", "style"] : ["plain"];
  return conditions.flatMap((condition, n) => {
    const tasks: Task[] = [];
    for (const item of options.items) {
      const opaque = opaqueId({ seed: options.seed, itemId: item.id });
      for (const contestant of options.contestants) {
        if (condition === "style" && contestant.kind === "direct") continue;
        tasks.push({
          condition,
          contestant,
          item,
          opaque,
          key: resultKey({ condition, contestant: contestant.name, itemId: item.id }),
          tag: `lastest|${condition}|${contestant.name}|${opaque}`,
        });
      }
    }
    return shuffled(tasks, options.seed + n);
  });
}

function errorName(error: unknown): string {
  if (error instanceof Error) {
    const kind = (error as { kind?: unknown }).kind;
    return typeof kind === "string" ? `${error.name}:${kind}` : error.name;
  }
  return "unknown";
}

/** Writes the intent, then hands the call on; a call is never sent unannounced. */
async function announce(intents: IntentStore, line: IntentLine): Promise<void> {
  try {
    await intents.append(line);
  } catch {
    throw new IntentError();
  }
}

/** A model that announces each call before it is sent. It sits inside uttag's limits, so a refused call announces nothing. */
function announcing(model: Model, intents: IntentStore, intentFor: (tag: string | undefined) => IntentLine): Model {
  return {
    ...(model.id !== undefined ? { id: model.id } : {}),
    ...(model.maxRequests ? { maxRequests: model.maxRequests.bind(model) } : {}),
    async complete(request) {
      await announce(intents, intentFor(request.tag));
      return model.complete(request);
    },
  };
}

/** Calls a task may make: a blicka read may repair once. */
const callsOf = (c: Contestant): number => (c.kind === "blicka" ? READ_MAX_CALLS : 1);

/**
 * Runs every task not yet in the results. Before each task the spend so far (the ledger, plus
 * every unsettled intent at its estimate) plus the estimate of every call the task may make
 * must stay within the cap; model calls are also wrapped in uttag's limits with the cap less
 * the unsettled estimates. Contestants receive the image only.
 */
export async function run(options: RunOptions): Promise<RunSummary> {
  const cap = options.capUsd ?? DEFAULT_CAP_USD;
  if (!(Number.isFinite(cap) && cap > 0)) throw new Error("lastest: the cap must be a number above 0");
  const problems = checkContestants(options.contestants);
  if (problems.length > 0) throw new Error(`lastest: ${problems.join("; ")}`);
  const tasks = planTasks({ ...options, withStyle: options.style !== undefined });
  const byTag = new Map(tasks.map((t) => [t.tag, t]));
  const latest = latestResults(await options.results.lines());
  const isDone = (key: string): boolean => {
    const line = latest.get(key);
    return line !== undefined && !(options.retryLost === true && line.outcome === "lost");
  };
  const intentOf = (task: Task, at: number): IntentLine => ({
    v: 1, key: task.key, tag: task.tag, condition: task.condition, contestant: task.contestant.name, itemId: task.item.id,
    estimateUsd: task.contestant.estimateUsdPerPage, at,
  });
  const intentFor = (tag: string | undefined): IntentLine => {
    const task = tag !== undefined ? byTag.get(tag) : undefined;
    if (!task) throw new IntentError();
    return intentOf(task, options.now());
  };
  const startUnsettled = unsettledUsd(await options.intents.lines(), await options.ledger.entries());
  const models = new Map<string, Model>();
  const modelFor = (c: Contestant & { kind: "blicka" }): Model => {
    let m = models.get(c.name);
    if (!m) {
      m = withLimits(announcing(c.makeModel(), options.intents, intentFor), {
        ledger: options.ledger,
        onLedgerError: options.onLedgerError,
        now: options.now,
        maxCostUsd: Math.max(0, cap - startUnsettled),
        estimateCostUsd: () => c.estimateUsdPerPage,
      });
      models.set(c.name, m);
    }
    return m;
  };
  let ran = 0;
  let skipped = 0;
  let failed = 0;
  let lost = 0;
  const spent = async (): Promise<number> => {
    const entries = await options.ledger.entries();
    return spentUsd(entries) + unsettledUsd(await options.intents.lines(), entries);
  };
  const summary = async (status: RunSummary["status"]): Promise<RunSummary> => ({
    status,
    total: tasks.length,
    ran,
    skipped,
    failed,
    lost,
    spentUsd: await spent(),
  });

  for (const [n, task] of tasks.entries()) {
    const label = `${task.condition} ${task.contestant.name} ${task.opaque}`;
    const progress = (): void => options.onProgress?.({ done: n + 1, total: tasks.length, task: label });
    if (isDone(task.key)) {
      skipped++;
      progress();
      continue;
    }
    const entries = await options.ledger.entries();
    const intents = await options.intents.lines();
    const paidBefore = entries.filter((e) => e.tag === task.tag && counted(e));
    const open = unsettled(intents, entries).get(task.tag);
    const base = { v: 1 as const, key: task.key, condition: task.condition, contestant: task.contestant.name, itemId: task.item.id, opaqueId: task.opaque };
    const retrying = latest.get(task.key)?.outcome === "lost";
    if (!retrying && (paidBefore.length > 0 || open !== undefined)) {
      // A call was announced or paid in a run that stopped before writing the line.
      const paid = totals(paidBefore);
      const possiblyPaidUsd = paid.costUsd + (open?.estimateUsd ?? 0);
      const at = paidBefore[0]?.at ?? intents.find((i) => i.tag === task.tag)?.at ?? options.now();
      options.onLost?.({ task: label, possiblyPaidUsd });
      lost++;
      if (options.retryLost !== true) {
        await options.results.append({ ...base, at, ms: 0, outcome: "lost", ...paid, costUsd: possiblyPaidUsd, costKnown: paid.costKnown && open === undefined });
        failed++;
        progress();
        continue;
      }
    }
    if (spentUsd(entries) + unsettledUsd(intents, entries) + task.contestant.estimateUsdPerPage * callsOf(task.contestant) > cap) {
      return summary("cap-reached");
    }

    const image = task.item.image;
    const at = options.now();
    let line: ResultLine;
    try {
      if (task.contestant.kind === "blicka") {
        const reading = await read(
          { kind: "image", mediaType: image.mediaType, data: image.data },
          { model: modelFor(task.contestant), tag: task.tag, maxCalls: READ_MAX_CALLS, ...(task.condition === "style" && options.style ? { style: options.style } : {}) },
        );
        const ms = options.now() - at;
        line = { ...base, at, ms, outcome: "ok", blocks: reading.blocks, model: reading.model, ...(await paid(options.ledger, task.tag)) };
      } else {
        const c = task.contestant;
        await announce(options.intents, intentOf(task, options.now()));
        try {
          const reading = await c.read({ image: { mediaType: image.mediaType, data: image.data } });
          const ms = options.now() - at;
          await record(options, {
            at: options.now(), tag: task.tag, model: reading.model, inputTokens: reading.usage.inputTokens, outputTokens: reading.usage.outputTokens,
            ...(reading.usage.costUsd !== undefined ? { costUsd: reading.usage.costUsd } : { costEstimateUsd: c.estimateUsdPerPage }),
            outcome: "ok",
          });
          line = { ...base, at, ms, outcome: "ok", blocks: reading.blocks, model: reading.model, ...(await paid(options.ledger, task.tag)) };
        } catch (error) {
          await record(options, { at: options.now(), tag: task.tag, model: c.name, inputTokens: 0, outputTokens: 0, costEstimateUsd: c.estimateUsdPerPage, outcome: "error" });
          throw error;
        }
      }
    } catch (error) {
      if (error instanceof IntentError) throw error;
      if (isModelError(error, "refused-by-limits")) return summary("cap-reached");
      line = { ...base, at, ms: options.now() - at, outcome: "failed", error: errorName(error), ...(await paid(options.ledger, task.tag)) };
      failed++;
    }
    await options.results.append(line);
    ran++;
    progress();
  }
  return summary("done");
}

function totals(entries: readonly LedgerEntry[]): Pick<ResultLine, "inputTokens" | "outputTokens" | "costUsd" | "costKnown"> {
  return {
    inputTokens: entries.reduce((n, e) => n + e.inputTokens, 0),
    outputTokens: entries.reduce((n, e) => n + e.outputTokens, 0),
    costUsd: entries.reduce((n, e) => n + costOf(e), 0),
    costKnown: entries.every((e) => e.costUsd !== undefined),
  };
}

async function paid(ledger: Ledger, tag: string): Promise<ReturnType<typeof totals>> {
  return totals((await ledger.entries()).filter((e) => e.tag === tag && counted(e)));
}

async function record(options: Pick<RunOptions, "ledger" | "onLedgerError">, entry: LedgerEntry): Promise<void> {
  try {
    await options.ledger.record(entry);
  } catch (error) {
    options.onLedgerError(error);
  }
}
