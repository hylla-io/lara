/**
 * The book's figures as files: the media files an OpenStax book's items show, fetched from the book's own public
 * source repository at the commit its text was converted from, into the book's media folder
 * (data/books/openstax-<slug>/media/, beside web/), with a manifest of each file's sha256 and size.
 *
 * Only the files the items name (their figure lines, cnxml.ts FIGURE_REF) are fetched, each from
 * https://raw.githubusercontent.com/openstax/<repository>/<commit>/media/<file>: the repository and commit come from
 * the items file's licence record and nothing else is asked for. Polite: at most four at a time, a generic
 * User-Agent, each failure tried again after a growing wait. Every file is checked to be a picture by its first
 * bytes, at most MAX_FILE_BYTES; a total cap stops the run before it is passed. A run stopped part way is resumed:
 * a file already in the folder that reads as a picture is kept, not fetched again. Files are written whole (a
 * temporary file renamed over), so no half file is ever left under its name.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isFigureFile } from "karta";
import { figureFiles } from "./cnxml.ts";
import type { SourceItemsFile } from "./source-items.ts";

export const MEDIA_FORMAT = "lara-bok-openstax-media";
export const MANIFEST = "manifest.json";
/** A figure larger than this is refused: the book's pictures are far smaller. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** The default cap on one run's downloads. */
export const DEFAULT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
export const CONCURRENCY = 4;
/** Tries of one file, and the first wait between them (doubled each time, at most MAX_WAIT_MS). */
export const TRIES = 4;
export const FIRST_WAIT_MS = 1000;
export const MAX_WAIT_MS = 30_000;
/** Says what asks and nothing of who: no name, no project, no address. */
export const USER_AGENT = "media-fetch/1.0";

export type PictureType = "image/jpeg" | "image/png" | "image/gif";

export interface MediaEntry {
  sha256: string;
  bytes: number;
  type: PictureType;
}

export interface MediaManifest {
  format: typeof MEDIA_FORMAT;
  version: 1;
  /** The book and where its files came from: the items file's record. */
  slug: string;
  repository: string;
  commit: string;
  files: Record<string, MediaEntry>;
}

/** A picture's type by its first bytes; null for anything else (an error page, a Git LFS pointer, an SVG). */
export function pictureType(b: Uint8Array): PictureType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return "image/png";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif";
  return null;
}

export const sha256Hex = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

const REPOSITORY = /^https:\/\/github\.com\/openstax\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/u;
const COMMIT = /^[0-9a-f]{40}$/u;

/** The raw address of a media file in the book's repository at its commit; null when the record or the name does not read. */
export function rawUrl(repository: string, commit: string, file: string): string | null {
  const repo = REPOSITORY.exec(repository)?.[1];
  if (repo === undefined || repo.includes("..") || !COMMIT.test(commit) || !isFigureFile(file)) return null;
  return "https://raw.githubusercontent.com/openstax/" + repo + "/" + commit + "/media/" + file;
}

/** Every media file the items show (their figure lines and figures), each once, in name order. section: only that section's items ("1.1"). */
export function wantedFiles(items: SourceItemsFile, section?: string): string[] {
  const out = new Set<string>();
  for (const it of items.items) {
    if (section !== undefined && it.section !== section) continue;
    for (const t of [it.instruction ?? "", it.statement, it.hint ?? "", it.answer ?? ""]) for (const f of figureFiles(t)) out.add(f);
    for (const f of it.figures ?? []) out.add(f.file);
  }
  return [...out].filter(isFigureFile).sort();
}

/** The media folder of a book whose items file is <book>/web/<slug>.items.json: <book>/media. */
export const mediaDirOfItems = (itemsPath: string): string => join(dirname(dirname(itemsPath)), "media");

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const TYPES: readonly string[] = ["image/jpeg", "image/png", "image/gif"];

/** A manifest as written; null when it does not read. An entry whose name or fields do not read is left out. */
export function readManifest(text: string | null): MediaManifest | null {
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(v) || v.format !== MEDIA_FORMAT || v.version !== 1 || !isObj(v.files) || typeof v.slug !== "string" || typeof v.repository !== "string" || typeof v.commit !== "string") return null;
  const files: Record<string, MediaEntry> = {};
  for (const [name, e] of Object.entries(v.files)) {
    if (!isFigureFile(name) || !isObj(e) || typeof e.sha256 !== "string" || !/^[0-9a-f]{64}$/u.test(e.sha256) || !Number.isSafeInteger(e.bytes) || (e.bytes as number) <= 0 || !TYPES.includes(e.type as string)) continue;
    files[name] = { sha256: e.sha256, bytes: e.bytes as number, type: e.type as PictureType };
  }
  return { format: MEDIA_FORMAT, version: 1, slug: v.slug, repository: v.repository, commit: v.commit, files };
}

export const manifestText = (m: MediaManifest): string =>
  JSON.stringify({ ...m, files: Object.fromEntries(Object.entries(m.files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }, null, 1) + "\n";

// ---- the edges: the network and the folder ---------------------------------------------------------

/** One GET. bytes: the body, at most limit bytes read (tooLarge when it had more). A failure to reach the host throws. */
export interface Http {
  get(url: string, limit: number): Promise<{ status: number; bytes: Uint8Array; tooLarge: boolean; retryAfterMs?: number }>;
}

export interface MediaFolder {
  /** The file's bytes, or null when it is not there. */
  read(name: string): Promise<Uint8Array | null>;
  /** Writes it whole: a temporary file renamed over its name. */
  write(name: string, bytes: Uint8Array): Promise<void>;
  /** The names in the folder; empty when the folder is not there. */
  list(): Promise<string[]>;
}

/** fetch, with the User-Agent and nothing else of ours, reading at most limit bytes. */
export const realHttp: Http = {
  async get(url, limit) {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "image/*" }, redirect: "error" });
    const ra = Number(res.headers.get("retry-after"));
    const retryAfterMs = Number.isFinite(ra) && ra > 0 ? ra * 1000 : undefined;
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > limit) {
      await res.body?.cancel();
      return { status: res.status, bytes: new Uint8Array(), tooLarge: true, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
    }
    const parts: Uint8Array[] = [];
    let n = 0;
    const reader = res.body?.getReader();
    if (reader !== undefined) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > limit) {
          await reader.cancel();
          return { status: res.status, bytes: new Uint8Array(), tooLarge: true };
        }
        parts.push(value);
      }
    }
    const bytes = new Uint8Array(n);
    let at = 0;
    for (const p of parts) (bytes.set(p, at), (at += p.length));
    return { status: res.status, bytes, tooLarge: false, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  },
};

export function nodeMediaFolder(dir: string): MediaFolder {
  return {
    async read(name) {
      try {
        return new Uint8Array(await readFile(join(dir, name)));
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
    },
    async write(name, bytes) {
      await mkdir(dir, { recursive: true });
      const tmp = join(dir, "." + name + ".part");
      await writeFile(tmp, bytes);
      await rename(tmp, join(dir, name));
    },
    async list() {
      try {
        return (await readdir(dir)).filter((n) => !n.startsWith("."));
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return [];
        throw e;
      }
    },
  };
}

// ---- the plan and the run ---------------------------------------------------------------------------

export interface MediaPlan {
  /** Files the items show, by name. */
  wanted: string[];
  /** Of those, the ones whose address would be asked for, in order, and those already here. */
  fetch: { file: string; url: string }[];
  have: string[];
  /** Names the record or the name check refuses: never asked for. */
  refused: string[];
}

/** What a run would do: the wanted files not already here as pictures the manifest names, each with its address. */
export function planMedia(items: SourceItemsFile, manifest: MediaManifest | null, present: ReadonlySet<string>, section?: string): MediaPlan {
  const wanted = wantedFiles(items, section);
  const fetchList: MediaPlan["fetch"] = [];
  const have: string[] = [];
  const refused: string[] = [];
  for (const file of wanted) {
    if (present.has(file) && manifest?.files[file] !== undefined) {
      have.push(file);
      continue;
    }
    const url = rawUrl(items.source.repository, items.source.commit, file);
    if (url === null) refused.push(file);
    else fetchList.push({ file, url });
  }
  return { wanted, fetch: fetchList, have, refused };
}

export interface MediaRunOptions {
  items: SourceItemsFile;
  folder: MediaFolder;
  http: Http;
  sleep: (ms: number) => Promise<void>;
  section?: string;
  dryRun?: boolean;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  concurrency?: number;
  /** A line of progress. */
  say?: (line: string) => void;
}

export interface MediaRunReport {
  plan: MediaPlan;
  /** Fetched now, kept from an earlier run (found in the folder and read as a picture), and the bytes fetched now. */
  fetched: number;
  kept: number;
  bytes: number;
  /** Files not fetched, each with its reason. */
  failed: { file: string; why: string }[];
  /** The run stopped at the total cap. */
  capped: boolean;
  manifest: MediaManifest;
}

const transient = (status: number): boolean => status === 429 || status >= 500;

/** Runs the plan: resumes from the folder, fetches the rest, writes each file whole and the manifest after every few. */
export async function fetchMedia(o: MediaRunOptions): Promise<MediaRunReport> {
  const maxFile = o.maxFileBytes ?? MAX_FILE_BYTES;
  const maxTotal = o.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const say = o.say ?? (() => undefined);
  const record = o.items.source;
  const old = readManifest(await o.folder.read(MANIFEST).then((b) => (b === null ? null : new TextDecoder().decode(b))));
  // A manifest of another book or commit is not this one's: its entries are read again from the files.
  const same = old !== null && old.repository === record.repository && old.commit === record.commit;
  const manifest: MediaManifest = { format: MEDIA_FORMAT, version: 1, slug: record.slug, repository: record.repository, commit: record.commit, files: same ? { ...old.files } : {} };
  const present = new Set(await o.folder.list());
  const plan = planMedia(o.items, same ? manifest : null, present, o.section);
  const report: MediaRunReport = { plan, fetched: 0, kept: 0, bytes: 0, failed: plan.refused.map((file) => ({ file, why: "its name or the book's record does not make a safe address" })), capped: false, manifest };
  if (o.dryRun === true) return report;
  // Resume: a wanted file already here that reads as a picture is kept and named in the manifest.
  const todo: MediaPlan["fetch"] = [];
  for (const job of plan.fetch) {
    const b = present.has(job.file) ? await o.folder.read(job.file) : null;
    const type = b === null || b.length > maxFile ? null : pictureType(b);
    if (b !== null && type !== null) {
      manifest.files[job.file] = { sha256: sha256Hex(b), bytes: b.length, type };
      report.kept++;
    } else todo.push(job);
  }
  let since = 0;
  const saveManifest = async (): Promise<void> => {
    since = 0;
    await o.folder.write(MANIFEST, new TextEncoder().encode(manifestText(manifest)));
  };
  let next = 0;
  let reserved = 0;
  const one = async (job: { file: string; url: string }): Promise<void> => {
    let wait = FIRST_WAIT_MS;
    for (let tryNo = 1; ; tryNo++) {
      let why: string;
      let again = false;
      let after: number | undefined;
      try {
        const r = await o.http.get(job.url, maxFile);
        if (r.tooLarge) why = "larger than " + maxFile + " bytes";
        else if (r.status === 200) {
          const type = pictureType(r.bytes);
          if (type === null) why = "not a picture (its first bytes are no JPEG, PNG or GIF)";
          else if (reserved + r.bytes.length > maxTotal) {
            report.capped = true;
            why = "over the total cap of " + maxTotal + " bytes";
          } else {
            reserved += r.bytes.length;
            await o.folder.write(job.file, r.bytes);
            manifest.files[job.file] = { sha256: sha256Hex(r.bytes), bytes: r.bytes.length, type };
            report.fetched++;
            report.bytes += r.bytes.length;
            if (++since >= 25) await saveManifest();
            return;
          }
        } else {
          why = "the server answered " + r.status;
          again = transient(r.status);
          after = r.retryAfterMs;
        }
      } catch (e) {
        why = "could not be reached (" + (e instanceof Error ? e.message : String(e)).slice(0, 120) + ")";
        again = true;
      }
      if (!again || tryNo >= TRIES) {
        report.failed.push({ file: job.file, why: why + (tryNo > 1 ? " after " + tryNo + " tries" : "") });
        return;
      }
      await o.sleep(Math.min(MAX_WAIT_MS, Math.max(wait, after ?? 0)));
      wait *= 2;
    }
  };
  const worker = async (): Promise<void> => {
    while (next < todo.length && !report.capped) {
      const job = todo[next++]!;
      await one(job);
      const done = report.fetched + report.failed.length;
      if (done % 100 === 0) say(done + " of " + todo.length + " done, " + report.bytes + " bytes");
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.max(1, Math.min(o.concurrency ?? CONCURRENCY, CONCURRENCY)) }, worker));
  } finally {
    await saveManifest();
  }
  if (report.capped) for (const job of todo.slice(next)) report.failed.push({ file: job.file, why: "not asked for: the total cap was reached" });
  return report;
}

/** The report in lines. */
export function mediaLines(r: MediaRunReport, dryRun: boolean): string[] {
  const p = r.plan;
  const lines = [p.wanted.length + " media files are shown by the items; " + p.have.length + " already here; " + p.fetch.length + " to fetch" + (p.refused.length > 0 ? "; " + p.refused.length + " refused by the name check" : "") + "."];
  if (dryRun) {
    for (const f of p.fetch.slice(0, 5)) lines.push("  would fetch " + f.url);
    if (p.fetch.length > 5) lines.push("  ... and " + (p.fetch.length - 5) + " more.");
    lines.push("Dry run: nothing was asked for and nothing was written.");
    return lines;
  }
  lines.push("Fetched " + r.fetched + " (" + r.bytes + " bytes); kept " + r.kept + " found in the folder from an earlier run; " + r.failed.length + " not fetched" + (r.capped ? " (the total cap was reached)" : "") + ".");
  for (const f of r.failed.slice(0, 12)) lines.push("  " + f.file + ": " + f.why);
  if (r.failed.length > 12) lines.push("  ... and " + (r.failed.length - 12) + " more.");
  const total = Object.values(r.manifest.files).reduce((n, e) => n + e.bytes, 0);
  lines.push("The manifest names " + Object.keys(r.manifest.files).length + " files, " + total + " bytes.");
  return lines;
}
