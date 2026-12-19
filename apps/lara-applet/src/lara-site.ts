/**
 * Builds Lära's page the way lara-server does (lara-sida's siteLayout: the static folder as it
 * is, less the folders kept out of the applet copy, each browser entry bundled to
 * assets/<name>.js, minified, no source map), as files by relative path for pack.
 *
 * One difference, on purpose: LARA_APPLET_ONLY is defined, so lara-sida's transport keeps no
 * fetch in this bundle (it reaches the server only through appletHost.request). The network scan
 * then sees every raw fetch still left in the pages: a call through the transport passes, a
 * raw fetch does not.
 */
import { inAppletCopy, siteLayout } from "lara-sida";
import { readSite, type SiteBuild } from "./pack.ts";

export const APPLET_ONLY_DEFINE: Readonly<Record<string, string>> = { "globalThis.LARA_APPLET_ONLY": "true" };

export const laraSiteBuild: SiteBuild = async () => {
  const files = new Map([...(await readSite(siteLayout.staticRoot))].filter(([path]) => inAppletCopy(path)));
  const result = await Bun.build({ entrypoints: [...siteLayout.entrypoints], target: "browser", format: "esm", minify: true, sourcemap: "none", define: { ...APPLET_ONLY_DEFINE }, throw: false });
  if (!result.success) throw new Error("the page does not build:\n" + result.logs.map((l) => String(l)).join("\n"));
  for (const artifact of result.outputs) {
    if (artifact.kind !== "entry-point") continue;
    const name = artifact.path.slice(artifact.path.lastIndexOf("/") + 1);
    files.set("assets/" + name, new Uint8Array(await artifact.arrayBuffer()));
  }
  return files;
};
