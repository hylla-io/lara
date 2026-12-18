/**
 * A small private text file replaced whole: written to a temporary name (mode 0600, in a folder
 * of mode 0700), flushed to disk, then renamed over the old one, so a crash leaves the old file
 * or the new one, never half of either.
 */
import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname } from "node:path";

export interface TextFile {
  /** The whole text, or null when the file does not exist. */
  read(): Promise<string | null>;
  /** Replaces the file whole, mode 0600. */
  write(text: string): Promise<void>;
}

export function privateTextFile(path: string): TextFile {
  return {
    async read() {
      try {
        return await readFile(path, "utf8");
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
    },
    async write(text) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const tmp = path + ".tmp-" + process.pid;
      const handle = await open(tmp, "w", 0o600);
      try {
        await handle.writeFile(text, "utf8");
        await handle.chmod(0o600);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(tmp, path);
    },
  };
}
