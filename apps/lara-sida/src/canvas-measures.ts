/**
 * The measures panel's numbers, as plain data: event-to-paint times, long frames and coalesced
 * samples a second. The page feeds times in; nothing is sent anywhere, the numbers are shown to
 * the person on the page and kept nowhere else.
 */

/** The q-th fraction (0..1) of the values, by nearest rank; NaN for none. */
export function percentile(values: readonly number[], q: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[rank]!;
}

/** A 60 Hz frame is 16.7 ms; a frame gap past this one missed it. */
export const FRAME_BUDGET_MS = 16.7;
/** How far back long frames and coalesced samples are counted. */
export const WINDOW_MS = 10_000;

export class Measures {
  readonly #latency: number[] = [];
  #next = 0;
  readonly #size: number;
  #lastFrame: number | null = null;
  #longFrames: number[] = [];
  #samples: { t: number; total: number }[] = [];

  constructor(size = 500) {
    this.#size = size;
  }

  /** One pointer event painted: its event time and the frame that drew it, on one clock. */
  painted(eventTime: number, frameTime: number): void {
    const ms = Math.max(0, frameTime - eventTime);
    if (this.#latency.length < this.#size) this.#latency.push(ms);
    else this.#latency[this.#next] = ms;
    this.#next = (this.#next + 1) % this.#size;
  }

  /** p50 and p99 over the last events (at most the ring's size). */
  latency(): { p50: number; p99: number; count: number } {
    return { p50: percentile(this.#latency, 0.5), p99: percentile(this.#latency, 0.99), count: this.#latency.length };
  }

  /** A frame began; a gap since the last one past the budget counts as a long frame. */
  frame(now: number): void {
    if (this.#lastFrame !== null && now - this.#lastFrame > FRAME_BUDGET_MS + 1) this.#longFrames.push(now);
    this.#lastFrame = now;
    this.#trim(now);
  }

  /** Frames stop when the page is idle; the next one after a pause is not a long frame. */
  pause(): void {
    this.#lastFrame = null;
  }

  longFrames(now: number): number {
    this.#trim(now);
    return this.#longFrames.length;
  }

  /** The running total of coalesced samples, read now and then. */
  coalesced(now: number, total: number): void {
    this.#samples.push({ t: now, total });
    this.#trim(now);
  }

  /** Coalesced samples a second over the window. */
  coalescedPerSecond(now: number): number {
    this.#trim(now);
    const first = this.#samples[0];
    const last = this.#samples[this.#samples.length - 1];
    if (!first || !last || last.t - first.t <= 0) return 0;
    return ((last.total - first.total) * 1000) / (last.t - first.t);
  }

  #trim(now: number): void {
    const from = now - WINDOW_MS;
    if (this.#longFrames.length > 0 && this.#longFrames[0]! < from) this.#longFrames = this.#longFrames.filter((t) => t >= from);
    while (this.#samples.length > 2 && this.#samples[0]!.t < from) this.#samples.shift();
  }
}
