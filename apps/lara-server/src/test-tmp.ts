// Test support: every temp folder a test makes is removed when the process exits.
// A shots folder is kept (and its path printed) only when the run failed.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  const d = mkdtempSync(join(tmpdir(), prefix));
  always.add(d);
  arm();
  return d;
}

export async function tempDir(prefix: string): Promise<string> {
  return tempDirSync(prefix);
}

/** A screenshots folder nobody asked for: removed at exit unless the run failed. */
export function shotsDirSync(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  onFail.add(d);
  arm();
  return d;
}

export async function shotsDir(prefix: string): Promise<string> {
  return shotsDirSync(prefix);
}
