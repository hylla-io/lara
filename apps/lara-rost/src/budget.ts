/**
 * A spending cap for paid speakers, per day. Each paid call is priced first and refused when it would take
 * today's spending past the cap; each call that is made is written to a ledger file, one JSON line each.
 * Today's spending is read back from the ledger at start, from every run, so a restart does not reset the cap.
 * A day is the local calendar day of the injected clock.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Clock } from "./edges.ts";
import type { PaidSpeaker } from "./types.ts";

export const DEFAULT_CAP_USD = 1;

export interface LedgerEntry {
  readonly at: string;
  readonly run: string;
  readonly speaker: string;
  readonly voice: string;
  readonly characters: number;
  readonly usd: number;
}

export class CapError extends Error {
  constructor(readonly spentUsd: number, readonly askedUsd: number, readonly capUsd: number) {
    super(
      `lara-rost: refused before the call: today's spending is $${spentUsd.toFixed(4)} of the $${capUsd.toFixed(2)} daily cap and this needs about $${askedUsd.toFixed(4)}`,
    );
  }
}

export interface SpendingCapOptions {
  readonly ledgerPath: string;
  /** Written on each entry, so a person can tell runs apart; it does not change what counts. */
  readonly runId: string;
  /** Dollars per day. */
  readonly capUsd?: number;
  readonly clock: Clock;
  /**
   * Told when a paid call succeeded but its ledger line could not be written. The clip is still returned
   * (so it is cached and not paid for again) and its cost still counts for today.
   */
  readonly onLedgerFault?: (error: Error) => void;
}

export interface SpendingCap {
  /** Dollars per day. */
  readonly capUsd: number;
  /** Spent today, by every run in the ledger and calls still in flight. */
  spentUsd(): number;
  /** Ledger writes that failed after a paid call, oldest first. */
  faults(): readonly string[];
  guard(speaker: PaidSpeaker): PaidSpeaker;
}

/** The local calendar day of a moment, such as "2026-12-18". */
export function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export async function readLedger(path: string): Promise<LedgerEntry[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  const entries: LedgerEntry[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const e = JSON.parse(line) as Partial<LedgerEntry>;
      if (typeof e.at === "string" && typeof e.usd === "number" && Number.isFinite(e.usd)) entries.push(e as LedgerEntry);
    } catch {
      // A line cut short by a crash is skipped; the lines around it still count.
    }
  }
  return entries;
}

export async function createSpendingCap(options: SpendingCapOptions): Promise<SpendingCap> {
  const capUsd = options.capUsd ?? DEFAULT_CAP_USD;
  if (!(capUsd >= 0)) throw new Error("lara-rost: the cap must be zero or more dollars");
  // Spending per day: what the ledger holds from every run, plus what this process adds.
  const byDay = new Map<string, number>();
  const add = (day: string, usd: number) => byDay.set(day, (byDay.get(day) ?? 0) + usd);
  for (const e of await readLedger(options.ledgerPath)) {
    const at = new Date(e.at);
    if (!Number.isNaN(at.getTime())) add(dayOf(at), e.usd);
  }
  const faults: string[] = [];
  const today = () => dayOf(options.clock());
  return {
    capUsd,
    spentUsd: () => byDay.get(today()) ?? 0,
    faults: () => faults,
    guard(inner) {
      return {
        id: inner.id,
        formats: inner.formats,
        estimateUsd: (request) => inner.estimateUsd(request),
        async speak(request) {
          const usd = inner.estimateUsd(request);
          const day = today();
          const spent = byDay.get(day) ?? 0;
          if (spent + usd > capUsd) throw new CapError(spent, usd, capUsd);
          // Held before the await, so calls made at once cannot pass the cap together.
          add(day, usd);
          let clip;
          try {
            clip = await inner.speak(request);
          } catch (error) {
            // A refused request: whether a provider bills a failure is unknown, so only the hold is lifted.
            add(day, -usd);
            throw error;
          }
          // Paid from here on: the cost stays counted whatever happens to the ledger line.
          const entry: LedgerEntry = {
            at: options.clock().toISOString(),
            run: options.runId,
            speaker: inner.id,
            voice: request.voice,
            characters: request.text.length,
            usd,
          };
          try {
            await mkdir(dirname(options.ledgerPath), { recursive: true, mode: 0o700 });
            await appendFile(options.ledgerPath, JSON.stringify(entry) + "\n", { mode: 0o600 });
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            const fault = new Error(`lara-rost: a paid call of $${usd.toFixed(4)} was made but the ledger could not be written: ${reason}`);
            faults.push(fault.message);
            options.onLedgerFault?.(fault);
          }
          return clip;
        },
      };
    },
  };
}
