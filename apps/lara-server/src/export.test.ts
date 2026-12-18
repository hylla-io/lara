import { expect, test } from "bun:test";
import { createExporter } from "./export.ts";
import type { PageSummary } from "./pages.ts";

const page = (id: string): PageSummary => ({ id, title: id, created: 1, updated: 1, strokes: 0 });

test("pages are read one at a time as the stream is taken", async () => {
  const asked: string[] = [];
  const exporter = createExporter({
    pages: { list: async () => [page("a"), page("b"), page("c")] },
    strokes: { list: async (id) => (asked.push(id), { strokes: [], skipped: 0 }) },
    readings: { list: async () => [] },
    sections: { list: async () => [] },
    log: () => undefined,
  });
  const reader = (await exporter.get(new URLSearchParams())).body!.getReader();
  await reader.read();
  // The stream may read one page ahead of the taker, never the whole notebook.
  expect(asked.length).toBeLessThan(3);
  expect(asked[0]).toBe("a");
  reader.releaseLock();
});

test("a page that fails to read ends the stream with an error, and says which page", async () => {
  const lines: string[] = [];
  const exporter = createExporter({
    pages: { list: async () => [page("a"), page("b")] },
    strokes: { list: async (id) => (id === "b" ? Promise.reject(new Error("disk")) : { strokes: [], skipped: 0 }) },
    readings: { list: async () => [] },
    sections: { list: async () => [] },
    log: (l) => lines.push(l),
  });
  const r = await exporter.get(new URLSearchParams());
  await expect(r.text()).rejects.toThrow();
  expect(lines).toEqual(["lara-server: the export stopped at page b (Error)"]);
});
