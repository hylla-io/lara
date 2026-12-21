/**
 * lara-bok course openstax-problems: the OpenStax part of a built course made workable from the
 * books' own items (openstax/book-problems.ts), in place, with no model and no call; then every
 * teaching unit's problems made fresh from the graph as it now is (units.ts), and the games
 * checked against it. Reads course.json, the items files it points at, course-graph.json,
 * held.json, curriculum.json and games.json; writes those that change, each after a dated copy of
 * it as it was (the first of that day is kept), each through the store (a temporary file renamed
 * over). Problems an earlier run added are tied again by today's rules, so a course passed before
 * comes out as the course before any pass would. Run again, it finds nothing to change and writes
 * nothing. With dryRun it only reports.
 *
 * A book's figures are shown from its media folder (<book>/media beside the items file's web/, filled by
 * "openstax media"): a problem whose figures are all there, named in the folder's manifest, is no longer marked as
 * needing the book's figure; one whose figure is not there keeps the mark, and its page says the figure is not shown.
 */
import { join } from "node:path";
import { checkGraph, parseGraph, toJson } from "karta";
import type { StateStore } from "../state.ts";
import { readItemsFile } from "../openstax/source-items.ts";
import { MANIFEST, mediaDirOfItems, readManifest } from "../openstax/media.ts";
import { type BookSource, bookProblems, bookSections, conceptSections, formatBookProblems, problemSection, releaseHeld } from "../openstax/book-problems.ts";
import { readCourseFile } from "./course.ts";
import type { Held } from "./pieces.ts";
import type { Curriculum } from "./curriculum.ts";
import type { Games } from "./games.ts";
import { formatUnits, gamesInGraph, refreshUnits } from "./units.ts";

/** The copy of a file kept before the pass first changes it on a day: "course-graph.pre-openstax-problems.2026-12-20.bak.json". */
export const openstaxBackup = (file: string, day: string): string => file.replace(/\.json$/u, "") + ".pre-openstax-problems." + day + ".bak.json";

export interface OpenstaxProblemsDeps {
  readText(path: string): Promise<string>;
  /** The names in a folder (empty when it is not there): a book's media folder. Without it no figure counts as here. */
  listDir?(path: string): Promise<string[]>;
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
  /** Each book's media files that are here: in its folder and named in its manifest. */
  const here = new Map<string, Set<string>>();
  for (const b of course.books) {
    if (b.statementsFrom === undefined) continue;
    const file = readItemsFile(await deps.readText(join(dir, b.statementsFrom)), b.statementsFrom);
    // The graph's source carries the credit the course wrote; course.json's is the same book.
    books.push({ source: graph.sources.find((s) => s.id === b.source.id) ?? b.source, file });
    const media = mediaDirOfItems(join(dir, b.statementsFrom));
    const listed = deps.listDir === undefined ? [] : await deps.listDir(media);
    const manifest = listed.includes(MANIFEST) ? readManifest(await deps.readText(join(media, MANIFEST)).catch(() => null)) : null;
    here.set(b.source.id, new Set(manifest === null ? [] : listed.filter((n) => manifest.files[n] !== undefined)));
  }
  const r = bookProblems(graph, books, { media: (source, f) => here.get(source)?.has(f) ?? false });
  const heldPath = join(dir, "held.json");
  const heldText = await deps.store.read(heldPath);
  const heldDoc = heldText === null ? null : (JSON.parse(heldText) as { held?: Held[] } & Record<string, unknown>);
  const before = Array.isArray(heldDoc?.held) ? heldDoc.held : [];
  const h = releaseHeld(before, r.posed);
  const lines = formatBookProblems(r.reports);
  const ours = new Set(books.map((b) => b.source.id));
  lines.push("Held for a person: " + h.released.length + " of " + before.filter((x) => x.reason === "thin-statement" && x.book !== undefined && ours.has(x.book)).length
    + " thin-statement entries of these books released, their problems now posed.");
  // The units list the problems of the graph as it now is; the games keep only what it still holds.
  const curPath = join(dir, "curriculum.json");
  const gamesPath = join(dir, "games.json");
  const curText = await deps.store.read(curPath);
  const gamesText = await deps.store.read(gamesPath);
  let graph2 = r.graph;
  let curNext: Curriculum | null = null;
  let gamesNext: Games | null = null;
  let dropped: string[] = [];
  if (curText !== null) {
    const u = refreshUnits(r.graph, JSON.parse(curText) as Curriculum, {
      books: new Set(course.books.map((b) => b.source.id)), bookOrder: r.order, sections: { ofConcept: conceptSections(r.graph, books), ofProblem: problemSection, inChapter: bookSections(books) },
    });
    graph2 = u.graph;
    curNext = u.curriculum;
    lines.push(...formatUnits(u.report, []).slice(0, -1));
  } else lines.push("No curriculum.json: no units to fill.");
  if (gamesText !== null) {
    const gm = gamesInGraph(JSON.parse(gamesText) as Games, graph2);
    dropped = gm.dropped;
    if (dropped.length > 0) gamesNext = gm.games;
    lines.push(formatUnits({ tracks: [], empty: [] }, dropped).at(-1)!);
  }
  const faults = checkGraph(graph2);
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
  const graphNext = toJson(graph2);
  if (graphNext !== text) await keep(graphPath, text, graphNext);
  if (curNext !== null && curText !== null) {
    const next = JSON.stringify(curNext, null, 2) + "\n";
    if (next !== curText) await keep(curPath, curText, next);
  }
  if (gamesNext !== null && gamesText !== null) await keep(gamesPath, gamesText, JSON.stringify(gamesNext, null, 2) + "\n");
  if (h.released.length > 0 && heldText !== null) await keep(heldPath, heldText, JSON.stringify({ ...heldDoc, held: h.held }, null, 2) + "\n");
  lines.push(wrote.length === 0 ? "Nothing to change: the problems and the units are as this pass makes them." : "Wrote " + wrote.join(", ") + "; each as it was is beside it, .pre-openstax-problems." + day + ".bak.json.");
  return { lines, wrote };
}
