import { expect, test } from "bun:test";
import { join } from "node:path";
import { siteLayout } from "lara-sida";
import { planBundle } from "./bundle.ts";
import { APPLET_ONLY_DEFINE, laraSiteBuild } from "./lara-site.ts";
import { scanFile } from "./scan.ts";

const domFile = join(siteLayout.staticRoot, "..", "src", "dom.ts");

async function bundled(define: Record<string, string>): Promise<string> {
  const r = await Bun.build({ entrypoints: [domFile], target: "browser", format: "esm", minify: true, define });
  expect(r.success).toBe(true);
  return await r.outputs[0]!.text();
}

test("built for the applet pack, the shared calls keep no raw fetch, so the scan passes them", async () => {
  const applet = scanFile("assets/dom.js", await bundled({ ...APPLET_ONLY_DEFINE }), () => false);
  expect(applet.refs).toEqual([]);
  expect(applet.unchecked).toEqual([]);
  // Built as the server builds it for a browser, the fetch is there and the scan sees it.
  const browser = scanFile("assets/dom.js", await bundled({}), () => false);
  expect(browser.unchecked.length).toBeGreaterThan(0);
});

test("the pack holds the brand files with their types, the icon Zephium may show among them, and the manifest keeps five keys", async () => {
  const plan = await planBundle(await laraSiteBuild(), { name: "lara" });
  expect(plan.unchecked).toEqual([]);
  expect(Object.keys(JSON.parse(plan.manifestText))).toEqual(["v", "name", "version", "entry", "files"]);
  const byPath = new Map(plan.manifest.files.map((f) => [f.path, f]));
  expect(byPath.get("brand/icon-square-512.png")?.type).toBe("image/png");
  const icon = byPath.get("brand/icon-applet-512.png");
  expect(icon?.type).toBe("image/png");
  expect(icon!.size).toBeLessThanOrEqual(256 * 1024);
  expect(byPath.get("brand/icon.svg")?.type).toBe("image/svg+xml");
  expect(byPath.get("brand/lara.webmanifest")?.type).toBe("application/manifest+json");
});
