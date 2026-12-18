/**
 * Intents: a line written and synced to disk before every paid call, so a run stopped in the
 * middle of a call still knows, on resume, that the call may have been paid.
 */
import type { LedgerEntry } from "uttag";
import type { Condition } from "./results.ts";

export interface IntentLine {
  readonly v: 1;
  /** The result key of the task: condition, contestant and item id. */
  readonly key: string;
  /** The ledger tag the call's entry will carry. */
  readonly tag: string;
  readonly condition: Condition;
  readonly contestant: string;
  readonly itemId: string;
  /** The cost guess for this call, held against the cap until a ledger entry settles it. */
  readonly estimateUsd: number;
  /** When the call was about to start, from the run's clock. */
  readonly at: number;
}

export interface IntentStore {
  lines(): Promise<readonly IntentLine[]>;
  /** Resolves only once the line is on disk; a call is sent only after that. */
  append(line: IntentLine): Promise<void>;
}

export function memoryIntents(initial: readonly IntentLine[] = []): IntentStore & { readonly all: IntentLine[] } {
  const all = [...initial];
  return {
    all,
    async lines() {
      return [...all];
    },
    async append(line) {
      all.push(line);
    },
  };
}

/** File access for jsonlIntents; tests pass a fake. */
export interface IntentFile {
  /** Appends and flushes the text to disk (fsync) before resolving. */
  appendSynced(path: string, text: string): Promise<void>;
  /** The text, or null when there is no file yet. */
  read(path: string): Promise<string | null>;
}

/** Intents as JSON lines. A line cut by a stop mid-write is left out: its call was never sent. */
export function jsonlIntents(options: { path: string; file: IntentFile }): IntentStore {
  return {
    async lines() {
      const text = await options.file.read(options.path);
      if (text === null) return [];
      const out: IntentLine[] = [];
      for (const line of text.split("\n")) {
        if (line.trim() === "") continue;
        try {
          out.push(JSON.parse(line) as IntentLine);
        } catch {
          // Cut mid-write: the call it announced was not sent, since sending waits for the sync.
        }
      }
      return out;
    },
    async append(line) {
      const text = await options.file.read(options.path);
      const prefix = text !== null && text !== "" && !text.endsWith("\n") ? "\n" : "";
      await options.file.appendSynced(options.path, `${prefix}${JSON.stringify(line)}\n`);
    },
  };
}

/** A ledger entry that stands for a call: every outcome but a refusal before sending. */
export const settles = (e: LedgerEntry): boolean => e.outcome !== "refused-by-limits";

export interface Unsettled {
  readonly tag: string;
  /** Intents with no ledger entry to settle them: calls that may have been paid. */
  readonly calls: number;
  /** Their estimates: counted against the cap. */
  readonly estimateUsd: number;
}

/**
 * Per tag, the intents that no ledger entry settles. Each call writes one intent and then one
 * ledger entry, so for a tag the newest intents beyond the count of its entries are the ones
 * whose call stopped before it was recorded. Pure.
 */
export function unsettled(intents: readonly IntentLine[], entries: readonly LedgerEntry[]): Map<string, Unsettled> {
  const recorded = new Map<string, number>();
  for (const e of entries) if (e.tag !== undefined && settles(e)) recorded.set(e.tag, (recorded.get(e.tag) ?? 0) + 1);
  const byTag = new Map<string, IntentLine[]>();
  for (const i of intents) byTag.set(i.tag, [...(byTag.get(i.tag) ?? []), i]);
  const out = new Map<string, Unsettled>();
  for (const [tag, list] of byTag) {
    const open = list.slice(Math.min(list.length, recorded.get(tag) ?? 0));
    if (open.length > 0) out.set(tag, { tag, calls: open.length, estimateUsd: open.reduce((n, i) => n + i.estimateUsd, 0) });
  }
  return out;
}

/** The estimates of every unsettled intent: spend the cap must assume was made. */
export function unsettledUsd(intents: readonly IntentLine[], entries: readonly LedgerEntry[]): number {
  let n = 0;
  for (const u of unsettled(intents, entries).values()) n += u.estimateUsd;
  return n;
}
