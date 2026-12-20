/**
 * For tests: a small log that numbers entries the way the host does (ids, a seq per device, a time
 * given by the test), and a seeded random source. Not exported from the package.
 */
import type { LogEntry, ParmWrite } from "./entries.ts";
import { fold, type ParmView } from "./fold.ts";

export class TestLog {
  readonly entries: LogEntry[] = [];
  private readonly seqs = new Map<string, number>();
  private clock = 1000;

  /** Appends a write from a device; time is the next tick unless given. */
  put(device: string, w: ParmWrite | { kind: string; payload: unknown }, time?: number): LogEntry {
    const seq = (this.seqs.get(device) ?? 0) + 1;
    this.seqs.set(device, seq);
    this.clock = time ?? this.clock + 1;
    const e: LogEntry = { id: "e" + (this.entries.length + 1), device, seq, time: this.clock, kind: w.kind, payload: w.payload };
    this.entries.push(e);
    return e;
  }

  view(): ParmView {
    return fold(this.entries);
  }

  /** The view of a device that holds only the entries given (the rest still in transit). */
  viewOf(ids: readonly string[]): ParmView {
    const keep = new Set(ids);
    return fold(this.entries.filter((e) => keep.has(e.id)));
  }
}

/** mulberry32: a seeded random source, the same numbers for the same seed. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rnd: () => number, list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;

export function shuffle<T>(rnd: () => number, list: readonly T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** A view as plain, comparable data: maps as sorted pairs. */
export function plain(view: ParmView): unknown {
  const sorted = <V>(m: ReadonlyMap<string, V>): [string, V][] => [...m].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { ...view, byId: sorted(view.byId), placed: sorted(view.placed), pins: sorted(view.pins), heads: sorted(view.heads) };
}
