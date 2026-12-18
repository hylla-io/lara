/**
 * Replay defence for signed requests, in two parts.
 *
 * The nonce memory: a nonce a device used within the window is a replay. Each device has its own
 * memory with its own cap, so one device that fills its memory is refused while the others go
 * on. A full memory refuses rather than forgets.
 *
 * The timestamp floor: the newest accepted timestamp of each device is kept in a file before the
 * request takes effect. After a start, a request is refused unless its timestamp is newer than
 * the floor read at start, so a request captured before a restart cannot be replayed after it:
 * it was accepted, so its timestamp is at or under that floor. A request with a timestamp in the
 * same second as the last one before the restart is refused too; the client signs again.
 */
import { isRecord, NONCE_MEMORY_SECONDS } from "lara-delat";

export type NonceVerdict = "fresh" | "replay" | "full";

export interface NonceMemory {
  /** Records the device's nonce at nowMs and says whether it was new. */
  remember(options: { device: string; nonce: string; nowMs: number }): NonceVerdict;
  /** Nonces held, across every device. */
  size(): number;
}

export const DEFAULT_NONCES_PER_DEVICE = 20_000;

export function createNonceMemory(options: { windowMs?: number; maxPerDevice?: number } = {}): NonceMemory {
  const windowMs = options.windowMs ?? NONCE_MEMORY_SECONDS * 1000;
  const maxPerDevice = options.maxPerDevice ?? DEFAULT_NONCES_PER_DEVICE;
  // Insertion order is time order while the clock moves forward, so expiry pops from the front.
  const byDevice = new Map<string, Map<string, number>>();
  const expire = (seen: Map<string, number>, nowMs: number): void => {
    for (const [k, t] of seen) {
      if (nowMs - t < windowMs) break;
      seen.delete(k);
    }
  };
  return {
    remember({ device, nonce, nowMs }) {
      let seen = byDevice.get(device);
      if (!seen) byDevice.set(device, (seen = new Map()));
      expire(seen, nowMs);
      if (seen.has(nonce)) return "replay";
      if (seen.size >= maxPerDevice) return "full";
      seen.set(nonce, nowMs);
      return "fresh";
    },
    size: () => {
      let n = 0;
      for (const seen of byDevice.values()) n += seen.size;
      return n;
    },
  };
}

/** The floor file's edge: read the whole text, or replace it whole. */
export interface FloorFiles {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export interface ReplayFloor {
  /** Whether a request of this device with this timestamp (epoch seconds) may be taken. */
  admits(options: { device: string; ts: number }): boolean;
  /** Records an accepted timestamp; resolves once it is in the file. */
  accept(options: { device: string; ts: number }): Promise<void>;
}

/** Reads the floors once; a file that does not read is an error, never an empty floor. */
export async function openReplayFloor(options: { files: FloorFiles }): Promise<ReplayFloor> {
  const text = await options.files.read();
  const atStart = new Map<string, number>();
  if (text !== null) {
    const value = JSON.parse(text) as unknown;
    if (!isRecord(value) || value.v !== 1 || !isRecord(value.newest)) throw new Error("the replay floor file is not a floor list");
    for (const [device, ts] of Object.entries(value.newest)) {
      if (typeof ts !== "number" || !Number.isSafeInteger(ts)) throw new Error("the replay floor file has a value it cannot read");
      atStart.set(device, ts);
    }
  }
  const newest = new Map(atStart);
  let queue: Promise<unknown> = Promise.resolve();
  return {
    admits: ({ device, ts }) => ts > (atStart.get(device) ?? -1),
    accept({ device, ts }) {
      const run = queue.then(async () => {
        if (ts <= (newest.get(device) ?? -1)) return;
        const next = new Map(newest).set(device, ts);
        await options.files.write(JSON.stringify({ v: 1, newest: Object.fromEntries(next) }) + "\n");
        newest.set(device, ts);
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
