/**
 * The queue of operations not yet stored by the server, as plain data. One operation is in
 * flight at a time, so the server sees them in order. A failed send waits with a growing
 * back-off. A refused one cannot succeed if sent again, so it leaves the queue for the
 * refused list, with the server's reason: it is never dropped without the person knowing.
 * A full store on the Mac is not a refusal: the change waits in the queue like an unreachable
 * server's, but the page names the real cause.
 */

/** A change the server refused, kept so the person can see why and copy it out. */
export interface Refused {
  /** The change as JSON text; text, so even a change that no longer decodes is kept whole. */
  readonly data: string;
  readonly reason: string;
}

export interface OutboxState<T> {
  readonly pending: readonly T[];
  readonly refused: readonly Refused[];
  readonly inFlight: boolean;
  /** Sends that failed in a row; 0 after a success. */
  readonly failures: number;
  /** Do not send before this time (ms); null for at once. */
  readonly retryAt: number | null;
  /** Why the last send failed, while it keeps failing; null after a success. */
  readonly failure: "unreachable" | "full" | null;
}

/** What one send came to. */
export type SendResult =
  | { readonly outcome: "stored" }
  | { readonly outcome: "unreachable" }
  | { readonly outcome: "full" }
  | { readonly outcome: "refused"; readonly reason: string };
export type SendOutcome = SendResult["outcome"];

export const RETRY_FIRST_MS = 1000;
export const RETRY_MAX_MS = 30_000;

export function emptyOutbox<T>(options: { readonly pending?: readonly T[]; readonly refused?: readonly Refused[] } = {}): OutboxState<T> {
  return { pending: options.pending ?? [], refused: options.refused ?? [], inFlight: false, failures: 0, retryAt: null, failure: null };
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

export function settle<T>(state: OutboxState<T>, result: SendResult, now: number): OutboxState<T> {
  if (result.outcome === "unreachable" || result.outcome === "full") {
    const failures = state.failures + 1;
    const wait = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failures - 1));
    return { ...state, inFlight: false, failures, retryAt: now + wait, failure: result.outcome };
  }
  const [head, ...rest] = state.pending;
  const refused =
    result.outcome === "refused" && head !== undefined
      ? [...state.refused, { data: JSON.stringify(head), reason: result.reason }]
      : state.refused;
  return { pending: rest, refused, inFlight: false, failures: 0, retryAt: null, failure: null };
}

/** Forgets the refused changes; only for a person's explicit choice, after they were shown. */
export function dismissRefused<T>(state: OutboxState<T>): OutboxState<T> {
  return state.refused.length === 0 ? state : { ...state, refused: [] };
}

/** Whether the page should say the server cannot be reached. */
export function isUnreachable<T>(state: OutboxState<T>): boolean {
  return state.failures > 0 && state.failure !== "full";
}

/** Whether the last sends failed because the Mac's storage for Lära is full. */
export function isFull<T>(state: OutboxState<T>): boolean {
  return state.failures > 0 && state.failure === "full";
}

/** The status line's text; "" when there is nothing to say. `serverDown`: the strokes did not load. */
export function syncStatus<T>(state: OutboxState<T>, serverDown: boolean): string {
  const n = state.pending.length;
  const changes = n + " unsent " + (n === 1 ? "change" : "changes");
  if (isFull(state)) return "The Mac's storage for Lära is full. " + changes + (n === 1 ? " is" : " are") + " kept here and sent when there is room.";
  if (isUnreachable(state) || serverDown) return "Server unreachable. " + changes + ".";
  return "";
}
