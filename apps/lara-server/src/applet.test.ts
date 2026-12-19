import { expect, test } from "bun:test";
import { validateManifest } from "lara-delat";
import { appletFile, buildApplet } from "./applet.ts";
import { encode } from "./test-fakes.ts";

test("the manifest lists static files and bundles, and serves them by relative path", async () => {
  const statics = new Map([
    ["index.html", encode("<!doctype html>")],
    ["style.css", encode("body{}")],
    [".hidden", encode("x")],
    ["design/index.html", encode("<!doctype html>")],
  ]);
  const applet = await buildApplet({ statics, bundles: new Map([["/assets/ink-page.js", "export {}"]]) });
  expect(validateManifest(JSON.parse(JSON.stringify(applet.manifest)))).toEqual(applet.manifest);
  expect(applet.manifest.files.map((f) => [f.path, f.size, f.type])).toEqual([
    ["assets/ink-page.js", 9, "text/javascript; charset=utf-8"],
    ["index.html", 15, "text/html; charset=utf-8"],
    ["style.css", 6, "text/css; charset=utf-8"],
  ]);
  expect(appletFile(applet, "/applet/files/assets/ink-page.js")?.bytes).toEqual(encode("export {}"));
  for (const bad of ["/applet/files/.hidden", "/applet/files/../x", "/applet/files/%2e%2e/x", "/applet/files/%zz", "/other/index.html", "/applet/files/nope.css"]) {
    expect({ bad, got: appletFile(applet, bad) }).toEqual({ bad, got: null });
  }
});
