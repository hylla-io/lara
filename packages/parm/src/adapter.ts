/**
 * How a log carries pärm, written as data and depending on no log: lara-delat's change log
 * (data/log/changes.jsonl on the server) and the Zephium host log (log.append, log.since) both hold
 * entries {id, device, seq, time, kind, payload}. pärm needs of them only that its kinds pass through
 * untouched. A carrier registers the kinds below, checks each payload with read, groups conflicts
 * by targets, and folds with fold over every entry it holds (fold passes other kinds over).
 */
import { type LogEntry, PARM_KINDS, PARM_PREFIX, type ParmChange, type ParmKind, readParm, targetsOf } from "./entries.ts";
import { fold, type ParmView } from "./fold.ts";
import { MAX_PAYLOAD_BYTES } from "./model.ts";

export interface LogAdapter {
  /** Every kind starts with it; a log may route on it. */
  readonly prefix: typeof PARM_PREFIX;
  readonly kinds: readonly ParmKind[];
  /** The host log's cap on one payload, as UTF-8 JSON. Every pärm payload is far under it (adapter.test.ts). */
  readonly maxPayloadBytes: number;
  /** Checks a payload of one of the kinds; throws ParmError. */
  readonly read: (kind: string, payload: unknown) => ParmChange;
  /** The conflict targets of a change. */
  readonly targets: (change: ParmChange) => string[];
  /** The view of a whole log. */
  readonly fold: (entries: Iterable<LogEntry>) => ParmView;
}

export const logAdapter: LogAdapter = {
  prefix: PARM_PREFIX,
  kinds: PARM_KINDS,
  maxPayloadBytes: MAX_PAYLOAD_BYTES,
  read: readParm,
  targets: targetsOf,
  fold,
};

/** The bytes of a payload as UTF-8 JSON, as the host counts them. */
export function payloadBytes(payload: unknown): number {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}
