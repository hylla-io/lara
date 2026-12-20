/**
 * Nothing is overwritten: every entry is kept. conflicts() finds the pairs of entries that touch
 * the same target with neither having seen the other, so the page can show both to the person.
 *
 * Entry A has seen entry B when A comes from B's device with a higher seq, or A's meta.seen
 * cursor is at or past B's arrival position. An entry with no meta.seen has seen only its own
 * device's earlier entries.
 */
import { changeOf, targetsOf } from "./kinds.ts";
import { cursorPosition, type Entry } from "./entry.ts";
import { isProjectKind, projectTargets } from "./projects.ts";

export interface LoggedEntry {
  readonly entry: Entry;
  /** The arrival position in the server's log, from 1. */
  readonly at: number;
}

export interface Conflict {
  readonly target: string;
  /** The earlier arrival first. */
  readonly a: string;
  readonly b: string;
}

export function seenPosition(entry: Entry): number {
  const p = entry.payload;
  if (typeof p !== "object" || p === null || Array.isArray(p)) return 0;
  const m = (p as Record<string, unknown>).meta;
  if (typeof m !== "object" || m === null) return 0;
  const seen = (m as Record<string, unknown>).seen;
  return typeof seen === "string" ? (cursorPosition(seen) ?? 0) : 0;
}

export function hasSeen(a: LoggedEntry, b: LoggedEntry): boolean {
  if (a.entry.device === b.entry.device) return a.entry.seq > b.entry.seq;
  return seenPosition(a.entry) >= b.at;
}

/** Targets of an entry; an unknown kind or a payload that cannot be read touches nothing. */
export function entryTargets(entry: Entry): string[] {
  if (isProjectKind(entry.kind)) return projectTargets(entry);
  try {
    const change = changeOf(entry);
    return change === null ? [] : targetsOf(change);
  } catch {
    return [];
  }
}

export function conflicts(log: readonly LoggedEntry[]): Conflict[] {
  const byTarget = new Map<string, LoggedEntry[]>();
  for (const item of log) {
    for (const t of new Set(entryTargets(item.entry))) {
      const list = byTarget.get(t);
      if (list) list.push(item);
      else byTarget.set(t, [item]);
    }
  }
  const out: Conflict[] = [];
  for (const [target, list] of byTarget) {
    const sorted = [...list].sort((x, y) => x.at - y.at);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i]!;
        const b = sorted[j]!;
        if (!hasSeen(a, b) && !hasSeen(b, a)) out.push({ target, a: a.entry.id, b: b.entry.id });
      }
    }
  }
  return out;
}
