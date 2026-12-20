import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, afterEach, expect, test } from "bun:test";
import { readdir, rm, stat } from "node:fs/promises";

import { join } from "node:path";
import { privateTextFile } from "./files.ts";

afterAll(removeTempDirs);

const made: string[] = [];
afterEach(async () => {
  for (const d of made.splice(0)) await rm(d, { recursive: true, force: true });
});

async function folder(): Promise<string> {
  const d = await tempDir("lara-files-");
  made.push(d);
  return d;
}

test("a write replaces the file whole, mode 0600, and leaves no temporary file", async () => {
  const dir = await folder();
  const path = join(dir, "inner", "a.json");
  const f = privateTextFile(path);
  expect(await f.read()).toBeNull();
  await f.write("one");
  await f.write("two");
  expect(await f.read()).toBe("two");
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(await readdir(join(dir, "inner"))).toEqual(["a.json"]);
});

test("many writers of one file at once: none fails, the last asked wins whole, no temporary file is left", async () => {
  const dir = await folder();
  const path = join(dir, "shared.json");
  // Each writer holds its own handle on the same path, as two routes of one server do.
  const texts = Array.from({ length: 24 }, (_, i) => JSON.stringify({ writer: i, pad: "x".repeat(4096 + i) }));
  const results = await Promise.allSettled(texts.map((t) => privateTextFile(path).write(t)));
  expect(results.filter((r) => r.status === "rejected")).toEqual([]);
  expect(await privateTextFile(path).read()).toBe(texts[texts.length - 1]!);
  expect(await readdir(dir)).toEqual(["shared.json"]);
});

test("a failed write does not stop the next one of the same file", async () => {
  const dir = await folder();
  const path = join(dir, "f.json");
  const f = privateTextFile(path);
  // A file where the folder should be makes the first write fail.
  await privateTextFile(join(dir, "blocker")).write("x");
  const bad = privateTextFile(join(dir, "blocker", "f.json"));
  const [a, b] = await Promise.allSettled([bad.write("no"), f.write("yes")]);
  expect(a.status).toBe("rejected");
  expect(b.status).toBe("fulfilled");
  expect(await f.read()).toBe("yes");
});
