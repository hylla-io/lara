/**
 * A lock file shared by every process that uses one data folder. Made by an exclusive create, so of two
 * programs that try at once exactly one gets it; the other waits. The file holds the holder's pid and the
 * time it was taken; one older than the stale bound is taken to belong to a program that died, and is
 * broken. Clock, sleep and pid are injected, so tests run two holders in one process with no real clock.
 */
import { link, open, readFile, rename, unlink } from "node:fs/promises";
import type { Clock } from "./edges.ts";

export interface LockOptions {
  readonly clock: Clock;
  /** Waits between tries while another holder has the lock. */
  readonly sleep: (ms: number) => Promise<void>;
  /** Written into the file so a person can see who holds it. */
  readonly pid: number;
  /** A lock older than this, by `clock`, is broken. */
  readonly staleMs: number;
  /** Time between tries. */
  readonly pollMs?: number;
}

interface Holder {
  readonly pid: number;
  readonly at: string;
  readonly token: string;
}

const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : undefined;

function parseHolder(text: string): Holder | undefined {
  try {
    const h = JSON.parse(text) as Partial<Holder>;
    if (typeof h.pid === "number" && typeof h.at === "string" && typeof h.token === "string" && !Number.isNaN(Date.parse(h.at))) return h as Holder;
  } catch {
    // Not written in full yet, or damaged.
  }
  return undefined;
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Takes the lock at `path` and resolves a release function, which removes the file only while it is still
 * this holder's. Throws for a folder that cannot hold the file; waits, however long, while another holder
 * has it and it is not stale.
 */
export async function acquireLock(path: string, options: LockOptions): Promise<() => Promise<void>> {
  const pollMs = options.pollMs ?? 50;
  /** A file that cannot be read as a holder: when this process first saw it so, by the clock. */
  let unreadableSince: { readonly text: string; readonly at: number } | undefined;
  for (;;) {
    const token = crypto.randomUUID();
    const holder: Holder = { pid: options.pid, at: options.clock().toISOString(), token };
    try {
      const handle = await open(path, "wx", 0o600);
      try {
        await handle.writeFile(JSON.stringify(holder));
      } finally {
        await handle.close();
      }
      return async () => {
        // Only our own file goes: after a stale break another holder's may sit here now.
        const now = await readText(path).catch(() => undefined);
        if (now !== undefined && parseHolder(now)?.token === token) await unlink(path).catch(() => {});
      };
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
    const text = await readText(path);
    if (text === undefined) continue;
    const seen = parseHolder(text);
    const now = options.clock().getTime();
    let stale: boolean;
    if (seen) {
      unreadableSince = undefined;
      stale = now - Date.parse(seen.at) > options.staleMs;
    } else {
      // A holder writes its line right after the create; one that stays unreadable died between the two.
      if (unreadableSince?.text !== text) unreadableSince = { text, at: now };
      stale = now - unreadableSince.at > options.staleMs;
    }
    if (stale) {
      await breakStale(path, text);
      unreadableSince = undefined;
      continue;
    }
    await options.sleep(pollMs);
  }
}

/**
 * Moves a stale lock aside by rename, which only one breaker can do to one file. If what moved is not the
 * stale file that was read (a new holder took the lock in between), it is put back.
 */
async function breakStale(path: string, staleText: string): Promise<void> {
  const aside = `${path}.stale-${crypto.randomUUID()}`;
  try {
    await rename(path, aside);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  const moved = await readText(aside);
  if (moved !== undefined && moved !== staleText) {
    await link(aside, path).catch(() => {});
  }
  await unlink(aside).catch(() => {});
}

/** Runs fn while holding the lock; the lock is released in finally, whatever fn does. */
export async function withLock<T>(path: string, options: LockOptions, fn: () => Promise<T>): Promise<T> {
  const release = await acquireLock(path, options);
  try {
    return await fn();
  } finally {
    await release();
  }
}

/** The real edges for a lock: the system clock, a timer, and this process's id. */
export function systemLockEdges(): Pick<LockOptions, "sleep" | "pid"> {
  return { sleep: (ms) => Bun.sleep(ms), pid: process.pid };
}
