import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { stat, writeFile } from "node:fs/promises";

import { join } from "node:path";
import { readChoice, writeChoice } from "./settings.ts";

afterAll(removeTempDirs);

test("a written choice reads back; a missing or malformed file reads as none", async () => {
  const path = join(await tempDir("rost-settings-"), "rost", "voice.json");
  expect(await readChoice(path)).toBeNull();
  const choice = { voice: "mac:Samantha", speed: 1.1, chosenAt: "2026-12-18T12:00:00.000Z" };
  await writeChoice(path, choice);
  expect(await readChoice(path)).toEqual(choice);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  await writeFile(path, '{"voice": 3}');
  expect(await readChoice(path)).toBeNull();
});
