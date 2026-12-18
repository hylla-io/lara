/**
 * Nonce memory: a nonce seen within the window is a replay. The memory has a size cap so a flood
 * cannot grow it without end; when full it refuses rather than forgets.
 */
import { NONCE_MEMORY_SECONDS } from "lara-delat";

export type NonceVerdict = "fresh" | "replay" | "full";

export interface NonceMemory {
  /** Records key at nowMs and says whether it was new. */
  remember(key: string, nowMs: number): NonceVerdict;
  size(): number;
}

export function createNonceMemory(options: { windowMs?: number; maxSize?: number } = {}): NonceMemory {
  const windowMs = options.windowMs ?? NONCE_MEMORY_SECONDS * 1000;
  const maxSize = options.maxSize ?? 100_000;
  // Insertion order is time order while the clock moves forward, so expiry pops from the front.
  const seen = new Map<string, number>();
  return {
    remember(key, nowMs) {
      for (const [k, t] of seen) {
        if (nowMs - t < windowMs) break;
        seen.delete(k);
      }
      if (seen.has(key)) return "replay";
      if (seen.size >= maxSize) return "full";
      seen.set(key, nowMs);
      return "fresh";
    },
    size: () => seen.size,
  };
}
