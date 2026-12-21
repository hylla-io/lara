/**
 * Files the devices sync (pictures, scans): one file per blob under data/blobs, named by the
 * sha256 of its bytes. A blob is checked against its name before it is kept.
 */
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isSha256Hex, MAX_BLOB_BYTES, sha256Hex } from "lara-delat";
import { CapError } from "./changelog.ts";

export interface BlobFiles {
  /** Every blob held and its size. */
  sizes(): Promise<Map<string, number>>;
  /** Stores bytes under a hash so a reader never sees half a file. */
  write(hash: string, bytes: Uint8Array): Promise<void>;
  read(hash: string): Promise<Uint8Array | null>;
  /** Moves a blob into the set-aside folder named at (RETIRED_PREFIX + at); nothing when it is not there. */
  retire?(hash: string, at: number): Promise<void>;
  /** The set-aside folders, by the time in their names. */
  retired?(): Promise<number[]>;
  /** Removes one set-aside folder and what it holds. */
  dropRetired?(at: number): Promise<void>;
}

/**
 * The folder beside the blobs where those freed by a compaction wait (lara-delat purge.ts): named by the time of the
 * compaction, which is the time in the name of the log's own copy (changelog.ts BACKUP_PREFIX), and kept as long.
 */
export const RETIRED_PREFIX = ".before-";

export function nodeBlobFiles(dir: string): BlobFiles {
  let count = 0;
  return {
    async sizes() {
      const out = new Map<string, number>();
      let names: string[] = [];
      try {
        names = await readdir(dir);
      } catch (e) {
        if ((e as { code?: string }).code !== "ENOENT") throw e;
      }
      for (const name of names) if (isSha256Hex(name)) out.set(name, (await stat(join(dir, name))).size);
      return out;
    },
    async write(hash, bytes) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = join(dir, ".tmp-" + hash + "-" + process.pid + "-" + count++);
      await writeFile(tmp, bytes, { mode: 0o600 });
      await chmod(tmp, 0o600);
      await rename(tmp, join(dir, hash));
    },
    async read(hash) {
      try {
        return new Uint8Array(await readFile(join(dir, hash)));
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
    },
    async retire(hash, at) {
      if (!isSha256Hex(hash)) return;
      const aside = join(dir, RETIRED_PREFIX + at);
      await mkdir(aside, { recursive: true, mode: 0o700 });
      try {
        await rename(join(dir, hash), join(aside, hash));
      } catch (e) {
        if ((e as { code?: string }).code !== "ENOENT") throw e;
      }
    },
    async retired() {
      let names: string[] = [];
      try {
        names = await readdir(dir);
      } catch (e) {
        if ((e as { code?: string }).code !== "ENOENT") throw e;
      }
      return names
        .filter((n) => n.startsWith(RETIRED_PREFIX))
        .map((n) => Number(n.slice(RETIRED_PREFIX.length)))
        .filter((n) => Number.isSafeInteger(n));
    },
    async dropRetired(at) {
      await rm(join(dir, RETIRED_PREFIX + at), { recursive: true, force: true });
    },
  };
}

/** A blob whose bytes do not match its name, or that is too large; the server answers 400. */
export class BlobInputError extends Error {
  override name = "BlobInputError";
}

export interface BlobStore {
  missing(hashes: readonly string[]): string[];
  put(hash: string, bytes: Uint8Array): Promise<"stored" | "had">;
  get(hash: string): Promise<Uint8Array | null>;
  bytes(): number;
  /** One blob's size in bytes, or null when it is not held. */
  size(hash: string): number | null;
  /**
   * Sets blobs aside that no entry names any more (a page deleted for good): out of the store, kept in a folder named
   * at until tidy removes it. Resolves how many were set aside. A store whose files cannot do it sets none aside.
   */
  retire(hashes: readonly string[], at: number): Promise<number>;
  /** Removes what was set aside keepMs or longer before now (a name that does not read, or reads later than now, stays). */
  tidy(now: number, keepMs: number): Promise<number>;
}

export async function openBlobStore(options: { files: BlobFiles; caps?: { maxBytes: number; otherBytes: () => number } }): Promise<BlobStore> {
  const sizes = await options.files.sizes();
  let total = 0;
  for (const s of sizes.values()) total += s;
  return {
    missing: (hashes) => hashes.filter((h, i) => !sizes.has(h) && hashes.indexOf(h) === i),
    async put(hash, bytes) {
      if (!isSha256Hex(hash)) throw new BlobInputError("the name must be 64 lower-case hex digits");
      if (bytes.length > MAX_BLOB_BYTES) throw new BlobInputError("a blob may be at most 32 MB");
      if ((await sha256Hex(bytes)) !== hash) throw new BlobInputError("the bytes do not match the hash");
      if (sizes.has(hash)) return "had";
      if (options.caps && total + bytes.length + options.caps.otherBytes() > options.caps.maxBytes) {
        throw new CapError("refused: this would pass the cap of " + options.caps.maxBytes + " stored bytes");
      }
      await options.files.write(hash, bytes);
      sizes.set(hash, bytes.length);
      total += bytes.length;
      return "stored";
    },
    get: (hash) => (isSha256Hex(hash) && sizes.has(hash) ? options.files.read(hash) : Promise.resolve(null)),
    bytes: () => total,
    size: (hash) => sizes.get(hash) ?? null,
    async retire(hashes, at) {
      const files = options.files;
      if (files.retire === undefined) return 0;
      let n = 0;
      for (const h of hashes) {
        const had = sizes.get(h);
        if (had === undefined) continue;
        await files.retire(h, at);
        sizes.delete(h);
        total -= had;
        n += 1;
      }
      return n;
    },
    async tidy(now, keepMs) {
      const files = options.files;
      if (files.retired === undefined || files.dropRetired === undefined) return 0;
      let n = 0;
      for (const at of await files.retired()) {
        if (at > now || now - at < keepMs) continue;
        await files.dropRetired(at);
        n += 1;
      }
      return n;
    },
  };
}
