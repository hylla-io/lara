/**
 * A removed page takes no writes from this server: every write of the page's own (Safari's strokes, sections, regions,
 * text, a conversion, the agent) goes through the log's appendLocal, and here a write of a page-write kind on a removed
 * page is refused with PageRemovedError before it is stored; /api/ answers it 409 "page-removed" with plain words.
 *
 * A page or project deleted for good (lara-delat purge.ts) takes nothing at all from this server: any entry of it but
 * the purge (a write, a view, a restore, a preview or pin) is refused with PagePurgedError or ProjectPurgedError; /api/
 * answers 409 "page-purged" or "project-purged".
 *
 * What another device pushes by /sync/push is not refused: a device's write the remove had not seen keeps the page
 * (lara-delat page-life.ts), and a device refuses writes on a page it holds as removed itself (lara-sida log-board.ts).
 * An entry it pushes for a page deleted for good is stored as its stub alone (changelog.ts), so it brings nothing back.
 */
import { type Entry, isPageMark, isPageRemoved, isPageWriteKind, ownerOf, pageOfEntry, PageRemovedError, purgedRefusal, stubbedKind } from "lara-delat";
import type { ChangeLog } from "./changelog.ts";

/** Whether the page is removed now, from the log's index and its remove entries. */
export async function pageRemovedNow(log: Pick<ChangeLog, "rows" | "select">, page: string): Promise<boolean> {
  const marks = (await log.select((r) => r.page === page && isPageMark(r.kind))).map((x) => x.entry);
  return isPageRemoved(log.rows(), marks, page);
}

/** The log, with appendLocal refusing writes on removed pages and anything for what was deleted for good; everything else as it was. */
export function guardRemovedPages(log: ChangeLog): ChangeLog {
  return {
    ...log,
    async appendLocal(build) {
      const marks: Entry[] = (await log.select((r) => r.page !== null && isPageMark(r.kind))).map((x) => x.entry);
      return log.appendLocal((turn) => {
        const out = build(turn);
        for (const e of out) {
          if (!stubbedKind(e.kind)) continue;
          const owner = ownerOf(e.kind, e.payload);
          if (owner !== null && turn.ownerPurged(owner)) throw purgedRefusal(owner);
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
    },
  };
}
