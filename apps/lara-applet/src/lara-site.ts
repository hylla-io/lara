/**
 * Builds Lära's page the way lara-server does (lara-sida's siteLayout: the static folder as it
 * is, each browser entry bundled to assets/<name>.js, minified, no source map), as files by
 * relative path for pack. The page itself is lara-sida's; this only follows its layout.
 */
import { siteLayout } from "lara-sida";
import { readSite, type SiteBuild } from "./pack.ts";

export const laraSiteBuild: SiteBuild = async () => {
  const files = await readSite(siteLayout.staticRoot);
  const result = await Bun.build({ entrypoints: [...siteLayout.entrypoints], target: "browser", format: "esm", minify: true, sourcemap: "none", throw: false });
  if (!result.success) throw new Error("the page does not build:\n" + result.logs.map((l) => String(l)).join("\n"));
  for (const artifact of result.outputs) {
    if (artifact.kind !== "entry-point") continue;
    const name = artifact.path.slice(artifact.path.lastIndexOf("/") + 1);
    files.set("assets/" + name, new Uint8Array(await artifact.arrayBuffer()));
  }
  return files;
};
