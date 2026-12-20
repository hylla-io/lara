import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import { emptyGraph } from "karta";
import { fileStore, loadState, memoryStore, saveState } from "./state.ts";
import type { JobState } from "./types.ts";

afterAll(removeTempDirs);

const dir = await tempDir("lara-bok-state-");
afterAll(() => rm(dir, { recursive: true, force: true }));

const state: JobState = {
  version: 1, key: "k", windowsDone: 2, graph: emptyGraph(), justifications: [], refused: [], usage: { calls: 2, inputTokens: 1, outputTokens: 1 },
};

describe("state", () => {
  test("fileStore saves and loads a state, making the folder, leaving no temporary file", async () => {
    const path = join(dir, "deep", "job.json");
    expect(await loadState(fileStore, path)).toBeNull();
    await saveState(fileStore, path, state);
    expect(await loadState(fileStore, path)).toEqual(state);
    expect(await Bun.file(`${path}.tmp`).exists()).toBe(false);
  });

  test("fileStore appends synced lines, making the folder", async () => {
    const path = join(dir, "job", "calls.jsonl");
    await fileStore.appendSynced(path, "a\n");
    await fileStore.appendSynced(path, "b\n");
    expect(await fileStore.read(path)).toBe("a\nb\n");
  });

  test("a file that is not a state is refused", async () => {
    const store = memoryStore();
    store.files.set("a", "{");
    store.files.set("b", '{"version":2}');
    store.files.set("c", JSON.stringify({ ...state, graph: { format: "other" } }));
    await expect(loadState(store, "a")).rejects.toThrow("not JSON");
    await expect(loadState(store, "b")).rejects.toThrow("version 1");
    await expect(loadState(store, "c")).rejects.toThrow("graph in the job state is broken");
  });
});
