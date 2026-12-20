/**
 * The applet's offline copy: the built page files (static files and bundles) by relative path,
 * with their manifest, served at /applet/manifest.json and /applet/files/<path>.
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { APPLET_FILES_PREFIX, buildManifest, isAppletPath, type Manifest, sha256Hex } from "lara-delat";
import { inAppletCopy } from "lara-sida";
import { contentType } from "./rules.ts";

export interface AppletFile {
  readonly bytes: Uint8Array;
  readonly type: string;
}

export interface Applet {
  readonly manifest: Manifest;
  readonly files: ReadonlyMap<string, AppletFile>;
}

/** Every plain file under a folder, by relative path; dot files and dot folders are left out. */
export async function readTree(root: string, prefix = ""): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const d of await readdir(join(root, prefix), { withFileTypes: true })) {
    if (d.name.startsWith(".")) continue;
    const rel = prefix === "" ? d.name : prefix + "/" + d.name;
    if (d.isDirectory()) for (const [k, v] of await readTree(root, rel)) out.set(k, v);
    else if (d.isFile()) out.set(rel, new Uint8Array(await readFile(join(root, rel))));
  }
  return out;
}

/**
 * Builds the applet from static files and bundles (bundle keys are URL paths like /assets/x.js).
 * Static folders the site layout keeps out of the copy (lara-sida's appletSkip: the design
 * mock-ups) are left out; the server still serves them to a browser.
 */
export async function buildApplet(options: { statics: ReadonlyMap<string, Uint8Array>; bundles: ReadonlyMap<string, string>; inCopy?: (path: string) => boolean }): Promise<Applet> {
  const inCopy = options.inCopy ?? ((p: string) => inAppletCopy(p));
  const files = new Map<string, AppletFile>();
  for (const [path, bytes] of options.statics) if (isAppletPath(path) && inCopy(path)) files.set(path, { bytes, type: contentType(path) });
  for (const [url, text] of options.bundles) {
    const path = url.replace(/^\//, "");
    if (isAppletPath(path)) files.set(path, { bytes: new TextEncoder().encode(text), type: contentType(path) });
  }
  const list = await Promise.all([...files].map(async ([path, f]) => ({ path, sha256: await sha256Hex(f.bytes), size: f.bytes.length, type: f.type })));
  return { manifest: await buildManifest(list), files };
}

/** The applet's icon in its copy: the full-bleed square of the small variant (Zephium rounds it; its grid is enlarged so it reads at 24 pt), a PNG of 512 px, far under its 256 KiB cap. */
export const APPLET_ICON_PATH = "brand/icon-applet-512.png";

/**
 * The manifest as sent at /applet/manifest.json. With icon false (the default), exactly lara-delat's
 * five keys: a Zephium build that refuses unknown manifest keys (serde deny_unknown_fields) keeps
 * refreshing. With icon true, also "icon": the icon's path, when the copy holds that file.
 */
export function servedManifest(applet: Applet, options: { readonly icon: boolean }): Record<string, unknown> {
  const sendIcon = options.icon && applet.files.has(APPLET_ICON_PATH);
  return sendIcon ? { ...applet.manifest, icon: APPLET_ICON_PATH } : { ...applet.manifest };
}

/** The file a /applet/files/ path names, or null. */
export function appletFile(applet: Applet, urlPath: string): AppletFile | null {
  if (!urlPath.startsWith(APPLET_FILES_PREFIX)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.slice(APPLET_FILES_PREFIX.length));
  } catch {
    return null;
  }
  return isAppletPath(rel) ? (applet.files.get(rel) ?? null) : null;
}
