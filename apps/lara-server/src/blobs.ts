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
  /** The set-aside blobs, of files that can set some aside; without it none is. */
  readonly aside?: AsideFiles;
}

/** The blobs set aside: a folder for each time, beside the blobs. */
export interface AsideFiles {
  /** Moves a blob into the folder named at (RETIRED_PREFIX + at); nothing when it is not there. */
  put(hash: string, at: number): Promise<void>;
  /** Moves it back among the blobs. */
  back(hash: string, at: number): Promise<void>;
  read(hash: string, at: number): Promise<Uint8Array | null>;
  /** Every folder, by the time in its name, and what each holds with its size. */
  list(): Promise<{ readonly at: number; readonly sizes: ReadonlyMap<string, number> }[]>;
  /** Removes one folder and what it holds. */
  drop(at: number): Promise<void>;
}

/**
 * The folder beside the blobs where those freed by a compaction wait (lara-delat purge.ts): named by the time of the
 * compaction, which is the time in the name of the log's own copy (changelog.ts BACKUP_PREFIX), and kept as long. One a
 * line names again (a copy of the note made on a device that was away) is brought back before its folder goes.
 */
export const RETIRED_PREFIX = ".before-";

export function nodeBlobFiles(dir: string): BlobFiles {
  let count = 0;
  const namesIn = async (d: string): Promise<string[]> => {
    try {
      return await readdir(d);
    } catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw e;
      return [];
    }
  };
  const sizesIn = async (d: string): Promise<Map<string, number>> => {
    const out = new Map<string, number>();
    for (const name of await namesIn(d)) if (isSha256Hex(name)) out.set(name, (await stat(join(d, name))).size);
    return out;
  };
  const read = async (path: string): Promise<Uint8Array | null> => {
    try {
      return new Uint8Array(await readFile(path));
    } catch (e) {
      if ((e as { code?: string }).code === "ENOENT") return null;
      throw e;
    }
  };
  const move = async (from: string, to: string): Promise<void> => {
    try {
      await rename(from, to);
    } catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw e;
    }
  };
  const folder = (at: number): string => join(dir, RETIRED_PREFIX + at);
  return {
    sizes: () => sizesIn(dir),
    async write(hash, bytes) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = join(dir, ".tmp-" + hash + "-" + process.pid + "-" + count++);
      await writeFile(tmp, bytes, { mode: 0o600 });
      await chmod(tmp, 0o600);
      await rename(tmp, join(dir, hash));
    },
    read: (hash) => read(join(dir, hash)),
    aside: {
      async put(hash, at) {
        if (!isSha256Hex(hash)) return;
        await mkdir(folder(at), { recursive: true, mode: 0o700 });
        await move(join(dir, hash), join(folder(at), hash));
      },
      async back(hash, at) {
        if (isSha256Hex(hash)) await move(join(folder(at), hash), join(dir, hash));
      },
      read: (hash, at) => read(join(folder(at), hash)),
      async list() {
        const times = (await namesIn(dir))
          .filter((n) => n.startsWith(RETIRED_PREFIX) && n.length > RETIRED_PREFIX.length)
          .map((n) => Number(n.slice(RETIRED_PREFIX.length)))
          .filter((n) => Number.isSafeInteger(n));
        const out: { at: number; sizes: Map<string, number> }[] = [];
        for (const at of times.sort((a, b) => a - b)) out.push({ at, sizes: await sizesIn(folder(at)) });
        return out;
      },
      drop: (at) => rm(folder(at), { recursive: true, force: true }),
    },
  };
}

/** A blob whose bytes do not match its name, or that is too large; the server answers 400. */
export class BlobInputError extends Error {
  override name = "BlobInputError";
}

export interface BlobStore {
  /** Those the Mac holds nowhere: one set aside is not missing. */
  missing(hashes: readonly string[]): string[];
  put(hash: string, bytes: Uint8Array): Promise<"stored" | "had">;
  /** Its bytes, set aside or not. */
  get(hash: string): Promise<Uint8Array | null>;
  bytes(): number;
  /** One blob's size in bytes, or null when it is not held (one set aside is not, until tidy brings it back). */
  size(hash: string): number | null;
  /** Whether any blob is set aside. */
  hasAside(): boolean;
  /**
   * Sets blobs aside that no entry names any more (a page deleted for good): out of the store, kept in a folder named
   * at until tidy removes it. Resolves how many were set aside. A store whose files cannot do it sets none aside.
   */
  retire(hashes: readonly string[], at: number): Promise<number>;
  /**
   * First brings back every blob set aside that named holds (every blob a line of the log names now), then removes what
   * was set aside keepMs or longer before now (a name that does not read, or reads later than now, stays). Resolves how
   * many folders went. Run it in the log's write turn (changelog.ts tidyCopies).
   */
  tidy(now: number, keepMs: number, named: ReadonlySet<string>): Promise<number>;
}

export async function openBlobStore(options: { files: BlobFiles; caps?: { maxBytes: number; otherBytes: () => number } }): Promise<BlobStore> {
  const sizes = await options.files.sizes();
  let total = 0;
  for (const s of sizes.values()) total += s;
  const files = options.files.aside;
  /** Each blob set aside: its folder's time (the newest, for one set aside twice) and its size. */
  const aside = new Map<string, { at: number; bytes: number }>();
  for (const f of (await files?.list()) ?? []) for (const [h, bytes] of f.sizes) if ((aside.get(h)?.at ?? -1) <= f.at) aside.set(h, { at: f.at, bytes });
  return {
    missing: (hashes) => hashes.filter((h, i) => !sizes.has(h) && !aside.has(h) && hashes.indexOf(h) === i),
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
    async get(hash) {
      if (!isSha256Hex(hash)) return null;
      if (sizes.has(hash)) return options.files.read(hash);
      const a = aside.get(hash);
      return a === undefined ? null : ((await files?.read(hash, a.at)) ?? null);
    },
    hasAside: () => aside.size > 0,
    bytes: () => total,
    size: (hash) => sizes.get(hash) ?? null,
    async retire(hashes, at) {
      if (files === undefined) return 0;
      let n = 0;
      for (const h of hashes) {
        const had = sizes.get(h);
        if (had === undefined) continue;
        await files.put(h, at);
        aside.set(h, { at, bytes: had });
        sizes.delete(h);
        total -= had;
        n += 1;
      }
      return n;
    },
    async tidy(now, keepMs, named) {
      if (files === undefined) return 0;
      for (const [h, a] of [...aside]) {
        if (!named.has(h) || sizes.has(h)) continue;
        await files.back(h, a.at);
        aside.delete(h);
        sizes.set(h, a.bytes);
        total += a.bytes;
      }
      let n = 0;
      for (const { at } of await files.list()) {
        if (at > now || now - at < keepMs) continue;
        await files.drop(at);
        for (const [h, a] of [...aside]) if (a.at === at) aside.delete(h);
        n += 1;
      }
      return n;
    },
  };
}
