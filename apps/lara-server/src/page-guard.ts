/**
 * A removed page takes no writes from this server: every write of the page's own (Safari's strokes, sections, regions,
 * text, a conversion, the agent) goes through the log's appendLocal, and here a write of a page-write kind on a removed
 * page is refused with PageRemovedError before it is stored; /api/ answers it 409 "page-removed" with plain words.
 *
 * A page or project deleted for good (lara-delat purge.ts) takes nothing at all from this server: any entry of it but
 * the purge (a write, a view, a restore, a preview or pin) is refused with PagePurgedError or ProjectPurgedError; /api/
 * answers 409 "page-purged" or "project-purged". What was written is not thrown away: its entries go to the safety copy
 * beside the log first (changelog.ts keepLate), kept 30 days as the note itself is. A view, a preview, a pin, a remove or
 * a restore carries no writing and is not kept.
 *
 * What another device pushes by /sync/push is not refused: a device's write the remove had not seen keeps the page
 * (lara-delat page-life.ts), and a device refuses writes on a page it holds as removed itself (lara-sida log-board.ts).
 * An entry it pushes for a page deleted for good is stored as its stub alone, its own line in the safety copy
 * (changelog.ts), so it brings nothing back and is not lost.
 */
import { type Entry, isPageMark, isPageRemoved, isPageWriteKind, isProjectKind, ownerOf, pageOfEntry, PageRemovedError, purgedRefusal, stubbedKind } from "lara-delat";
import type { ChangeLog } from "./changelog.ts";

/** Whether the page is removed now, from the log's index and its remove entries. */
export async function pageRemovedNow(log: Pick<ChangeLog, "rows" | "select">, page: string): Promise<boolean> {
  const marks = (await log.select((r) => r.page === page && isPageMark(r.kind))).map((x) => x.entry);
  return isPageRemoved(log.rows(), marks, page);
}

/** The log, with appendLocal refusing writes on removed pages and anything for what was deleted for good; everything else as it was. */
export function guardRemovedPages(log: ChangeLog): ChangeLog {
  const gone = (e: Entry, turn: { ownerPurged(owner: string): boolean }): string | null => {
    const owner = stubbedKind(e.kind) ? ownerOf(e.kind, e.payload) : null;
    return owner !== null && turn.ownerPurged(owner) ? owner : null;
  };
  return {
    ...log,
    async appendLocal(build) {
      /** The writing refused because its owner was deleted for good. */
      let late: Entry[] = [];
      const marks: Entry[] = (await log.select((r) => r.page !== null && isPageMark(r.kind))).map((x) => x.entry);
      const written = log.appendLocal((turn) => {
        const out = build(turn);
        const refused = out.filter((e) => gone(e, turn) !== null);
        if (refused.length > 0) {
          late = refused.filter((e) => isPageWriteKind(e.kind) || isProjectKind(e.kind));
          throw purgedRefusal(gone(refused[0]!, turn)!);
        }
        if (marks.length === 0) return out;
        const rows = log.rows();
        for (const e of out) {
          if (!isPageWriteKind(e.kind)) continue;
          const page = pageOfEntry(e);
          if (page !== null && isPageRemoved(rows, marks, page)) throw new PageRemovedError(page);
        }
        return out;
      });
      try {
        return await written;
      } catch (e) {
        // Kept before the refusal is answered: a copy that cannot be written fails the request, so the sender tries again.
        if (late.length > 0) await log.keepLate(late);
        throw e;
      }
    },
  };
}
