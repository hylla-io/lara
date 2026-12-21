/**
 * The course's figures: the pictures of the OpenStax books, served read-only from each book's media folder (filled
 * by lara-bok "openstax media": <book>/media/ beside the items file's web/, with manifest.json). A book's media
 * folder is found from course.json: the book's statementsFrom names its items file.
 *
 * GET /api/course/figure/<source id>/<sha>/<file> answers the file's bytes when the manifest names it with that
 * sha256 (its first 16 hex digits) and the file on disk is that picture; else 404. The sha in the address makes it
 * safe to keep for a year (immutable): another picture gets another address. The file name is checked as a name
 * (karta isFigureFile: no folder, no "..", a picture's ending); nothing else in the folder is ever read.
 *
 * Inside the applet the page reaches it through the host like every other /api/course path: it needs the Mac, and
 * the applet's copy never holds it (lara-sida applet-api.ts isLocalRoute leaves it to the Mac).
 */
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { isFigureFile } from "karta";
import { MEDIA_MANIFEST, type MediaEntry, mediaDirOfItems, pictureType, readMediaManifest } from "lara-bok";

export const API_COURSE_FIGURE = "/api/course/figure/";
/** How long a figure's address may be kept: its sha is in it. */
export const FIGURE_CACHE = "private, max-age=31536000, immutable";
/** A picture is no page: nothing in it may run or load. */
export const FIGURE_POLICY = "default-src 'none'; sandbox";

const SOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const SHA = /^[0-9a-f]{16}$/u;

/** The media files a book's folder holds, by the book's source id. */
export interface FigureShelf {
  /** The manifest's entries of the book's media folder; null when the book has no media folder or manifest. */
  book(source: string): Promise<ReadonlyMap<string, MediaEntry> | null>;
  /** A file's bytes from the book's media folder; null when it is not there. The name is checked by the caller. */
  read(source: string, file: string): Promise<Uint8Array | null>;
}

/** The address a page loads a figure from. */
export const figureSrc = (source: string, file: string, entry: MediaEntry): string =>
  API_COURSE_FIGURE + encodeURIComponent(source) + "/" + entry.sha256.slice(0, 16) + "/" + file;

const stampOf = async (path: string): Promise<string | null> => {
  try {
    const s = await stat(path);
    return s.mtimeMs + ":" + s.size;
  } catch {
    return null;
  }
};
const textOf = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
};

/** The shelf of a course folder on disk: course.json read again when it changes, each manifest when it changes. */
export function nodeFigureShelf(courseDir: string): FigureShelf {
  let courseKey: string | null = null;
  let dirs = new Map<string, string>();
  const manifests = new Map<string, { key: string; files: ReadonlyMap<string, MediaEntry> | null }>();
  const dirOf = async (source: string): Promise<string | null> => {
    const path = join(courseDir, "course.json");
    const key = await stampOf(path);
    if (key !== courseKey) {
      courseKey = key;
      dirs = new Map();
      let v: unknown;
      try {
        v = JSON.parse((await textOf(path)) ?? "null");
      } catch {
        v = null;
      }
      const books = typeof v === "object" && v !== null && Array.isArray((v as { books?: unknown }).books) ? (v as { books: unknown[] }).books : [];
      for (const b of books) {
        if (typeof b !== "object" || b === null) continue;
        const o = b as { source?: { id?: unknown }; statementsFrom?: unknown };
        if (typeof o.source?.id !== "string" || typeof o.statementsFrom !== "string" || isAbsolute(o.statementsFrom)) continue;
        dirs.set(o.source.id, mediaDirOfItems(join(courseDir, o.statementsFrom)));
      }
    }
    return dirs.get(source) ?? null;
  };
  return {
    async book(source) {
      const dir = await dirOf(source);
      if (dir === null) return null;
      const path = join(dir, MEDIA_MANIFEST);
      const key = (await stampOf(path)) ?? "none";
      const had = manifests.get(source);
      if (had !== undefined && had.key === key + dir) return had.files;
      const m = readMediaManifest(await textOf(path));
      const files = m === null ? null : new Map(Object.entries(m.files));
      manifests.set(source, { key: key + dir, files });
      return files;
    },
    async read(source, file) {
      const dir = await dirOf(source);
      if (dir === null || !isFigureFile(file)) return null;
      try {
        return new Uint8Array(await readFile(join(dir, file)));
      } catch {
        return null;
      }
    },
  };
}

/** For one book: each figure file's address when its picture is here, else null. */
export async function figureLookup(shelf: FigureShelf | undefined, source: string | undefined): Promise<(file: string) => string | null> {
  const files = shelf === undefined || source === undefined ? null : await shelf.book(source);
  if (files === null || source === undefined) return () => null;
  return (file) => {
    const e = isFigureFile(file) ? files.get(file) : undefined;
    return e === undefined ? null : figureSrc(source, file, e);
  };
}

const notFound = (): Response =>
  new Response(JSON.stringify({ error: "not-found", message: "no figure has this address" }), { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** The answer to GET /api/course/figure/...; null when the path is not one. */
export async function figureResponse(shelf: FigureShelf | undefined, path: string): Promise<Response | null> {
  if (!path.startsWith(API_COURSE_FIGURE)) return null;
  const parts = path.slice(API_COURSE_FIGURE.length).split("/");
  if (shelf === undefined || parts.length !== 3) return notFound();
  let source: string;
  try {
    source = decodeURIComponent(parts[0]!);
  } catch {
    return notFound();
  }
  const sha = parts[1]!;
  const name = parts[2]!;
  // The name is taken as it is written: an escape ("%2e%2e") is no name.
  if (!SOURCE_ID.test(source) || !SHA.test(sha) || !isFigureFile(name)) return notFound();
  const entry = (await shelf.book(source))?.get(name);
  if (entry === undefined || !entry.sha256.startsWith(sha)) return notFound();
  const bytes = await shelf.read(source, name);
  if (bytes === null || bytes.length !== entry.bytes || pictureType(bytes) !== entry.type || createHash("sha256").update(bytes).digest("hex") !== entry.sha256) return notFound();
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    status: 200,
    headers: { "Content-Type": entry.type, "Content-Length": String(bytes.length), "Cache-Control": FIGURE_CACHE, "Content-Security-Policy": FIGURE_POLICY, "X-Content-Type-Options": "nosniff" },
  });
}
