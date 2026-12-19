/**
 * The search route and the switch for search by meaning, through the sections API with an
 * in-memory notebook and a fake embedder: the answer's groups, the switch (off until set, PUT
 * { on }), and the one plain fallback a page shows.
 */
import { expect, test } from "bun:test";
import { fakeEmbedder, ModelError } from "uttag";
import { openChangeLog } from "./changelog.ts";
import { type ConceptDoc, meaningSearcher, meaningSwitch, type Searcher } from "./meaning.ts";
import { createPageStore } from "./pages.ts";
import { createSectionStore } from "./sections.ts";
import { createSectionsApi } from "./sections-api.ts";
import { counterIds, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";

const CONCEPTS: ConceptDoc[] = [{ id: "c-derivative", title: "Derivative", gist: "The rate at which a function changes.", aliases: [] }];

async function setup(options: { searcher?: (docs: () => Promise<never[]>, enabled: () => Promise<boolean>) => Promise<Searcher>; switchFile?: boolean } = {}) {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const newId = counterIds();
  const pages = createPageStore({ log, now: () => 1, newId });
  await pages.ensureFirst();
  const sw = meaningSwitch(memoryTextFile());
  const searcher = options.searcher ? await options.searcher(async () => [], () => sw.get()) : undefined;
  const api = createSectionsApi({
    sections: createSectionStore({ log, now: () => 1, newId }),
    log,
    pages,
    concepts: async () => CONCEPTS,
    ...(searcher !== undefined ? { searcher } : {}),
    ...(options.switchFile !== false ? { meaningSwitch: sw } : {}),
  });
  const get = async (path: string) => {
    const url = new URL("http://x" + path);
    const r = (await api.get(url.pathname, url.searchParams))!;
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const put = async (path: string, body: string) => {
    const r = (await api.put(path, body))!;
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { get, put, sw };
}

test("the answer has two groups: notebook hits and concepts; concepts are found by their words with no embedder", async () => {
  const s = await setup();
  expect((await s.get("/api/search?q=rate")).body).toEqual({
    hits: [],
    concepts: [{ id: "c-derivative", title: "Derivative", gist: "The rate at which a function changes.", score: 0.016393, by: "words" }],
    meaning: "off",
    fallback: null,
  });
});

test("the switch: off until set; PUT { on } sets it; anything else is refused", async () => {
  const s = await setup();
  expect(await s.sw.get()).toBe(false);
  expect(await s.put("/api/search/meaning", '{"on":true}')).toEqual({ status: 200, body: { on: true } });
  expect(await s.sw.get()).toBe(true);
  for (const bad of ["{}", '{"on":"yes"}', '{"on":true,"x":1}', "nope"]) expect((await s.put("/api/search/meaning", bad)).status).toBe(400);
  const none = await setup({ switchFile: false });
  expect((await none.put("/api/search/meaning", '{"on":true}')).status).toBe(404);
});

test("switched on with no embedder set up: words answer, and the answer says meaning is not ready", async () => {
  const s = await setup();
  await s.put("/api/search/meaning", '{"on":true}');
  expect((await s.get("/api/search?q=rate")).body.fallback).toBe("not-ready");
  expect((await s.get("/api/search?q=rate&mode=words")).body.fallback).toBeNull();
});

test("with an embedder: off sends nothing; switched on with the service offline, nothing is indexed and words answer, saying so", async () => {
  const offline = new ModelError({ kind: "unreachable", message: "offline" });
  const fake = fakeEmbedder({ failOn: { 1: offline, 2: offline, 3: offline } });
  let made: Searcher | undefined;
  const s = await setup({
    searcher: async (docs, enabled) => (made = await meaningSearcher({ embedder: fake, files: { read: async () => null, write: async () => undefined }, docs, concepts: async () => CONCEPTS, enabled, schedule: (run) => (run(), () => undefined), log: () => undefined })),
  });
  expect((await s.get("/api/search?q=rate")).body).toMatchObject({ meaning: "off", fallback: null });
  expect(fake.requests).toHaveLength(0);
  await s.put("/api/search/meaning", '{"on":true}');
  await made!.idle();
  const answer = (await s.get("/api/search?q=rate")).body;
  expect(answer).toMatchObject({ meaning: "on", fallback: "building", concepts: [{ id: "c-derivative", by: "words" }] });
});
