/**
 * For tests: a hand-written generator of logs. Three devices write through the page's builders, each
 * against its own view: the entries it has made or received so far. Between writes a device may
 * receive a random part of the others' entries, so writes made apart (conflicts) are common. A few
 * raw entries are thrown in too, some of them faulty. Times are drawn from a narrow range, so equal
 * times happen. The same seed gives the same log.
 */
import type { LogEntry, ParmWrite } from "./entries.ts";
import { fold, type KnownItem, type ParmView } from "./fold.ts";
import { COLOURS, ICONS } from "./model.ts";
import { admit, moveItem, newProject, pinTrack, removeProject, restoreProject, setProject } from "./rules.ts";
import { readParm } from "./entries.ts";
import { pick } from "./test-log.ts";

export const DEVICES = ["d1", "d2", "d3"] as const;
export const PROJECTS = ["notes", "m", "h", "w", "x"] as const;
export const PAGES = ["p1", "p2", "p3", "p4", "p5"] as const;
export const KNOWN: readonly KnownItem[] = [
  ...PAGES.map((id) => ({ kind: "page" as const, id })),
  { kind: "explainer", id: "x1", from: "p1" },
  { kind: "explainer", id: "x2", from: "p2" },
  { kind: "tutor-talk", id: "t1", from: "p3" },
  { kind: "tutor-talk", id: "t2" },
];
const NAMES = ["Math", "Pärm", "Home", "Tasks", "Smörgås", "Æble"];
const RAW: readonly { kind: string; payload: unknown }[] = [
  { kind: "parm.project.set", payload: { v: 1, project: "m", name: "", base: [] } },
  { kind: "parm.item.move", payload: { v: 2 } },
  { kind: "parm.project.remove", payload: { v: 1, project: "notes", base: [] } },
  { kind: "page.create", payload: { v: 1, page: "p1", title: "Not pärm" } },
  { kind: "parm.pin.set", payload: { v: 1, project: "h", track: "calc", pinned: true, base: [] } },
];

export interface Generated {
  readonly entries: LogEntry[];
  /** What each device holds at the end, by device. */
  readonly holds: ReadonlyMap<string, ReadonlySet<string>>;
}

function write(rnd: () => number, view: ParmView): ParmWrite | null {
  const project = pick(rnd, PROJECTS);
  const item = pick(rnd, KNOWN);
  const r = rnd();
  try {
    if (r < 0.2) return newProject(view, project, { name: pick(rnd, NAMES), ...(rnd() < 0.5 ? { colour: pick(rnd, COLOURS) } : {}) });
    if (r < 0.35) {
      const patch = pick(rnd, [{ name: pick(rnd, NAMES) }, { colour: rnd() < 0.3 ? null : pick(rnd, COLOURS) }, { icon: pick(rnd, ICONS) }, { order: pick(rnd, ["1", "V", "k", "z"]) }, { archived: rnd() < 0.5 }]);
      return setProject(view, project, patch);
    }
    if (r < 0.45) return removeProject(view, project);
    if (r < 0.55) return restoreProject(view, project);
    if (r < 0.9) return moveItem(view, item, pick(rnd, PROJECTS), item.from);
    return pinTrack(view, project, pick(rnd, ["calc", "algebra"]), rnd() < 0.7);
  } catch {
    return null;
  }
}

/** A log of about n entries. */
export function randomWrites(rnd: () => number, n: number): Generated {
  const entries: LogEntry[] = [];
  const holds = new Map<string, Set<string>>(DEVICES.map((d) => [d, new Set<string>()]));
  const seqs = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const device = pick(rnd, DEVICES);
    const held = holds.get(device)!;
    if (rnd() < 0.3) {
      // Sync: receive a random part of what the others wrote.
      for (const e of entries) if (rnd() < 0.6) held.add(e.id);
      continue;
    }
    const view = fold(entries.filter((e) => held.has(e.id)));
    let w: { kind: string; payload: unknown } | null = rnd() < 0.05 ? pick(rnd, RAW) : write(rnd, view);
    if (w === null) continue;
    if (w.kind.startsWith("parm.")) {
      try {
        if (admit(view, readParm(w.kind, w.payload)) !== null) w = rnd() < 0.1 ? w : null;
      } catch {
        // A faulty raw entry goes in as it is: the fold must skip it.
      }
    }
    if (w === null) continue;
    const seq = (seqs.get(device) ?? 0) + 1;
    seqs.set(device, seq);
    const e: LogEntry = { id: "e" + (entries.length + 1), device, seq, time: 1000 + Math.floor(rnd() * 50) + i, kind: w.kind, payload: w.payload };
    entries.push(e);
    held.add(e.id);
  }
  return { entries, holds };
}
