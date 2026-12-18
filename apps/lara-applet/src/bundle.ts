/**
 * A bundle as data: the files by relative path and the manifest that lists them. planBundle is
 * pure, so the rules are tested without a disk; pack.ts reads and writes.
 */
import { isAppletPath, sha256Hex } from "lara-delat";
import { contentType } from "./content-type.ts";
import { API_PREFIX, type BundleFile, type BundleManifest, encodeManifest, MANIFEST_FILE, versionProblem } from "./host-format.ts";
import { nameProblem } from "./name.ts";
import { type NetworkRef, scanBundle } from "./scan.ts";

/** The default cap on a bundle's total bytes, the manifest included. */
export const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

export interface PlanOptions {
  readonly name: string;
  /** Without one, the first 16 hex digits of a hash over the file list (as lara-delat's manifest). */
  readonly version?: string;
  readonly entry?: string;
  readonly maxBytes?: number;
  /**
   * Network call sites the scan could not judge (a computed target, a bracket reach to fetch, an
   * address joined at run time) that a person has read and passed, each as "file:line". Any
   * other unchecked site fails the pack.
   */
  readonly reviewed?: readonly string[];
}

export interface Plan {
  readonly manifest: BundleManifest;
  /** The manifest's text, as written to manifest.json. */
  readonly manifestText: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
  /** Every file's bytes plus the manifest's. */
  readonly totalBytes: number;
  /** Loads computed at run time that the scan could not judge. */
  readonly unchecked: readonly { readonly file: string; readonly line: number; readonly text: string }[];
}

export class PackError extends Error {
  override readonly name = "PackError";
  constructor(
    readonly problems: readonly string[],
    readonly refs: readonly NetworkRef[] = [],
  ) {
    super("the bundle cannot be packed:\n" + [...problems, ...refs.map(describeRef)].map((p) => "  " + p).join("\n"));
  }
}

export function describeRef(r: NetworkRef): string {
  return r.file + ":" + r.line + " " + r.kind + " " + r.text;
}

/** Checks the files and makes the manifest; throws PackError listing every problem found. */
export async function planBundle(files: ReadonlyMap<string, Uint8Array>, options: PlanOptions): Promise<Plan> {
  const entry = options.entry ?? "index.html";
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const problems: string[] = [];
  const np = nameProblem(options.name);
  if (np !== null) problems.push(np);
  if (options.version !== undefined) {
    const vp = versionProblem(options.version);
    if (vp !== null) problems.push(vp);
  }
  for (const path of files.keys()) {
    if (!isAppletPath(path)) problems.push("the path " + JSON.stringify(path) + " is not a plain relative path");
    if (path === MANIFEST_FILE) problems.push("the site has its own " + MANIFEST_FILE + ", which the bundle's manifest would replace");
  }
  if (!files.has(entry)) problems.push("the entry " + entry + " is not among the files");
  const scan = scanBundle(files);
  const reviewed = new Set(options.reviewed ?? []);
  const sites = new Set(scan.unchecked.map((u) => u.file + ":" + u.line));
  for (const u of scan.unchecked) {
    const at = u.file + ":" + u.line;
    if (!reviewed.has(at)) problems.push(at + " a network call the scan cannot judge: " + u.text.replace(/\s+/g, " ") + " (read it, then pass it as reviewed)");
  }
  for (const r of reviewed) {
    if (!sites.has(r)) problems.push("reviewed " + r + " names no unchecked network call");
  }
  if (problems.length > 0 || scan.refs.length > 0) throw new PackError([...new Set(problems)], scan.refs);

  const sorted = [...files.keys()].sort();
  const list: BundleFile[] = await Promise.all(
    sorted.map(async (path) => {
      const bytes = files.get(path)!;
      return { path, sha256: await sha256Hex(bytes), size: bytes.length, type: contentType(path) };
    }),
  );
  const version = options.version ?? (await defaultVersion(list));
  const fileBytes = list.reduce((n, f) => n + f.size, 0);
  // totalBytes counts the manifest too, so it holds its own length: settle it by a few rounds.
  let totalBytes = fileBytes;
  let manifestText = "";
  for (let i = 0; i < 4; i++) {
    manifestText = encodeManifest({ name: options.name, version, entry, api: API_PREFIX, totalBytes, files: list });
    const next = fileBytes + new TextEncoder().encode(manifestText).length;
    if (next === totalBytes) break;
    totalBytes = next;
  }
  const manifest: BundleManifest = { name: options.name, version, entry, api: API_PREFIX, totalBytes, files: list };
  manifestText = encodeManifest(manifest);
  if (fileBytes + new TextEncoder().encode(manifestText).length !== totalBytes) throw new Error("the manifest's size did not settle");
  if (totalBytes > maxBytes) throw new PackError(["the bundle is " + totalBytes + " bytes, over the cap of " + maxBytes]);
  return { manifest, manifestText, files, totalBytes, unchecked: scan.unchecked };
}

/** The version lara-delat's buildManifest gives: the first 16 hex digits of a hash over the sorted file list. */
async function defaultVersion(list: readonly BundleFile[]): Promise<string> {
  const text = list.map((f) => f.path + " " + f.sha256 + " " + f.size + " " + f.type).join("\n");
  return (await sha256Hex(new TextEncoder().encode(text))).slice(0, 16);
}
