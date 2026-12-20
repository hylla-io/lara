import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { realpath, rm } from "node:fs/promises";

import { join } from "node:path";
import { checkOutPlace, type GitRunner } from "./out-place.ts";

afterAll(removeTempDirs);

const roots: string[] = [];
afterAll(async () => {
  for (const d of roots) await rm(d, { recursive: true, force: true });
});

/** A fake git over a work tree at root: ignored paths start with one of the given prefixes. */
function fakeGit(root: string | null, ignored: readonly string[], tracked: readonly string[] = []): { git: GitRunner; calls: string[][] } {
  const calls: string[][] = [];
  const git: GitRunner = async (args) => {
    calls.push([...args]);
    const sub = args[2];
    if (sub === "rev-parse") return root === null || !args[1]!.startsWith(root) ? { code: 128, stdout: "" } : { code: 0, stdout: root + "\n" };
    const rel = args[args.length - 1]!;
    if (sub === "check-ignore") return { code: ignored.some((p) => rel.startsWith(p)) ? 0 : 1, stdout: "" };
    if (sub === "ls-files") return { code: 0, stdout: tracked.filter((t) => t.startsWith(rel)).join("\n") };
    return { code: 1, stdout: "" };
  };
  return { git, calls };
}

test("outside a work tree, an out folder is fine, even one not made yet", async () => {
  const d = await realpath(await tempDir("lara-applet-out-"));
  roots.push(d);
  const r = await checkOutPlace(join(d, "new", "bundle"), fakeGit(null, []).git);
  expect(r).toEqual({ ok: true, path: join(d, "new", "bundle") });
});

test("inside a work tree, only an ignored, untracked path is fine", async () => {
  const d = await realpath(await tempDir("lara-applet-out-"));
  roots.push(d);
  expect((await checkOutPlace(join(d, "dist", "applet"), fakeGit(d, ["dist"]).git)).ok).toBe(true);
  const notIgnored = await checkOutPlace(join(d, "apps", "x"), fakeGit(d, ["dist"]).git);
  expect(notIgnored.ok).toBe(false);
  if (!notIgnored.ok) expect(notIgnored.reason).toMatch(/does not ignore it/);
  const tracked = await checkOutPlace(join(d, "dist"), fakeGit(d, ["dist"], ["dist/kept.txt"]).git);
  expect(tracked.ok).toBe(false);
  if (!tracked.ok) expect(tracked.reason).toMatch(/tracks/);
  const atRoot = await checkOutPlace(d, fakeGit(d, []).git);
  expect(atRoot.ok).toBe(false);
});
