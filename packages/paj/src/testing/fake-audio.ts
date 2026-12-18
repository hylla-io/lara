/** An audio element that behaves like iPadOS Safari's about taps, for tests. */
import type { AudioElementLike } from "../narrator.ts";

/** Whether a person's tap is going on now; tests wrap a click in tap(). */
export interface Taps {
  active: boolean;
  tap<T>(fn: () => T): T;
}

export function createTaps(): Taps {
  const taps: Taps = {
    active: false,
    tap(fn) {
      taps.active = true;
      try {
        return fn();
      } finally {
        taps.active = false;
      }
    },
  };
  return taps;
}

/**
 * "ios": play() outside a tap is refused until the element has played once inside a tap, then allowed.
 * "strict": play() outside a tap is always refused. "open": always allowed.
 */
export type AutoplayPolicy = "ios" | "strict" | "open";

export class TapAudio implements AudioElementLike {
  currentTime = 0;
  playbackRate = 1;
  paused = true;
  /** Every play() call: the source and whether a tap was going on. */
  readonly plays: { readonly src: string; readonly inTap: boolean; readonly allowed: boolean }[] = [];
  private blessed = false;
  private source = "";
  private readonly handlers = new Map<string, Set<() => void>>();
  constructor(
    private readonly taps: Taps,
    public policy: AutoplayPolicy = "ios",
  ) {}
  get src(): string {
    return this.source;
  }
  set src(v: string) {
    this.source = v;
    this.currentTime = 0;
  }
  play(): Promise<void> {
    const inTap = this.taps.active;
    const allowed = inTap || this.policy === "open" || (this.policy === "ios" && this.blessed);
    this.plays.push({ src: this.source, inTap, allowed });
    if (!allowed) return Promise.reject(Object.assign(new Error("play() needs a tap"), { name: "NotAllowedError" }));
    if (inTap) this.blessed = true;
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, h: () => void): void {
    const s = this.handlers.get(type) ?? new Set();
    s.add(h);
    this.handlers.set(type, s);
  }
  removeEventListener(type: string, h: () => void): void {
    this.handlers.get(type)?.delete(h);
  }
  fire(type: string): void {
    for (const h of [...(this.handlers.get(type) ?? [])]) h();
  }
}

/** Lets promise callbacks queued so far run. */
export const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
};
