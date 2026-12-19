/** Kept explainers in the search answer: a group of their own beside the notebook's hits and the concepts, by words. */
import { expect, test } from "bun:test";
import { openChangeLog } from "./changelog.ts";
import { createPageStore } from "./pages.ts";
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

async function api(explainers?: () => Promise<{ id: string; title: string; text: string }[]>) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const newId = counterIds();
  const pages = createPageStore({ log, now: () => 1, newId });
  await pages.ensureFirst();
  const a = createSectionsApi({ sections: createSectionStore({ log, now: () => 1, newId }), log, pages, ...(explainers !== undefined ? { explainers } : {}) });
  return async (q: string) => ((await (await a.get("/api/search", new URLSearchParams({ q })))!.json()) as Record<string, unknown>);
}

test("an explainer's steps are found by their words; the answer names it by id and title", async () => {
  const search = await api(async () => [{ id: "x1", title: "Limits", text: "Limits\nValues head for a number.\nNear the point, not at it." }]);
  const answer = await search("near point");
  expect(answer.explainers).toEqual([{ id: "x1", title: "Limits", snippet: expect.stringContaining("Near the point, not at it."), score: expect.any(Number), by: "words" }]);
  expect((await search("giraffe")).explainers).toEqual([]);
});

test("a server with no explainers answers as before, with no such group", async () => {
  const search = await api();
  expect("explainers" in (await search("near"))).toBe(false);
});
