import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as entry from "lara-sida";

test("the entry loads by package name and holds no DOM code", () => {
  expect(typeof entry.addStroke).toBe("function");
  expect(typeof entry.createTapRecogniser).toBe("function");
  expect(typeof (globalThis as { document?: unknown }).document).toBe("undefined");
});

test("the design folder stays out of the applet copy, and nothing else does", () => {
  expect(entry.inAppletCopy("design/index.html")).toBe(false);
  expect(entry.inAppletCopy("design")).toBe(false);
  expect(entry.inAppletCopy("designs.html")).toBe(true);
  expect(entry.inAppletCopy("index.html")).toBe(true);
  expect(entry.inAppletCopy("assets/ink-page.js")).toBe(true);
  for (const d of entry.siteLayout.appletSkip) expect(existsSync(join(entry.siteLayout.staticRoot, d))).toBe(true);
});

test("the site layout names files that exist", () => {
  const { staticRoot, entrypoints } = entry.siteLayout;
  for (const f of ["index.html", "paj.html", "map.html", "course.html", "tutor.html", "hand.html", "settings.html", "style.css", "lara.css"]) expect({ f, ok: existsSync(join(staticRoot, f)) }).toEqual({ f, ok: true });
  for (const e of entrypoints) expect({ e, ok: existsSync(e) }).toEqual({ e, ok: true });
});
