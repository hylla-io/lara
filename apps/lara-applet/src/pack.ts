/**
 * Packs the page into a bundle folder: the page's files as they are, plus manifest.json. The
 * same files and options give the same bytes.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { MANIFEST_FILE } from "./host-format.ts";
import { type Plan, type PlanOptions, planBundle } from "./bundle.ts";
import { readTreeAll } from "./tree.ts";

/** Makes the page's files, by relative path; the bundle holds exactly these and the manifest. */
export type SiteBuild = () => Promise<ReadonlyMap<string, Uint8Array>>;

export type PackSource = { readonly siteDir: string } | { readonly build: SiteBuild };

export type PackOptions = PackSource & PlanOptions & { readonly out: string };

export interface PackResult extends Plan {
  readonly out: string;
}

/** The files of a built site folder; a link or other odd entry is refused. */
export async function readSite(siteDir: string): Promise<Map<string, Uint8Array>> {
  const tree = await readTreeAll(siteDir);
  if (tree.odd.length > 0) throw new Error("the site holds entries that are not plain files: " + tree.odd.join(", "));
  return tree.files;
}

/** Packs into out, which must be missing or empty; throws PackError before writing when a rule fails. */
export async function pack(options: PackOptions): Promise<PackResult> {
  const files = "siteDir" in options ? await readSite(options.siteDir) : await options.build();
  const plan = await planBundle(files, options);
  await mkdir(options.out, { recursive: true });
  if ((await readdir(options.out)).length > 0) throw new Error(options.out + " is not empty; pack writes only into an empty folder");
  for (const [path, bytes] of [...plan.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const target = join(options.out, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
  }
  await writeFile(join(options.out, MANIFEST_FILE), plan.manifestText);
  return { ...plan, out: options.out };
}
