/**
 * The queue of operations not yet stored by the server, as plain data. One operation is in
 * flight at a time, so the server sees them in order. A failed send waits with a growing
 * back-off; a refused one is dropped, since sending it again cannot succeed.
 */

export interface OutboxState<T> {
  readonly pending: readonly T[];
  readonly inFlight: boolean;
  /** Sends that failed in a row; 0 after a success. */
  readonly failures: number;
  /** Do not send before this time (ms); null for at once. */
  readonly retryAt: number | null;
}

export type SendOutcome = "stored" | "refused" | "unreachable";

export const RETRY_FIRST_MS = 1000;
export const RETRY_MAX_MS = 30_000;

export function emptyOutbox<T>(pending: readonly T[] = []): OutboxState<T> {
  return { pending, inFlight: false, failures: 0, retryAt: null };
}

export function enqueue<T>(state: OutboxState<T>, items: readonly T[]): OutboxState<T> {
  return items.length === 0 ? state : { ...state, pending: [...state.pending, ...items] };
}

/** The item to send now, with the state marked in flight; null when nothing may go yet. */
export function take<T>(state: OutboxState<T>, now: number): { state: OutboxState<T>; item: T } | null {
  const item = state.pending[0];
  if (item === undefined || state.inFlight) return null;
  if (state.retryAt !== null && now < state.retryAt) return null;
  return { state: { ...state, inFlight: true }, item };
}

export function settle<T>(state: OutboxState<T>, outcome: SendOutcome, now: number): OutboxState<T> {
  if (outcome === "unreachable") {
    const failures = state.failures + 1;
    const wait = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failures - 1));
    return { ...state, inFlight: false, failures, retryAt: now + wait };
  }
  return { pending: state.pending.slice(1), inFlight: false, failures: 0, retryAt: null };
}

/** Whether the page should say the server cannot be reached. */
export function isUnreachable<T>(state: OutboxState<T>): boolean {
  return state.failures > 0;
}
