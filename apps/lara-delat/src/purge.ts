/**
 * Deleting for good: a removed page (page.purge) or a removed project (project.purge) goes from the Mac and from every
 * device, and never comes back. What belongs to it, its owner ("page:<id>" or "project:<id>"):
 *
 * - a page: every entry whose payload names the page (strokes, sections, text, readings, regions and their results and
 *   pictures, portals, the view, the agent's turns, its title and its life), and the Library's preview and pin of it
 *   (their "of");
 * - a project: its own pärm entries (its name, colour, icon, order, archive, remove and restore, and the tracks pinned
 *   to it). A move of an item names the item and where it went, not the project's content: it is left as it is, and
 *   an item moved into a project that is gone shows in Notes, as for a removed one.
 *
 * Once a purge names an owner, every other entry of it reads as its stub, kind "purged", payload { v, page } or
 * { v, project }: the entry keeps its id, device, seq and time, so sync cursors and seq checks still hold. The Mac's
 * log reads them so at once and writes them so at its next compaction (lara-server changelog.ts); a device's board
 * makes them so when the purge arrives (stubPurgedOwners). A write that comes later for the owner, from a device that
 * was away, is kept only as its stub: nothing it carried is stored, and it brings nothing back.
 *
 * Pure.
 */
import { DEFAULT_PROJECT, isProjectId, KIND_PIN_SET, KIND_PROJECT_REMOVE, KIND_PROJECT_SET } from "parm";
import type { LoggedEntry } from "./conflicts.ts";
import { type Entry, isRecord, type Json } from "./entry.ts";
import { isPageId, KIND_PAGE_PURGE, KIND_PROJECT_PURGE, KIND_PURGED } from "./kinds.ts";
import { isLibraryKind } from "./library.ts";

/** The kinds that delete for good. Only the Mac writes them (lara-server sync.ts refuses one pushed by a device). */
export const isPurgeKind = (kind: string): boolean => kind === KIND_PAGE_PURGE || kind === KIND_PROJECT_PURGE;

const PROJECT_OWNED: ReadonlySet<string> = new Set([KIND_PROJECT_SET, KIND_PROJECT_REMOVE, KIND_PIN_SET, KIND_PROJECT_PURGE]);

/** The owner an entry belongs to, "page:<id>" or "project:<id>"; null for one that belongs to neither (settings, the hand, a move). */
export function ownerOf(kind: string, payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  if (PROJECT_OWNED.has(kind)) return isProjectId(payload.project) && payload.project !== DEFAULT_PROJECT ? "project:" + payload.project : null;
  if (kind === KIND_PURGED) {
    if (isPageId(payload.page)) return "page:" + payload.page;
    return isProjectId(payload.project) ? "project:" + payload.project : null;
  }
  if (isLibraryKind(kind)) return isPageId(payload.of) ? "page:" + payload.of : null;
  // Every other pärm entry (a move) names no owner's content.
  if (kind.startsWith("parm.")) return null;
  return isPageId(payload.page) ? "page:" + payload.page : null;
}

/** The owner a purge entry deletes; null for any other entry. */
export function purgeOwner(kind: string, payload: unknown): string | null {
  return isPurgeKind(kind) ? ownerOf(kind, payload) : null;
}

export const pageOwner = (page: string): string => "page:" + page;
export const projectOwner = (project: string): string => "project:" + project;

/** Every owner the purges among these entries delete. */
export function purgedOwners(entries: Iterable<Pick<Entry, "kind" | "payload">>): Set<string> {
  const out = new Set<string>();
  for (const e of entries) {
    const o = purgeOwner(e.kind, e.payload);
    if (o !== null) out.add(o);
  }
  return out;
}

/** The payload of an owner's stub. */
export function purgedPayload(owner: string): Json {
  return owner.startsWith("page:") ? { v: 1, page: owner.slice(5) } : { v: 1, project: owner.slice(8) };
}

/** Whether an entry of an owner deleted for good reads as its stub: every one but the purges and the stubs themselves. */
export const stubbedKind = (kind: string): boolean => !isPurgeKind(kind) && kind !== KIND_PURGED;

/** The stub of an entry of an owner deleted for good: its id, device, seq and time, in the order its keys had. */
export function purgedEntry(entry: Entry, owner: string): Entry {
  return { ...entry, kind: KIND_PURGED, payload: purgedPayload(owner) };
}

/** The same entry, or its stub when its owner is one of purged. */
export function asStub(entry: Entry, purged: ReadonlySet<string>): Entry {
  if (purged.size === 0 || !stubbedKind(entry.kind)) return entry;
  const owner = ownerOf(entry.kind, entry.payload);
  return owner !== null && purged.has(owner) ? purgedEntry(entry, owner) : entry;
}

/**
 * A device's board: every entry of an owner a purge names, as its stub, so the device keeps no byte of it and every
 * fold leaves it out. The same array when nothing changes.
 */
export function stubPurgedOwners(entries: readonly LoggedEntry[]): readonly LoggedEntry[] {
  const purged = purgedOwners(entries.map((e) => e.entry));
  if (purged.size === 0) return entries;
  let out: LoggedEntry[] | null = null;
  for (let i = 0; i < entries.length; i++) {
    const { at, entry } = entries[i]!;
    const stub = asStub(entry, purged);
    if (stub === entry) continue;
    out ??= entries.slice();
    out[i] = { at, entry: stub };
  }
  return out ?? entries;
}

/** The refusal of a write, a restore or a read of a page deleted for good; the server answers 409 "page-purged" with it. */
export const PAGE_PURGED_WORDS = "This note was deleted for good. It cannot come back.";
export const PROJECT_PURGED_WORDS = "This project was deleted for good. It cannot come back.";

export class PagePurgedError extends Error {
  override name = "PagePurgedError";
  constructor(readonly page: string) {
    super(PAGE_PURGED_WORDS);
  }
}

export class ProjectPurgedError extends Error {
  override name = "ProjectPurgedError";
  constructor(readonly project: string) {
    super(PROJECT_PURGED_WORDS);
  }
}

/** The refusal of a write on an owner deleted for good. */
export function purgedRefusal(owner: string): PagePurgedError | ProjectPurgedError {
  return owner.startsWith("page:") ? new PagePurgedError(owner.slice(5)) : new ProjectPurgedError(owner.slice(8));
}
