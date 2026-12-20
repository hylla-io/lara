/**
 * Projects (pärm) in the shared log: pärm's entries are ordinary entries of the change log and the
 * host log, kinds parm.*, beside the notebook's own kinds. This file is the one place lara-delat
 * meets pärm: the check of a pushed or appended pärm entry, its conflict targets, and the fold of
 * a whole log to the projects (beside foldPagesOf). Pure.
 */
import { DEFAULT_PROJECT, fold, isParmKind, itemKey, type KnownItem, type ParmView, pinsOf, placeOf, projectsPinning, readParm, targetsOf } from "parm";
import { ContractError, type Entry } from "./entry.ts";
import type { LoggedEntry } from "./conflicts.ts";

/** A kind of pärm's (parm.project.set, parm.project.remove, parm.item.move, parm.pin.set). */
export const isProjectKind = (kind: unknown): boolean => isParmKind(kind);

/** Checks a pärm entry's payload alone; throws ContractError with pärm's plain reason. */
export function checkProjectPayload(kind: string, payload: unknown): void {
  try {
    readParm(kind, payload);
  } catch (e) {
    throw new ContractError((e as Error).message);
  }
}

/** What a pärm entry touches, as conflict targets; none when it does not read. */
export function projectTargets(entry: Pick<Entry, "kind" | "payload">): string[] {
  if (!isParmKind(entry.kind)) return [];
  try {
    return targetsOf(readParm(entry.kind, entry.payload));
  } catch {
    return [];
  }
}

/** The projects of a whole log of entries: pärm's fold, which passes every other kind over. */
export function foldProjects(entries: readonly LoggedEntry[]): ParmView {
  return fold(entries.map(({ entry }) => entry));
}

/** An item a device knows of: a page, or an explainer or tutor talk with the page it was made from, or for a talk with no page its course track. */
export interface ProjectItem extends KnownItem {
  readonly track?: string;
}

export interface ProjectCountsView {
  readonly page: number;
  readonly explainer: number;
  readonly "tutor-talk": number;
  readonly "course-track": number;
}

/**
 * Where an item shows: where a move put it, or the page it was made from was put (pärm's placeOf),
 * while that project is live; else, for a tutor talk with no page, the first live project that pins
 * its course track; else the default project, Notes.
 */
export function projectOfItem(view: ParmView, item: ProjectItem): string {
  const place = placeOf(view, item, item.from);
  if (place !== null && view.byId.has(place)) return place;
  if (item.kind === "tutor-talk" && item.from === undefined && item.track !== undefined) {
    const pinning = projectsPinning(view, item.track)[0];
    if (pinning !== undefined) return pinning.id;
  }
  return DEFAULT_PROJECT;
}

/** Every known item's project (by "kind:id") and each live project's counts, its pinned tracks counted. */
export function projectItems(view: ParmView, known: readonly ProjectItem[]): { items: Record<string, string>; from: Record<string, string>; counts: Record<string, ProjectCountsView> } {
  const counts: Record<string, { page: number; explainer: number; "tutor-talk": number; "course-track": number }> = {};
  for (const p of view.projects) counts[p.id] = { page: 0, explainer: 0, "tutor-talk": 0, "course-track": pinsOf(view, p.id).length };
  const items: Record<string, string> = {};
  const from: Record<string, string> = {};
  for (const k of known) {
    const at = projectOfItem(view, k);
    items[itemKey(k)] = at;
    if (k.from !== undefined) from[itemKey(k)] = k.from;
    counts[at]![k.kind] += 1;
  }
  return { items, from, counts };
}

/**
 * The folded view as JSON (docs/api.md in pärm, GET /api/projects): maps written as objects, with
 * every known item's project and the counts. cursor is the log position the view was folded at.
 */
export function projectsReply(view: ParmView, known: readonly ProjectItem[], cursor: string): Record<string, unknown> {
  const { items, from, counts } = projectItems(view, known);
  return {
    v: 1,
    projects: view.projects,
    removed: view.removed,
    placed: Object.fromEntries(view.placed),
    pins: Object.fromEntries(view.pins),
    counts,
    items,
    from,
    heads: Object.fromEntries(view.heads),
    conflicts: view.conflicts,
    overLimit: view.overLimit,
    cursor,
  };
}
