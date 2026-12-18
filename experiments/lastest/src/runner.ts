/** The run: every item read by every contestant, under a hard spending cap. */
import { read, type StyleSheet } from "blicka";
import { isModelError, type Ledger, type LedgerEntry, type Model, withLimits } from "uttag";
import { checkContestants, type Contestant } from "./contestants.ts";
import { type Condition, type ResultLine, type ResultStore, resultKey } from "./results.ts";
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
  readonly spentUsd: number;
}

interface Task {
  readonly condition: Condition;
  readonly contestant: Contestant;
  readonly item: TestItem;
  readonly opaque: string;
  readonly key: string;
  readonly tag: string;
}

const counted = (e: LedgerEntry): boolean => e.outcome !== "refused-by-limits";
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

/**
 * Runs every task not yet in the results. Before each call the ledger total plus the
 * contestant's estimate must stay within the cap; model calls are also wrapped in uttag's
 * limits with the same cap. Contestants receive the image only.
 */
export async function run(options: RunOptions): Promise<RunSummary> {
  const cap = options.capUsd ?? DEFAULT_CAP_USD;
  if (!(Number.isFinite(cap) && cap > 0)) throw new Error("lastest: the cap must be a number above 0");
  const problems = checkContestants(options.contestants);
  if (problems.length > 0) throw new Error(`lastest: ${problems.join("; ")}`);
  const tasks = planTasks({ ...options, withStyle: options.style !== undefined });
  const done = new Set((await options.results.lines()).map((l) => l.key));
  const models = new Map<string, Model>();
  const modelFor = (c: Contestant & { kind: "blicka" }): Model => {
    let m = models.get(c.name);
    if (!m) {
      m = withLimits(c.makeModel(), {
        ledger: options.ledger,
        onLedgerError: options.onLedgerError,
        now: options.now,
        maxCostUsd: cap,
        estimateCostUsd: () => c.estimateUsdPerPage,
      });
      models.set(c.name, m);
    }
    return m;
  };
  let ran = 0;
  let skipped = 0;
  let failed = 0;
  const summary = async (status: RunSummary["status"]): Promise<RunSummary> => ({
    status,
    total: tasks.length,
    ran,
    skipped,
    failed,
    spentUsd: spentUsd(await options.ledger.entries()),
  });

  for (const [n, task] of tasks.entries()) {
    const progress = (): void => options.onProgress?.({ done: n + 1, total: tasks.length, task: `${task.condition} ${task.contestant.name} ${task.opaque}` });
    if (done.has(task.key)) {
      skipped++;
      progress();
      continue;
    }
    const before = await options.ledger.entries();
    const paidBefore = before.filter((e) => e.tag === task.tag && counted(e));
    const base = { v: 1 as const, key: task.key, condition: task.condition, contestant: task.contestant.name, itemId: task.item.id, opaqueId: task.opaque };
    if (paidBefore.length > 0) {
      // Paid for in a run that stopped before writing the line; reading again would pay twice.
      await options.results.append({ ...base, at: paidBefore[0]!.at, ms: 0, outcome: "lost", ...totals(paidBefore) });
      failed++;
      progress();
      continue;
    }
    if (spentUsd(before) + task.contestant.estimateUsdPerPage > cap) return summary("cap-reached");

    const image = task.item.image;
    const at = options.now();
    let line: ResultLine;
    try {
      if (task.contestant.kind === "blicka") {
        const reading = await read(
          { kind: "image", mediaType: image.mediaType, data: image.data },
          { model: modelFor(task.contestant), tag: task.tag, ...(task.condition === "style" && options.style ? { style: options.style } : {}) },
        );
        const ms = options.now() - at;
        line = { ...base, at, ms, outcome: "ok", blocks: reading.blocks, model: reading.model, ...(await paid(options.ledger, task.tag)) };
      } else {
        const c = task.contestant;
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
