/**
 * A spending cap for paid speakers, per day, that holds across processes. Each paid call is priced first.
 * Under a lock file beside the ledger, today's spending is read again from the ledger, the call is refused
 * when it would pass the cap, and otherwise its line is written before the call is made, so a second
 * program reading the ledger sees it. A call that fails gets a release line, and stops counting. A day is
 * the local calendar day of the injected clock.
 */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Clock } from "./edges.ts";
import { type LockOptions, systemLockEdges, withLock } from "./lock.ts";
import type { PaidSpeaker } from "./types.ts";

/** The ledger lock is held only to read the ledger and write one line, so a holder this old has died. */
export const LEDGER_LOCK_STALE_MS = 15_000;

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
  /** Waits between tries for the ledger lock; a timer unless a test gives a fake. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Written into the lock file; this process's id unless a test gives one. */
  readonly pid?: number;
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

/** The ledger file's lock, beside it in the data folder. */
export const ledgerLockPath = (ledgerPath: string): string => `${ledgerPath}.lock`;

/**
 * Every call that counts, oldest first. A line is written before its call and carries an id; a call that
 * failed adds `{ "release": id }`, which takes its line back out. A line whose call never finished (its
 * program died) still counts, since the provider may have billed it.
 */
export async function readLedger(path: string): Promise<LedgerEntry[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return [];
  }
  const entries: { readonly entry: LedgerEntry; readonly id?: string }[] = [];
  const released = new Set<string>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const e = JSON.parse(line) as Partial<LedgerEntry> & { id?: unknown; release?: unknown };
      if (typeof e.release === "string") released.add(e.release);
      else if (typeof e.at === "string" && typeof e.usd === "number" && Number.isFinite(e.usd)) {
        const { id, release: _none, ...entry } = e;
        entries.push({ entry: entry as LedgerEntry, ...(typeof id === "string" ? { id } : {}) });
      }
    } catch {
      // A line cut short by a crash is skipped; the lines around it still count.
    }
  }
  return entries.filter((e) => e.id === undefined || !released.has(e.id)).map((e) => e.entry);
}

function totalsByDay(entries: readonly LedgerEntry[]): Map<string, number> {
  const byDay = new Map<string, number>();
  for (const e of entries) {
    const at = new Date(e.at);
    if (!Number.isNaN(at.getTime())) byDay.set(dayOf(at), (byDay.get(dayOf(at)) ?? 0) + e.usd);
  }
  return byDay;
}

export async function createSpendingCap(options: SpendingCapOptions): Promise<SpendingCap> {
  const capUsd = options.capUsd ?? DEFAULT_CAP_USD;
  if (!(capUsd >= 0)) throw new Error("lara-rost: the cap must be zero or more dollars");
  const edges = systemLockEdges();
  const lock: LockOptions = {
    clock: options.clock,
    sleep: options.sleep ?? edges.sleep,
    pid: options.pid ?? edges.pid,
    staleMs: LEDGER_LOCK_STALE_MS,
  };
  // Spending per day as last read from the ledger, which every run writes to.
  let ledgerByDay = totalsByDay(await readLedger(options.ledgerPath));
  // Calls of this process whose line could not be written: no other program can see them, this one still counts them.
  const unwritten = new Map<string, number>();
  const addUnwritten = (day: string, usd: number) => unwritten.set(day, (unwritten.get(day) ?? 0) + usd);
  const spentOn = (day: string) => (ledgerByDay.get(day) ?? 0) + (unwritten.get(day) ?? 0);
  const faults: string[] = [];
  const today = () => dayOf(options.clock());

  const append = async (line: object) => {
    await mkdir(dirname(options.ledgerPath), { recursive: true, mode: 0o700 });
    await appendFile(options.ledgerPath, JSON.stringify(line) + "\n", { mode: 0o600 });
  };

  /**
   * Under the lock: read the ledger again, refuse what would pass the cap, and write the call's line. When
   * the folder cannot hold a lock or a line at all, no program can record spending there, so this process
   * goes on by its own count and reports the fault once the call is paid.
   */
  const reserve = async (entry: LedgerEntry, id: string): Promise<{ readonly written: boolean; readonly reason?: string }> => {
    const day = dayOf(new Date(entry.at));
    const check = () => {
      const spent = spentOn(day);
      if (spent + entry.usd > capUsd) throw new CapError(spent, entry.usd, capUsd);
    };
    try {
      await mkdir(dirname(options.ledgerPath), { recursive: true, mode: 0o700 });
      return await withLock(ledgerLockPath(options.ledgerPath), lock, async () => {
        ledgerByDay = totalsByDay(await readLedger(options.ledgerPath));
        check();
        await append({ ...entry, id });
        ledgerByDay.set(day, (ledgerByDay.get(day) ?? 0) + entry.usd);
        return { written: true };
      });
    } catch (error) {
      if (error instanceof CapError) throw error;
      check();
      addUnwritten(day, entry.usd);
      return { written: false, reason: error instanceof Error ? error.message : String(error) };
    }
  };

  const release = async (entry: LedgerEntry, id: string, written: boolean) => {
    const day = dayOf(new Date(entry.at));
    if (!written) {
      addUnwritten(day, -entry.usd);
      return;
    }
    try {
      await withLock(ledgerLockPath(options.ledgerPath), lock, async () => {
        await append({ release: id });
        ledgerByDay = totalsByDay(await readLedger(options.ledgerPath));
      });
    } catch {
      // The line stays and keeps counting: more cautious than the truth, never less.
    }
  };

  return {
    capUsd,
    spentUsd: () => spentOn(today()),
    faults: () => faults,
    guard(inner) {
      return {
        id: inner.id,
        formats: inner.formats,
        estimateUsd: (request) => inner.estimateUsd(request),
        async speak(request) {
          const usd = inner.estimateUsd(request);
          const entry: LedgerEntry = {
            at: options.clock().toISOString(),
            run: options.runId,
            speaker: inner.id,
            voice: request.voice,
            characters: request.text.length,
            usd,
          };
          const id = crypto.randomUUID();
          // Counted before the await, in the ledger every program reads, so calls made at once cannot pass the cap together.
          const held = await reserve(entry, id);
          let clip;
          try {
            clip = await inner.speak(request);
          } catch (error) {
            // A refused request: whether a provider bills a failure is unknown, so only the hold is lifted.
            await release(entry, id, held.written);
            throw error;
          }
          if (!held.written) {
            const fault = new Error(`lara-rost: a paid call of $${usd.toFixed(4)} was made but the ledger could not be written: ${held.reason ?? "unknown"}`);
            faults.push(fault.message);
            options.onLedgerFault?.(fault);
          }
          return clip;
        },
      };
    },
  };
}
