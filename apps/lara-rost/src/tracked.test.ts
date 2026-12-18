import { expect, test } from "bun:test";
import type { RunResult } from "./edges.ts";
import { GIT, nearestExisting, refuseTrackedPath, TrackedPathError } from "./tracked.ts";

/** A fake git: a repository at /repo that ignores /repo/data and everything under it. */
function fakeGit(options: { broken?: boolean } = {}) {
  const calls: string[][] = [];
  const run = async (argv: readonly string[]): Promise<RunResult> => {
    calls.push([...argv]);
    if (argv[0] !== GIT) return { exitCode: 127, stdout: "", stderr: "" };
    const from = argv[2] ?? "";
    const inRepo = from === "/repo" || from.startsWith("/repo/");
    if (argv[3] === "rev-parse") return inRepo ? { exitCode: 0, stdout: "true\n", stderr: "" } : { exitCode: 128, stdout: "", stderr: "fatal: not a git repository" };
    if (argv[3] === "check-ignore") {
      if (options.broken === true) return { exitCode: 128, stdout: "", stderr: "fatal: bad\nmore" };
      const path = argv.at(-1) ?? "";
      return { exitCode: path === "/repo/data" || path.startsWith("/repo/data/") ? 0 : 1, stdout: "", stderr: "" };
    }
    return { exitCode: 2, stdout: "", stderr: "" };
  };
  return Object.assign(run, { calls });
}

const dirs = new Set(["/", "/repo", "/repo/apps", "/repo/data", "/tmp"]);
const isDir = async (p: string) => dirs.has(p);

test("a folder outside any repository is fine", async () => {
  const git = fakeGit();
  await refuseTrackedPath("/tmp/rost/out", "out", git, isDir);
  expect(git.calls).toEqual([[GIT, "-C", "/tmp", "rev-parse", "--is-inside-work-tree"]]);
});

test("a git-ignored folder inside the repository is fine, even before it exists", async () => {
  await refuseTrackedPath("/repo/data/rost", "data", fakeGit(), isDir);
});

test("a folder inside the repository that git does not ignore is refused, by its path", async () => {
  const error = await refuseTrackedPath("/repo/apps/lara-rost/out", "out", fakeGit(), isDir).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(TrackedPathError);
  expect((error as Error).message).toContain("the out folder /repo/apps/lara-rost/out is inside a git work tree");
  await expect(refuseTrackedPath("/repo", "data", fakeGit(), isDir)).rejects.toBeInstanceOf(TrackedPathError);
});

test("a git that fails is an error, not a pass", async () => {
  await expect(refuseTrackedPath("/repo/apps/x", "data", fakeGit({ broken: true }), isDir)).rejects.toThrow("could not ask git");
});

test("the nearest existing folder is where git is asked from", async () => {
  expect(await nearestExisting("/repo/apps/a/b/c", isDir)).toBe("/repo/apps");
  expect(await nearestExisting("/nowhere/x", isDir)).toBe("/");
});
