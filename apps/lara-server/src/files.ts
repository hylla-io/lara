/**
 * A small private text file replaced whole: written to a temporary name (mode 0600, in a folder
 * of mode 0700), flushed to disk, then renamed over the old one, so a crash leaves the old file
 * or the new one, never half of either.
 *
 * Writers of one file take turns: every write of a path waits for the one before it (in this
 * process), so the last write asked for is the one kept, and each write has a temporary name of its
 * own, so two writers never share one half-written file.
 */
import { randomBytes } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

export interface TextFile {
  /** The whole text, or null when the file does not exist. */
  read(): Promise<string | null>;
  /** Replaces the file whole, mode 0600. */
  write(text: string): Promise<void>;
}

/** The last write asked for each path, in this process: the next one waits for it. */
const turns = new Map<string, Promise<void>>();
let written = 0;

async function replace(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + ".tmp-" + process.pid + "-" + ++written + "-" + randomBytes(4).toString("hex");
  try {
    const handle = await open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(text, "utf8");
      await handle.chmod(0o600);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

export function privateTextFile(path: string): TextFile {
  const key = resolve(path);
  return {
    async read() {
      try {
        return await readFile(path, "utf8");
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
    },
    write(text) {
      const before = turns.get(key) ?? Promise.resolve();
      const mine = before.catch(() => undefined).then(() => replace(path, text));
      const settled = mine.catch(() => undefined);
      turns.set(key, settled);
      void settled.then(() => {
        if (turns.get(key) === settled) turns.delete(key);
      });
      return mine;
    },
  };
}
