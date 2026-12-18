/**
 * Keeps generated files out of a git repository: a folder lara-rost writes (the cache and ledger, or
 * narration clips) may not sit inside a git work tree unless git ignores it, so it can never be committed.
 * git is asked through the injected Runner, so tests pass a fake.
 */
import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { Runner } from "./edges.ts";

export const GIT = "/usr/bin/git";

export class TrackedPathError extends Error {
  constructor(readonly path: string, what: string) {
    super(
      `lara-rost: refused: the ${what} folder ${path} is inside a git work tree and git does not ignore it; choose a folder outside the repository, or one git ignores`,
    );
  }
}

/** The path itself when it exists, else its nearest existing parent. */
export async function nearestExisting(path: string, isDir: (p: string) => Promise<boolean> = defaultIsDir): Promise<string> {
  let at = resolve(path);
  for (;;) {
    if (await isDir(at)) return at;
    const up = dirname(at);
    if (up === at) return at;
    at = up;
  }
}

async function defaultIsDir(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Resolves when path is outside every git work tree, or git ignores it; throws TrackedPathError otherwise.
 * what names the folder in the message, such as "data" or "out".
 */
export async function refuseTrackedPath(
  path: string,
  what: string,
  run: Runner,
  isDir: (p: string) => Promise<boolean> = defaultIsDir,
): Promise<void> {
  const abs = resolve(path);
  const from = await nearestExisting(abs, isDir);
  const inside = await run([GIT, "-C", from, "rev-parse", "--is-inside-work-tree"]);
  if (inside.exitCode !== 0 || inside.stdout.trim() !== "true") return;
  const ignored = await run([GIT, "-C", from, "check-ignore", "-q", "--", abs]);
  if (ignored.exitCode === 0) return;
  if (ignored.exitCode === 1) throw new TrackedPathError(abs, what);
  const detail = ignored.stderr.trim().split("\n")[0] ?? "";
  throw new Error(`lara-rost: could not ask git whether ${abs} is ignored (exit ${ignored.exitCode})${detail ? ": " + detail : ""}`);
}
