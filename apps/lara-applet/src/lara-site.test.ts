import { expect, test } from "bun:test";
import { join } from "node:path";
import { siteLayout } from "lara-sida";
import { APPLET_ONLY_DEFINE } from "./lara-site.ts";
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
