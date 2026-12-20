/**
 * The browser suite's plan, as plain data: its arguments, which units --only names, the order the workers take them
 * in, and the parts --shard splits them into. run.ts runs the plan; this file starts nothing.
 */
import { resolve } from "node:path";
import type { Browser } from "playwright";
import type { Suite } from "./harness.ts";

/** What a unit is given: the suite, a browser, the screenshots folder, and a lara-server of its own, started on first ask. */
export interface UnitContext {
  readonly suite: Suite;
  readonly browser: Browser;
  readonly shots: string;
  base(): Promise<string>;
}

/** What the plan needs of a unit. */
export interface Named {
  /** Unique; "file" or "file:part". */
  readonly name: string;
  /** The step file, as named in --only. */
  readonly file: string;
}

export interface Unit extends Named {
  run(c: UnitContext): Promise<void>;
}

export interface Args {
  workers: number;
  only: string[] | null;
  shard: { i: number; n: number } | null;
  shots: string | null;
  timings: string | null;
  serial: boolean;
  profile: boolean;
  unit: string | null;
  result: string | null;
}

/** The default number of workers: half the cores, at most six, at least one. */
export function defaultWorkers(cores: number): number {
  return Math.max(1, Math.min(6, Math.floor(cores / 2)));
}

/** Reads the command line; timingsFile is where a bare --timings writes. Throws in words on a bad flag. */
export function parseArgs(argv: readonly string[], cores: number, timingsFile: string): Args {
  const a: Args = { workers: defaultWorkers(cores), only: null, shard: null, shots: null, timings: null, serial: false, profile: false, unit: null, result: null };
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(f + " needs a value");
      return v;
    };
    if (f === "--workers") {
      const v = value();
      if (!/^[1-9][0-9]*$/.test(v)) throw new Error("--workers must be a whole number of 1 or more");
      a.workers = Number(v);
    } else if (f === "--only") a.only = value().split(",").filter((s) => s !== "");
    else if (f === "--shard") {
      const m = /^(\d+)\/(\d+)$/.exec(value());
      if (m === null || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) throw new Error("--shard takes i/n with 1 <= i <= n");
      a.shard = { i: Number(m[1]), n: Number(m[2]) };
    } else if (f === "--shots") a.shots = resolve(value());
    else if (f === "--timings") a.timings = argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--") ? resolve(argv[++i]!) : timingsFile;
    else if (f === "--serial") a.serial = true;
    else if (f === "--profile") a.profile = true;
    else if (f === "--unit") a.unit = value();
    else if (f === "--result") a.result = value();
    else throw new Error("unknown option " + f);
  }
  return a;
}

/** The units --only names, in list order: a unit's name, or a step file (with or without src/ and .ts) for all its units. */
export function selectUnits<U extends Named>(units: readonly U[], only: readonly string[] | null): U[] {
  if (only === null) return [...units];
  const keys = only.map((o) => o.replace(/^src\//, "").replace(/\.ts$/, ""));
  for (const k of keys) if (!units.some((u) => u.name === k || u.file === k)) throw new Error("--only: no unit or step file is called " + k);
  return units.filter((u) => keys.includes(u.name) || keys.includes(u.file));
}

/** Longest first by the known times (ties by name); a unit with no known time counts as the longest known. */
export function byTime<U extends Named>(units: readonly U[], known: Readonly<Record<string, number>>): U[] {
  const most = Math.max(0, ...Object.values(known));
  const t = (u: U): number => known[u.name] ?? most;
  return [...units].sort((p, q) => t(q) - t(p) || p.name.localeCompare(q.name));
}

/** Splits the units into n parts of about the same time: longest first, each to the part with the least so far. */
export function shards<U extends Named>(units: readonly U[], n: number, known: Readonly<Record<string, number>>): U[][] {
  const parts: { load: number; units: U[] }[] = Array.from({ length: n }, () => ({ load: 0, units: [] }));
  const most = Math.max(1, ...Object.values(known));
  for (const u of byTime(units, known)) {
    const lightest = parts.reduce((p, q) => (q.load < p.load ? q : p));
    lightest.units.push(u);
    lightest.load += known[u.name] ?? most;
  }
  return parts.map((p) => p.units);
}
