/**
 * The one place that knows the host's manifest format. The rest of the package works on
 * BundleManifest; when the host's builder fixes the real format, only encodeManifest and
 * decodeManifest change.
 *
 * Assumed format (apps/lara-server/CONTRACT.md points to lara-delat's server manifest, which has
 * v, name, version, entry and files of { path, sha256, size, type }; this adds api and
 * totalBytes, and lets name and version be free within the host's rules):
 *   manifest.json at the bundle's root, UTF-8 JSON, keys in this order, two-space indent, one
 *   final newline: { v: 1, name, version, entry, api: "/api/", totalBytes, files: [...] },
 *   files sorted by path (code-unit order), each { path, sha256, size, type }.
 */
import { isAppletPath, isSha256Hex } from "lara-delat";
import { nameProblem } from "./name.ts";

export const MANIFEST_FILE = "manifest.json";
export const API_PREFIX = "/api/";
export const FORMAT_VERSION = 1;
const VERSION_RULE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;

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
  /** The page the host opens first, a path among files. */
  readonly entry: string;
  /** The only server path the page may reach, through appletHost.request. */
  readonly api: typeof API_PREFIX;
  readonly totalBytes: number;
  readonly files: readonly BundleFile[];
}

export class FormatError extends Error {
  override readonly name = "FormatError";
}

export function versionProblem(version: string): string | null {
  return VERSION_RULE.test(version) ? null : "the version must be 1 to 64 letters, digits, dots, plus, underscores or hyphens, starting with a letter or digit";
}

/** The manifest's bytes as text; the same manifest always gives the same text. */
export function encodeManifest(m: BundleManifest): string {
  const files = [...m.files]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => ({ path: f.path, sha256: f.sha256, size: f.size, type: f.type }));
  const out = { v: FORMAT_VERSION, name: m.name, version: m.version, entry: m.entry, api: m.api, totalBytes: m.totalBytes, files };
  return JSON.stringify(out, null, 2) + "\n";
}

/** Reads a manifest's text; throws FormatError with a plain reason. */
export function decodeManifest(text: string): BundleManifest {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new FormatError("the manifest is not JSON");
  }
  const m = record(value, "the manifest", ["v", "name", "version", "entry", "api", "totalBytes", "files"]);
  if (m.v !== FORMAT_VERSION) throw new FormatError("v must be " + FORMAT_VERSION);
  if (typeof m.name !== "string") throw new FormatError("name must be text");
  const np = nameProblem(m.name);
  if (np !== null) throw new FormatError(np);
  if (typeof m.version !== "string" || versionProblem(m.version) !== null) throw new FormatError("the version is not a plain version text");
  if (typeof m.entry !== "string" || !isAppletPath(m.entry)) throw new FormatError("entry must be a plain relative path");
  if (m.api !== API_PREFIX) throw new FormatError("api must be " + API_PREFIX);
  if (!isByteCount(m.totalBytes)) throw new FormatError("totalBytes must be a byte count");
  if (!Array.isArray(m.files)) throw new FormatError("files must be a list");
  const files = m.files.map((f: unknown): BundleFile => {
    const r = record(f, "a file", ["path", "sha256", "size", "type"]);
    if (typeof r.path !== "string" || !isAppletPath(r.path)) throw new FormatError("a file path is not a plain relative path");
    if (!isSha256Hex(r.sha256)) throw new FormatError(r.path + ": sha256 must be 64 lower-case hex digits");
    if (!isByteCount(r.size)) throw new FormatError(r.path + ": size must be a byte count");
    if (typeof r.type !== "string" || r.type === "") throw new FormatError(r.path + ": type must be a media type");
    return { path: r.path, sha256: r.sha256, size: r.size, type: r.type };
  });
  return { name: m.name, version: m.version, entry: m.entry, api: API_PREFIX, totalBytes: m.totalBytes, files };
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
