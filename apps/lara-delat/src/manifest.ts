/**
 * The applet's offline copy: a manifest of the built page files, each served at
 * {base}/applet/files/<path>. The page's links are relative, so the host can serve the copy
 * from anywhere.
 */
import { APPLET_NAME, CONTRACT_VERSION, ContractError, exactKeys, isSha256Hex } from "./entry.ts";

export interface ManifestFile {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly type: string;
}

export interface Manifest {
  readonly v: 1;
  readonly name: "lara";
  readonly version: string;
  readonly entry: "index.html";
  readonly files: readonly ManifestFile[];
}

export const MANIFEST_PATH = "/applet/manifest.json";
export const APPLET_FILES_PREFIX = "/applet/files/";

const PART = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

/** A relative path of plain parts: no dot parts, no dot files, no backslash, at most 8 deep. */
export function isAppletPath(path: string): boolean {
  const parts = path.split("/");
  return parts.length <= 8 && parts.every((p) => PART.test(p) && !p.includes(".."));
}

export function validateManifest(value: unknown): Manifest {
  const m = exactKeys(value, "the manifest", ["v", "name", "version", "entry", "files"]);
  if (m.v !== CONTRACT_VERSION) throw new ContractError("v must be 1");
  if (m.name !== APPLET_NAME) throw new ContractError("name must be lara");
  if (typeof m.version !== "string" || m.version === "") throw new ContractError("version must be text");
  if (m.entry !== "index.html") throw new ContractError("entry must be index.html");
  if (!Array.isArray(m.files)) throw new ContractError("files must be an array");
  const seen = new Set<string>();
  const files = m.files.map((f): ManifestFile => {
    const r = exactKeys(f, "a manifest file", ["path", "sha256", "size", "type"]);
    if (typeof r.path !== "string" || !isAppletPath(r.path)) throw new ContractError("a file path is not a plain relative path");
    if (seen.has(r.path)) throw new ContractError("the file " + r.path + " is listed twice");
    seen.add(r.path);
    if (!isSha256Hex(r.sha256)) throw new ContractError(r.path + ": sha256 must be 64 lower-case hex digits");
    if (typeof r.size !== "number" || !Number.isSafeInteger(r.size) || r.size < 0) throw new ContractError(r.path + ": size must be a byte count");
    if (typeof r.type !== "string" || r.type === "") throw new ContractError(r.path + ": type must be a media type");
    return { path: r.path, sha256: r.sha256, size: r.size, type: r.type };
  });
  if (!seen.has("index.html")) throw new ContractError("the entry index.html is not among the files");
  return { v: 1, name: "lara", version: m.version, entry: "index.html", files };
}

/** The manifest of a set of files; the version is the first 16 hex digits of a hash over them. */
export async function buildManifest(files: readonly ManifestFile[]): Promise<Manifest> {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const text = sorted.map((f) => f.path + " " + f.sha256 + " " + f.size + " " + f.type).join("\n");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  let version = "";
  for (const b of digest.slice(0, 8)) version += b.toString(16).padStart(2, "0");
  return validateManifest({ v: 1, name: "lara", version, entry: "index.html", files: sorted });
}
