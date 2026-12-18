/**
 * Checks a bundle as the host would before it trusts one: the manifest reads, the name keeps the
 * rule, the entry is there, every listed file is there with its size and hash, nothing else is
 * there, the total is under the cap, and nothing in the page reaches past the bundle.
 */
import { sha256Hex } from "lara-delat";
import { DEFAULT_MAX_BYTES, describeRef } from "./bundle.ts";
import { type BundleManifest, decodeManifest, FormatError, MANIFEST_FILE } from "./host-format.ts";
import { nameProblem } from "./name.ts";
import { scanBundle } from "./scan.ts";
import { readTreeAll } from "./tree.ts";

export interface VerifyOptions {
  readonly maxBytes?: number;
  /** The paired name; when given, the manifest's name must equal it. */
  readonly name?: string;
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly problems: readonly string[];
  readonly manifest: BundleManifest | null;
  /** Bytes actually present: every file plus the manifest. */
  readonly totalBytes: number;
}

/** Checks a bundle held as data; odd names entries that are not plain files. */
export async function verifyFiles(files: ReadonlyMap<string, Uint8Array>, options: VerifyOptions = {}, odd: readonly string[] = []): Promise<VerifyResult> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const problems: string[] = odd.map((p) => p + " is not a plain file");
  let totalBytes = 0;
  for (const b of files.values()) totalBytes += b.length;
  if (totalBytes > maxBytes) problems.push("the bundle is " + totalBytes + " bytes, over the cap of " + maxBytes);
  const raw = files.get(MANIFEST_FILE);
  if (raw === undefined) return { ok: false, problems: [...problems, "there is no " + MANIFEST_FILE], manifest: null, totalBytes };
  let manifest: BundleManifest;
  try {
    manifest = decodeManifest(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch (e) {
    const why = e instanceof FormatError ? e.message : "the manifest is not UTF-8";
    return { ok: false, problems: [...problems, MANIFEST_FILE + ": " + why], manifest: null, totalBytes };
  }
  const np = nameProblem(manifest.name);
  if (np !== null) problems.push(np);
  if (options.name !== undefined && options.name !== manifest.name) problems.push("the manifest's name " + manifest.name + " is not the paired name " + options.name);
  if (manifest.totalBytes !== totalBytes) problems.push("the manifest says " + manifest.totalBytes + " bytes, the bundle holds " + totalBytes);
  const listed = new Set<string>();
  for (const f of manifest.files) {
    if (listed.has(f.path)) problems.push(f.path + " is listed twice");
    listed.add(f.path);
    if (f.path === MANIFEST_FILE) {
      problems.push("the manifest lists itself");
      continue;
    }
    const bytes = files.get(f.path);
    if (bytes === undefined) {
      problems.push(f.path + " is listed but missing");
      continue;
    }
    if (bytes.length !== f.size) problems.push(f.path + " is " + bytes.length + " bytes, the manifest says " + f.size);
    if ((await sha256Hex(bytes)) !== f.sha256) problems.push(f.path + " does not match its sha256");
  }
  if (!listed.has(manifest.entry)) problems.push("the entry " + manifest.entry + " is not among the files");
  for (const path of [...files.keys()].sort()) if (path !== MANIFEST_FILE && !listed.has(path)) problems.push(path + " is a stray file, not in the manifest");
  const page = new Map([...files].filter(([p]) => listed.has(p)));
  for (const r of scanBundle(page).refs) problems.push("network reference " + describeRef(r));
  return { ok: problems.length === 0, problems, manifest, totalBytes };
}

/** Checks a bundle folder on disk. */
export async function verify(dir: string, options: VerifyOptions = {}): Promise<VerifyResult> {
  const tree = await readTreeAll(dir);
  return verifyFiles(tree.files, options, tree.odd);
}
