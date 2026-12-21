// Test support: every temp folder a test makes is removed when the process exits.
// A shots folder is kept (and its path printed) only when the run failed.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Where test temp folders go. Walks up from startDir to the first folder holding lara.local.json (git-ignored);
 * a string at test.tmp there is the base (made if missing), and its leftover lara-* children older than a day
 * (killed runs) are removed. No file, bad JSON, no key or any error: fallback, and nothing is removed there.
 */
export function resolveTestTmp(startDir: string, now: number, fallback: string): string {
  try {
    let dir = startDir;
    while (!existsSync(join(dir, "lara.local.json"))) {
      const up = dirname(dir);
      if (up === dir) return fallback;
      dir = up;
    }
    const base = (JSON.parse(readFileSync(join(dir, "lara.local.json"), "utf8")) as { test?: { tmp?: unknown } } | null)?.test?.tmp;
    if (typeof base !== "string" || base === "") return fallback;
    mkdirSync(base, { recursive: true });
    for (const name of readdirSync(base)) {
      if (!name.startsWith("lara-")) continue;
      try {
        if (now - statSync(join(base, name)).mtimeMs > 24 * 3600 * 1000) rmSync(join(base, name), { recursive: true, force: true });
      } catch {}
    }
    return base;
  } catch {
    return fallback;
  }
}

let cachedBase: string | undefined;

/** The folder test temp folders are made in: the configured one (lara.local.json, test.tmp) or the system's. */
export function testTmpBase(): string {
  return (cachedBase ??= resolveTestTmp(import.meta.dir, Date.now(), tmpdir()));
}

const always = new Set<string>();
const onFail = new Set<string>();
let armed = false;

/** Removes everything made so far. Test files call it from afterAll; bun test does not fire exit handlers. */
export function removeTempDirs(): void {
  for (const d of always) rmSync(d, { recursive: true, force: true });
  always.clear();
  for (const d of onFail) rmSync(d, { recursive: true, force: true });
  onFail.clear();
}

function arm(): void {
  if (armed) return;
  armed = true;
  process.on("exit", (code) => {
    for (const d of always) rmSync(d, { recursive: true, force: true });
    for (const d of onFail) {
      if (code === 0) rmSync(d, { recursive: true, force: true });
      else console.error("kept for inspection: " + d);
    }
  });
}

export function tempDirSync(prefix: string): string {
  const d = mkdtempSync(join(testTmpBase(), prefix));
  always.add(d);
  arm();
  return d;
}

export async function tempDir(prefix: string): Promise<string> {
  return tempDirSync(prefix);
}

/** A screenshots folder nobody asked for: removed at exit unless the run failed. */
export function shotsDirSync(prefix: string): string {
  const d = mkdtempSync(join(testTmpBase(), prefix));
  onFail.add(d);
  arm();
  return d;
}

export async function shotsDir(prefix: string): Promise<string> {
  return shotsDirSync(prefix);
}
