import { basename } from "node:path";
import type { Graph } from "karta";
import { type CallLine, readCalls } from "../calls.ts";
import type { StateStore } from "../state.ts";
import { TOPICS_SOURCE } from "./topics.ts";

/**
 * The key of a call log over the whole course graph (stages D and E): the content's key, then
 * the graph's source ids. A later run then tells a library that grew from any other change.
 */
export function graphLogKey(base: string, graph: Graph): string {
  return base + "@" + sourceIds(graph).join("+");
}

/**
 * The graph's source ids, the topic list's left out: it is fixed text of this code, its nodes are
 * in no track and change no call's message, so a course that gains the topics keeps its logs.
 */
function sourceIds(graph: Graph): string[] {
  return [...new Set(graph.sources.map((s) => s.id))].filter((id) => id !== TOPICS_SOURCE.id).sort();
}

/** A whole JSON string that is an id of the form source/slug, as concept and problem ids are. */
const ID = /"([a-z0-9]+(?:[-_.][a-z0-9]+)*)\/[a-z0-9]+(?:[-_.][a-z0-9]+)*"/gu;

/**
 * The sources the graph of an old log held: from its key, or, for a key written before keys
 * named them, from the source part of every id in its accepted answers. Undefined when unknown.
 */
function oldSources(key: string, lines: readonly CallLine[]): Set<string> | undefined {
  const at = key.indexOf("@");
  if (at >= 0) return new Set(key.slice(at + 1).split("+").filter((s) => s !== ""));
  const out = new Set<string>();
  for (const l of lines) {
    if (l.type !== "result" || l.outcome !== "ok") continue;
    for (const m of l.text.matchAll(ID)) if (!/^\d+$/u.test(m[1]!)) out.add(m[1]!);
  }
  return out.size > 0 ? out : undefined;
}

/** Renames a log beside itself with its old key's fingerprint, never over another file. */
async function renameAside(store: StateStore, path: string, oldKey: string): Promise<string> {
  const fingerprint = oldKey.split("@")[0]!.replace(/^[a-z]+-/u, "").split("-")[0]!.replace(/[^0-9a-z]/giu, "") || "old";
  const stem = path.replace(/\.jsonl$/u, "");
  let to = stem + "." + fingerprint + ".jsonl";
  for (let n = 2; (await store.read(to)) !== null; n++) to = stem + "." + fingerprint + "-" + n + ".jsonl";
  await store.rename(path, to);
  return to;
}

/**
 * A call log none of whose calls carry this job's key: it was written by an earlier version of
 * the stage, whose calls this version cannot replay (the problem-set log of before, keyed by the
 * whole concept list and the library's sources). It is renamed with its old fingerprint, never
 * deleted, and its calls are asked again. A log with this job's key, even beside other keys, is
 * left where it is. Resolves where it went, or undefined.
 */
export async function setAsideEarlierVersion(o: { store: StateStore; path: string; key: string; say: (line: string) => void; what: string }): Promise<string | undefined> {
  const text = await o.store.read(o.path);
  if (text === null) return undefined;
  const keys = [...new Set(readCalls(text).flatMap((l) => (l.type === "intent" ? [l.key] : [])))];
  if (keys.length === 0 || keys.includes(o.key)) return undefined;
  const to = await renameAside(o.store, o.path, keys[0]!);
  o.say("The " + o.what + " call log was written by an earlier version of this stage; it was set aside as " + basename(to) + " and its calls are asked again.");
  return to;
}

export interface SetAsideOptions {
  store: StateStore;
  path: string;
  /** This run's key, from graphLogKey. */
  key: string;
  /** The key without its sources: a log written under it alone is this job's, from before keys named the sources. */
  base: string;
  graph: Graph;
  /** One line to the person when a log is set aside. */
  say: (line: string) => void;
  /** What the log is, for that line: "curriculum" or "games". */
  what: string;
  /** A part of the key that must be the same in the old key, when it names its sources: the settings besides the graph. */
  settings?: string;
}

/**
 * A call log written for a smaller library: its graph held only some of this graph's sources,
 * and none other. Then the books grew, the old answers fit the old graph only, and the log is
 * renamed with the old graph's fingerprint (never deleted) so the run asks again. A log that
 * differs in any other way is left where it is, and opening it refuses as before.
 */
export async function setAsideIfLibraryGrew(o: SetAsideOptions): Promise<string | undefined> {
  const text = await o.store.read(o.path);
  if (text === null) return undefined;
  const lines = readCalls(text);
  const keys = [...new Set(lines.flatMap((l) => (l.type === "intent" ? [l.key] : [])))];
  const foreign = keys.filter((k) => k !== o.key && k !== o.base);
  // None: the log is this job's. Several, or this job's lines mixed with another's: not a plain grown library.
  if (foreign.length !== 1 || foreign.length !== keys.length) return undefined;
  const old = foreign[0]!;
  if (o.settings !== undefined && old.includes("@") && !old.split("@")[0]!.endsWith("-" + o.settings)) return undefined;
  const was = oldSources(old, lines);
  const now = new Set(sourceIds(o.graph));
  if (was === undefined || was.size >= now.size || ![...was].every((s) => now.has(s))) return undefined;
  const to = await renameAside(o.store, o.path, old);
  const added = [...now].filter((s) => !was.has(s));
  o.say("The " + o.what + " call log was written for a smaller library (" + [...was].sort().join(", ") + "); the library now adds " + added.join(", ")
    + "; the log was set aside as " + basename(to) + " and its calls are asked again.");
  return to;
}
