/**
 * Taking notes out: GET /api/export?page=<id> answers one JSON document with the page, its
 * visible strokes, its readings and its sections; GET /api/export answers every page, one such document per
 * line (JSON lines), made page by page as the reader takes them so a large notebook is never
 * held in memory whole.
 */
import { isPageId } from "lara-delat";
import type { PageStore, PageSummary } from "./pages.ts";
import type { ReadingRecord, ReadingStore } from "./readings.ts";
import type { Section, SectionStore } from "./sections.ts";
import type { PageStrokes, StrokeStore } from "./store.ts";

export const API_EXPORT = "/api/export";
export const EXPORT_VERSION = 1;

export interface PageExport {
  readonly v: typeof EXPORT_VERSION;
  readonly page: PageSummary;
  readonly strokes: PageStrokes["strokes"];
  readonly readings: readonly ReadingRecord[];
  /** In order; a page with strokes and no sections has its one implicit ink section. Added in version 1 without a bump: a reader that does not know it skips it. */
  readonly sections: readonly Section[];
}

export interface ExportDeps {
  readonly pages: Pick<PageStore, "list">;
  readonly strokes: Pick<StrokeStore, "list">;
  readonly readings: Pick<ReadingStore, "list">;
  readonly sections: Pick<SectionStore, "list">;
  readonly log: (line: string) => void;
}

export interface Exporter {
  /** One page's document; null when no page has the id. */
  page(id: string): Promise<PageExport | null>;
  /** The GET /api/export response for this query. */
  get(query: URLSearchParams): Promise<Response>;
}

const HEADERS = { "Cache-Control": "no-store" };
const problem = (status: number, error: string, message: string): Response =>
  new Response(JSON.stringify({ error, message }), { status, headers: { ...HEADERS, "Content-Type": "application/json" } });

export function createExporter(deps: ExportDeps): Exporter {
  const documentOf = async (page: PageSummary): Promise<PageExport> => {
    const [{ strokes }, readings, sections] = await Promise.all([deps.strokes.list(page.id), deps.readings.list(page.id), deps.sections.list(page.id)]);
    return { v: EXPORT_VERSION, page, strokes, readings, sections };
  };

  const page = async (id: string): Promise<PageExport | null> => {
    if (!isPageId(id)) return null;
    const found = (await deps.pages.list()).find((p) => p.id === id);
    return found ? documentOf(found) : null;
  };

  const everything = async (): Promise<Response> => {
    const pages = await deps.pages.list();
    const encoder = new TextEncoder();
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const summary = pages[next++];
        if (summary === undefined) return controller.close();
        try {
          controller.enqueue(encoder.encode(JSON.stringify(await documentOf(summary)) + "\n"));
        } catch (e) {
          deps.log("lara-server: the export stopped at page " + summary.id + " (" + (e as Error).name + ")");
          controller.error(e);
        }
      },
    });
    return new Response(body, {
      status: 200,
      headers: { ...HEADERS, "Content-Type": "application/jsonl; charset=utf-8", "Content-Disposition": 'attachment; filename="lara-notes.jsonl"' },
    });
  };

  return {
    page,
    async get(query) {
      const id = query.get("page");
      if (id === null) return everything();
      if (!isPageId(id)) return problem(400, "bad-request", "page must be a page id");
      const doc = await page(id);
      if (doc === null) return problem(404, "not-found", "no page has this id");
      return new Response(JSON.stringify(doc), {
        status: 200,
        headers: { ...HEADERS, "Content-Type": "application/json", "Content-Disposition": 'attachment; filename="lara-' + id + '.json"' },
      });
    },
  };
}
