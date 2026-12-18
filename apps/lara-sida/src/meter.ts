/** Events per second over a sliding window, with the time passed in. */

export interface RateMeter {
  add(time: number): void;
  /** Events in the last window, scaled to one second. */
  rate(now: number): number;
}

export function createRateMeter(options: { windowMs?: number } = {}): RateMeter {
  const windowMs = options.windowMs ?? 1000;
  const times: number[] = [];
  const drop = (now: number): void => {
    while (times.length > 0 && times[0]! <= now - windowMs) times.shift();
  };
  return {
    add(time) {
      times.push(time);
      drop(time);
    },
    rate(now) {
      drop(now);
      return (times.length * 1000) / windowMs;
    },
  };
}
