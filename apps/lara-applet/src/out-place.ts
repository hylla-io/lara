/**
 * Where pack may write: outside any git work tree, or inside one only where git ignores the path
 * and tracks nothing under it, so a bundle never lands among tracked files.
 */
import { realpath, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";

export interface GitAnswer {
  readonly code: number;
  readonly stdout: string;
}

/** Runs git with an argument list (no shell); a test gives a fake. */
export type GitRunner = (args: readonly string[]) => Promise<GitAnswer>;

export type OutCheck = { readonly ok: true; readonly path: string } | { readonly ok: false; readonly reason: string };

/** The real path out would have: its nearest existing folder made real, then the rest. */
export async function realOut(out: string): Promise<{ readonly existing: string; readonly path: string }> {
  let existing = resolve(out);
  const rest: string[] = [];
  for (;;) {
    try {
      if ((await stat(existing)).isDirectory()) break;
    } catch {
      // Not there yet: climb to the parent.
    }
    const up = dirname(existing);
    if (up === existing) break;
    rest.unshift(existing.slice(up.length).replace(/^\//, ""));
    existing = up;
  }
  const real = await realpath(existing);
  return { existing: real, path: rest.length === 0 ? real : join(real, ...rest) };
}

export async function checkOutPlace(out: string, git: GitRunner): Promise<OutCheck> {
  const { existing, path } = await realOut(out);
  const top = await git(["-C", existing, "rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return { ok: true, path };
  const root = await realpath(top.stdout.trim());
  const rel = relative(root, path);
  if (rel === "" || rel.startsWith("..")) {
    return { ok: false, reason: path + " is the root of the git work tree " + root + "; pick a folder outside it or one git ignores" };
  }
  const ignored = await git(["-C", root, "check-ignore", "-q", "--no-index", "--", rel]);
  if (ignored.code !== 0) return { ok: false, reason: path + " is inside the git work tree " + root + " and git does not ignore it; pick a folder outside it or one git ignores" };
  const tracked = await git(["-C", root, "ls-files", "--", rel]);
  if (tracked.code !== 0 || tracked.stdout.trim() !== "") return { ok: false, reason: path + " holds files git tracks; pick another folder" };
  return { ok: true, path };
}
