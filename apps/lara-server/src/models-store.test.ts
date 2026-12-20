import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, describe, expect, test } from "bun:test";
import { rm, stat, readFile } from "node:fs/promises";

import { join } from "node:path";
import type { ModelsPatch } from "lara-delat";
import { privateTextFile, type TextFile } from "./files.ts";
import { createModelsStore, foldLoggedModels, type LoggedSetting } from "./models-store.ts";

afterAll(removeTempDirs);

function memoryFile(text: string | null = null): TextFile & { text: string | null } {
  const f = {
    text,
    async read() {
      return f.text;
    },
    async write(t: string) {
      f.text = t;
    },
  };
  return f;
}

function fakeLog() {
  const entries: LoggedSetting[] = [];
  let clock = 1000;
  return {
    entries,
    now: () => (clock += 10),
    add(patch: ModelsPatch, time: number) {
      entries.push({ entry: { kind: "settings.set", time, payload: { v: 1, patch: { models: patch } } } });
    },
  };
}

describe("the model choices store", () => {
  test("a saved patch is in the file and in the log; the file holds no key", async () => {
    const file = memoryFile();
    const log = fakeLog();
    const store = createModelsStore({ file, settingsEntries: async () => log.entries, appendToLog: async (p) => log.add(p, log.now()), now: log.now });
    expect(await store.get()).toEqual({});
    expect(await store.patch({ read: { model: "qwen/qwen3.8-27b", providers: ["wafer"] } })).toEqual({ read: { model: "qwen/qwen3.8-27b", providers: ["wafer"] } });
    expect(log.entries).toHaveLength(1);
    expect(JSON.parse(file.text!)).toMatchObject({ v: 1, models: { read: { model: "qwen/qwen3.8-27b", providers: ["wafer"] } } });
    expect(file.text).not.toMatch(/key|sk-/i);
    expect(await store.get()).toEqual({ read: { model: "qwen/qwen3.8-27b", providers: ["wafer"] } });
  });

  test("a newer change from another device, through the log, wins and is kept in the file", async () => {
    const file = memoryFile(JSON.stringify({ v: 1, at: 500, models: { tutor: { route: "claude-code" } } }));
    const log = fakeLog();
    log.add({ tutor: { route: "openrouter", model: "vendor/tutor" } }, 900);
    const store = createModelsStore({ file, settingsEntries: async () => log.entries, appendToLog: async () => undefined, now: () => 1000 });
    expect(await store.get()).toEqual({ tutor: { route: "openrouter", model: "vendor/tutor" } });
    expect(JSON.parse(file.text!).at).toBe(900);
  });

  test("an older log entry does not undo a newer save here", async () => {
    const file = memoryFile(JSON.stringify({ v: 1, at: 2000, models: { tutor: { route: "claude-code" } } }));
    const log = fakeLog();
    log.add({ tutor: { route: "openrouter", model: "vendor/tutor" } }, 900);
    const store = createModelsStore({ file, settingsEntries: async () => log.entries, appendToLog: async () => undefined, now: () => 1000 });
    expect(await store.get()).toEqual({ tutor: { route: "claude-code" } });
  });

  test("a file that does not read counts as no choices; a log entry that does not read changes nothing", async () => {
    const store = createModelsStore({ file: memoryFile("{not json"), settingsEntries: async () => [], appendToLog: async () => undefined, now: () => 1 });
    expect(await store.get()).toEqual({});
    expect(foldLoggedModels([{ entry: { kind: "settings.set", time: 5, payload: { v: 1, patch: { models: { read: { route: "nowhere" } } } } } }])).toBeNull();
    expect(foldLoggedModels([{ entry: { kind: "settings.set", time: 5, payload: { v: 1, patch: { ink: { keep: "keep" } } } } }])).toBeNull();
  });

  test("on disk the file is written whole with mode 0600", async () => {
    const dir = await tempDir("lara-models-store-");
    try {
      const path = join(dir, "models.json");
      const store = createModelsStore({ file: privateTextFile(path), settingsEntries: async () => [], appendToLog: async () => undefined, now: () => 1 });
      await store.patch({ fix: { model: "none" } });
      expect((await stat(path)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ v: 1, at: 1, models: { fix: { model: "none" } } });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
