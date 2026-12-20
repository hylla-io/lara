import { expect, test } from "bun:test";
import { validateManifest } from "lara-delat";
import { APPLET_ICON_PATH, appletFile, buildApplet, servedManifest } from "./applet.ts";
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

test("the served manifest names the icon only when asked and when the copy holds it", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const withIcon = await buildApplet({ statics: new Map([["index.html", encode("<!doctype html>")], [APPLET_ICON_PATH, png]]), bundles: new Map() });
  const off = servedManifest(withIcon, { icon: false });
  expect(Object.keys(off)).toEqual(["v", "name", "version", "entry", "files"]);
  expect(validateManifest(off)).toEqual(withIcon.manifest);
  expect((off.files as { path: string }[]).map((f) => f.path)).toContain(APPLET_ICON_PATH);
  const on = servedManifest(withIcon, { icon: true });
  expect(Object.keys(on)).toEqual(["v", "name", "version", "entry", "files", "icon"]);
  expect(on.icon).toBe(APPLET_ICON_PATH);
  const without = await buildApplet({ statics: new Map([["index.html", encode("<!doctype html>")]]), bundles: new Map() });
  expect(Object.keys(servedManifest(without, { icon: true }))).toEqual(["v", "name", "version", "entry", "files"]);
});
