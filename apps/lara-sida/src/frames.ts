/**
 * A frame scheduler that keeps at most one pending frame per callback. paj's player loop asks
 * for its next frame twice in one tick (once from its view listener, once from the loop), and
 * with a plain requestAnimationFrame each frame doubles the loops until the page stops
 * answering; asking again for a callback already waiting returns the frame it already has.
 */
import type { FrameScheduler } from "@hylla-io/paj";

export interface FrameClock {
  request(callback: (timeMs: number) => void): number;
  cancel(id: number): void;
}

export function singleFrameScheduler(clock: FrameClock): FrameScheduler {
  const pending = new Map<(timeMs: number) => void, number>();
  return {
    request(callback) {
      const waiting = pending.get(callback);
      if (waiting !== undefined) return waiting;
      const id = clock.request((t) => {
        pending.delete(callback);
        callback(t);
      });
      pending.set(callback, id);
      return id;
    },
    cancel(id) {
      for (const [callback, waiting] of pending) {
        if (waiting === id) pending.delete(callback);
      }
      clock.cancel(id);
    },
  };
}
