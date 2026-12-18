/** Reads every entry under a folder, dot files included, so a check sees all that is there. */
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface Tree {
  /** Plain files by relative path ("/" between parts). */
  readonly files: Map<string, Uint8Array>;
  /** Entries that are neither a file nor a folder (links, sockets), by relative path. */
  readonly odd: string[];
}

export async function readTreeAll(root: string): Promise<Tree> {
  const files = new Map<string, Uint8Array>();
  const odd: string[] = [];
  const walk = async (prefix: string): Promise<void> => {
    const names = (await readdir(join(root, prefix))).sort();
    for (const name of names) {
      const rel = prefix === "" ? name : prefix + "/" + name;
      const st = await lstat(join(root, rel));
      if (st.isDirectory()) await walk(rel);
      else if (st.isFile()) files.set(rel, new Uint8Array(await readFile(join(root, rel))));
      else odd.push(rel);
    }
  };
  await walk("");
  return { files, odd };
}
