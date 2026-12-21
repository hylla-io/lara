/**
 * What the Mac made from a note, beside the change log, cleared once the note is deleted for good (lara-delat purge.ts):
 *
 * - search by meaning: the note's vectors, in the index in use and in every other model's folder, whether or not search
 *   by meaning is switched on (nothing is sent for it);
 * - the tutor: the talks asked at a part of the note, which hold its text; they are set aside first with the note's own
 *   safety copy (tutor-route.ts forgetNotes, changelog.ts keepLate) and go when it goes;
 * - the explainers made from a part of it: the copy of the note's text goes; the explainer, a thing of its own, stays;
 * - the file the note was imported from (data/<page>.jsonl, store.ts importLegacy), once the log gave its bytes back, and
 *   only when the log proves the import read this note's strokes from it (importedFrom): a file of that name that is
 *   anything else, a ledger say, is never touched.
 *
 * Search by words reads the live notes each time and keeps nothing; pictures and previews are the log's (blobs.ts).
 * Two things name no note, so nothing in them can be told to be this one's: what the tutor remembers about the learner
 * (he edits that himself) and the corrections the reader learned from (style.json).
 *
 * Run after each purge, at the start and every day: a clean that was cut short is finished by the next, and one with
 * nothing left to clear writes nothing.
 */
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { KIND_PAGE_PURGE } from "lara-delat";
import { type ChangeLog, nodeLogFiles } from "./changelog.ts";
import { forgetInFiles, nodeIndexFiles } from "./meaning.ts";
import { decodeReadingEvent, mayHoldReading } from "./reading-notes.ts";
import { importedFrom } from "./store.ts";

/** Whether an index item (karta docItems, meaning.ts toKarta) was made from one of these pages. readings: the ids every other page's readings have. */
export function madeFrom(pages: ReadonlySet<string>, readings: ReadonlySet<string>): (item: string) => boolean {
  return (item) => {
    const place = item.replace(/#\d+$/, "");
    for (const mark of ["reading:region:", "section:"]) {
      if (place.startsWith(mark)) return pages.has(place.slice(mark.length).split("/", 1)[0]!);
    }
    // An older reading's id names no page: it is dropped when no page left has it.
    return place.startsWith("reading:") && !readings.has(place.slice("reading:".length));
  };
}

export interface DerivedDeps {
  readonly dataDir: string;
  readonly log: Pick<ChangeLog, "rows" | "select" | "purgePending">;
  /** The open search index (meaning.ts Searcher.forget), and its folder's name; null when search by meaning is not set up. */
  readonly search: { readonly folder: string | null; readonly forget: (gone: (item: string) => boolean) => Promise<void> };
  /** tutor-route.ts and explainers.ts forgetNotes. */
  readonly tutor: (pages: ReadonlySet<string>) => Promise<void>;
  readonly explainers: (pages: ReadonlySet<string>) => Promise<void>;
  readonly say: (line: string) => void;
}

/** One clean at a time; each part apart, so one that fails leaves the rest done and is tried again the next day. */
export function derivedCleaner(deps: DerivedDeps): () => Promise<void> {
  let turn: Promise<void> = Promise.resolve();
  const part = async (what: string, run: () => Promise<unknown>): Promise<void> => {
    try {
      await run();
    } catch (e) {
      deps.say("lara-server: " + what + " of a note deleted for good could not be cleared; tried again tomorrow (" + (e as Error).name + ")");
    }
  };
  const clean = async (): Promise<void> => {
    const pages = new Set(deps.log.rows().flatMap((r) => (r.kind === KIND_PAGE_PURGE && r.page !== null ? [r.page] : [])));
    if (pages.size === 0) return;
    await part("the search index", async () => {
      const readings = new Set<string>();
      for (const { entry } of await deps.log.select((r) => mayHoldReading(r) && (r.page === null || !pages.has(r.page)))) {
        const event = decodeReadingEvent(entry);
        if (event !== null) readings.add(event.id);
      }
      const gone = madeFrom(pages, readings);
      await deps.search.forget(gone);
      const root = join(deps.dataDir, "search");
      const folders = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && d.name !== deps.search.folder);
      for (const d of folders) await forgetInFiles(nodeIndexFiles(join(root, d.name)), gone).catch(() => false);
    });
    await part("the tutor's talks", () => deps.tutor(pages));
    await part("the explainers' copies", () => deps.explainers(pages));
    // Its strokes are in the log's safety copy from the compaction on, for as long as that is kept.
    if (!deps.log.purgePending()) await part("the first file", async () => {
      for (const page of pages) if (await importedFrom({ dir: deps.dataDir, files: nodeLogFiles, log: deps.log, page })) await rm(join(deps.dataDir, page + ".jsonl"), { force: true });
    });
  };
  return () => (turn = turn.then(clean, clean));
}
