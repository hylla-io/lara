/**
 * The one place that knows the manifest Zephium reads. It is the same manifest lara-server
 * serves at /applet/manifest.json (lara-delat's validateManifest): exactly
 *   { v: 1, name, version, entry: "index.html", files: [{ path, sha256, size, type }] }
 * and no other key (zephium-mobile applet/manifest.rs:72-91, serde deny_unknown_fields).
 * Zephium also asks: version 1 to 64 lower-case hex digits (manifest.rs:124-131), a plain media
 * type (manifest.rs:112-121), at most 4096 files, 32 MB a file, 256 MB in all (manifest.rs:19-22).
 *
 * Written in one form: keys in that order, files sorted by path (code-unit order), two-space
 * indent, one final newline.
 */
import { isAppletPath, isSha256Hex } from "lara-delat";
import { nameProblem } from "./name.ts";

export const MANIFEST_FILE = "manifest.json";
/** Where the page may reach its server, through appletHost.request (zephium calls.rs:195). */
export const API_PREFIX = "/api/";
export const FORMAT_VERSION = 1;
/** The only entry Zephium opens (manifest.rs:16). */
export const ENTRY = "index.html";
export const MAX_FILES = 4096;
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 256 * 1024 * 1024;
const VERSION_RULE = /^[0-9a-f]{1,64}$/;
const MEDIA_TYPE_RULE = /^[A-Za-z0-9/+.;= _-]{1,128}$/;

export interface BundleFile {
  /** A plain relative path inside the bundle (lara-delat's isAppletPath). */
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly type: string;
}

export interface BundleManifest {
  readonly name: string;
  readonly version: string;
  readonly entry: typeof ENTRY;
  readonly files: readonly BundleFile[];
}

export class FormatError extends Error {
  override readonly name = "FormatError";
}

export function versionProblem(version: string): string | null {
  return VERSION_RULE.test(version) ? null : "the version must be 1 to 64 lower-case hex digits, as Zephium reads it";
}

export function mediaTypeProblem(type: string): string | null {
  return MEDIA_TYPE_RULE.test(type) && type.includes("/") ? null : "the media type " + JSON.stringify(type) + " is not plain";
}

/** The manifest's bytes as text; the same manifest always gives the same text. */
export function encodeManifest(m: BundleManifest): string {
  const files = [...m.files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => ({ path: f.path, sha256: f.sha256, size: f.size, type: f.type }));
  const out = { v: FORMAT_VERSION, name: m.name, version: m.version, entry: m.entry, files };
  return JSON.stringify(out, null, 2) + "\n";
}

/** Reads a manifest's text as Zephium would; throws FormatError with a plain reason. */
export function decodeManifest(text: string): BundleManifest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new FormatError("the manifest is not JSON");
  }
  const m = record(value, "the manifest", ["v", "name", "version", "entry", "files"]);
  if (m.v !== FORMAT_VERSION) throw new FormatError("v must be " + FORMAT_VERSION);
  if (typeof m.name !== "string") throw new FormatError("name must be text");
  const np = nameProblem(m.name);
  if (np !== null) throw new FormatError(np);
  if (typeof m.version !== "string" || versionProblem(m.version) !== null) throw new FormatError("the version is not 1 to 64 lower-case hex digits");
  if (m.entry !== ENTRY) throw new FormatError("entry must be " + ENTRY);
  if (!Array.isArray(m.files)) throw new FormatError("files must be a list");
  if (m.files.length > MAX_FILES) throw new FormatError("more than " + MAX_FILES + " files");
  let total = 0;
  const files = m.files.map((f: unknown): BundleFile => {
    const r = record(f, "a file", ["path", "sha256", "size", "type"]);
    if (typeof r.path !== "string" || !isAppletPath(r.path)) throw new FormatError("a file path is not a plain relative path");
    if (!isSha256Hex(r.sha256)) throw new FormatError(r.path + ": sha256 must be 64 lower-case hex digits");
    if (!isByteCount(r.size) || r.size > MAX_FILE_BYTES) throw new FormatError(r.path + ": size must be a byte count of at most 32 MB");
    if (typeof r.type !== "string" || mediaTypeProblem(r.type) !== null) throw new FormatError(r.path + ": type must be a plain media type");
    total += r.size;
    return { path: r.path, sha256: r.sha256, size: r.size, type: r.type };
  });
  if (total > MAX_TOTAL_BYTES) throw new FormatError("the files are larger than Zephium keeps");
  if (!files.some((f) => f.path === ENTRY)) throw new FormatError("the entry " + ENTRY + " is not among the files");
  return { name: m.name, version: m.version, entry: ENTRY, files };
}

function isByteCount(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function record(value: unknown, what: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new FormatError(what + " must be an object");
  const r = value as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!keys.includes(k)) throw new FormatError(what + " has an unknown key " + k);
  for (const k of keys) if (!(k in r)) throw new FormatError(what + " lacks " + k);
  return r;
}
