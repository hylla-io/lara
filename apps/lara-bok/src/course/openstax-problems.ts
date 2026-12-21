/**
 * lara-bok course openstax-problems: the OpenStax part of a built course made workable from the
 * books' own items (openstax/book-problems.ts), in place, with no model and no call. Reads
 * course.json, the items files it points at, course-graph.json and held.json; writes the graph
 * and the held list, each after a dated copy of it as it was (the first of that day is kept), each
 * through the store (a temporary file renamed over). Run again, it finds nothing to change and
 * writes nothing. With dryRun it only reports.
 */
import { join } from "node:path";
import { checkGraph, parseGraph, toJson } from "karta";
import type { StateStore } from "../state.ts";
import { readItemsFile } from "../openstax/source-items.ts";
import { type BookSource, bookProblems, formatBookProblems, releaseHeld } from "../openstax/book-problems.ts";
import { readCourseFile } from "./course.ts";
import type { Held } from "./pieces.ts";

/** The copy of a file kept before the pass first changes it on a day: "course-graph.pre-openstax-problems.2026-12-20.bak.json". */
export const openstaxBackup = (file: string, day: string): string => file.replace(/\.json$/u, "") + ".pre-openstax-problems." + day + ".bak.json";

export interface OpenstaxProblemsDeps {
  readText(path: string): Promise<string>;
  store: StateStore;
  now(): number;
}

export async function openstaxProblemsCourse(dir: string, deps: OpenstaxProblemsDeps, o: { dryRun: boolean }): Promise<{ lines: string[]; wrote: string[] }> {
  const course = readCourseFile(await deps.readText(join(dir, "course.json")));
  const graphPath = join(dir, "course-graph.json");
  const text = await deps.store.read(graphPath);
  if (text === null) throw new Error("lara-bok: " + graphPath + " is not there; build the course first");
  const parsed = parseGraph(text);
  if (!parsed.ok) throw new Error("lara-bok: " + graphPath + " does not read as a graph: " + (parsed.faults[0]?.message ?? ""));
  const graph = parsed.value;
  const books: BookSource[] = [];
  for (const b of course.books) {
    if (b.statementsFrom === undefined) continue;
    const file = readItemsFile(await deps.readText(join(dir, b.statementsFrom)), b.statementsFrom);
    // The graph's source carries the credit the course wrote; course.json's is the same book.
    books.push({ source: graph.sources.find((s) => s.id === b.source.id) ?? b.source, file });
  }
  const r = bookProblems(graph, books);
  const heldPath = join(dir, "held.json");
  const heldText = await deps.store.read(heldPath);
  const heldDoc = heldText === null ? null : (JSON.parse(heldText) as { held?: Held[] } & Record<string, unknown>);
  const before = Array.isArray(heldDoc?.held) ? heldDoc.held : [];
  const h = releaseHeld(before, r.posed);
  const lines = formatBookProblems(r.reports);
  const ours = new Set(books.map((b) => b.source.id));
  lines.push("Held for a person: " + h.released.length + " of " + before.filter((x) => x.reason === "thin-statement" && x.book !== undefined && ours.has(x.book)).length
    + " thin-statement entries of these books released, their problems now posed.");
  const faults = checkGraph(r.graph);
  if (faults.length > 0) {
    lines.push("The graph would not check (" + faults.length + " faults, first: " + faults[0]!.message + "); nothing was written.");
    return { lines, wrote: [] };
  }
  if (o.dryRun) {
    lines.push("Dry run: nothing was written.");
    return { lines, wrote: [] };
  }
  const day = new Date(deps.now()).toISOString().slice(0, 10);
  const wrote: string[] = [];
  const keep = async (path: string, old: string, next: string): Promise<void> => {
    const backup = openstaxBackup(path, day);
    if ((await deps.store.read(backup)) === null) await deps.store.write(backup, old);
    await deps.store.write(path, next);
    wrote.push(path);
  };
  if (r.changed) await keep(graphPath, text, toJson(r.graph));
  if (h.released.length > 0 && heldText !== null) await keep(heldPath, heldText, JSON.stringify({ ...heldDoc, held: h.held }, null, 2) + "\n");
  lines.push(wrote.length === 0 ? "Nothing to change: every problem was already posed from its item." : "Wrote " + wrote.join(" and ") + "; each as it was is beside it, .pre-openstax-problems." + day + ".bak.json.");
  return { lines, wrote };
}
