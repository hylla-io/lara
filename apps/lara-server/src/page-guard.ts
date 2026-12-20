/**
 * A removed page takes no writes from this server: every write of the page's own (Safari's strokes, sections, regions,
 * text, a conversion, the agent) goes through the log's appendLocal, and here a write of a page-write kind on a removed
 * page is refused with PageRemovedError before it is stored; /api/ answers it 409 "page-removed" with plain words.
 *
 * What another device pushes by /sync/push is not refused: a device's write the remove had not seen keeps the page
 * (lara-delat page-life.ts), and a device refuses writes on a page it holds as removed itself (lara-sida log-board.ts).
 */
import { type Entry, isPageMark, isPageRemoved, isPageWriteKind, pageOfEntry, PageRemovedError } from "lara-delat";
import type { ChangeLog } from "./changelog.ts";

/** Whether the page is removed now, from the log's index and its remove entries. */
export async function pageRemovedNow(log: Pick<ChangeLog, "rows" | "select">, page: string): Promise<boolean> {
  const marks = (await log.select((r) => r.page === page && isPageMark(r.kind))).map((x) => x.entry);
  return isPageRemoved(log.rows(), marks, page);
}

/** The log, with appendLocal refusing writes on removed pages; everything else as it was. */
export function guardRemovedPages(log: ChangeLog): ChangeLog {
  return {
    ...log,
    async appendLocal(build) {
      const marks: Entry[] = (await log.select((r) => r.page !== null && isPageMark(r.kind))).map((x) => x.entry);
      return log.appendLocal((turn) => {
        const out = build(turn);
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
