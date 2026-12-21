import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveTestTmp } from "./test-tmp.ts";

const roots: string[] = [];
function root(): string {
  const r = mkdtempSync(join(tmpdir(), "lara-testtmp-unit-"));
  roots.push(r);
  return r;
}
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

const DAY = 24 * 3600 * 1000;

test("the configured folder is used, found by walking up, and made", () => {
  const r = root();
  const base = join(r, "scratch", "tmp");
  writeFileSync(join(r, "lara.local.json"), JSON.stringify({ test: { tmp: base } }));
  const deep = join(r, "a", "b");
  mkdirSync(deep, { recursive: true });
  expect(resolveTestTmp(deep, Date.now(), "/fallback")).toBe(base);
  expect(existsSync(base)).toBe(true);
});

test("no file, bad JSON, a missing or wrong key: the fallback", () => {
  const r = root();
  expect(resolveTestTmp(r, Date.now(), "/fallback")).toBe("/fallback");
  for (const text of ["{nope", "{}", "null", JSON.stringify({ test: {} }), JSON.stringify({ test: { tmp: 3 } }), JSON.stringify({ test: { tmp: "" } })]) {
    const d = root();
    writeFileSync(join(d, "lara.local.json"), text);
    expect(resolveTestTmp(d, Date.now(), "/fallback")).toBe("/fallback");
  }
});

test("the sweep removes only old lara-* children of the configured folder", () => {
  const r = root();
  const base = join(r, "base");
  mkdirSync(join(base, "lara-old"), { recursive: true });
  mkdirSync(join(base, "lara-new"));
  mkdirSync(join(base, "other-old"));
  const now = Date.now();
  const old = new Date(now - 2 * DAY);
  utimesSync(join(base, "lara-old"), old, old);
  utimesSync(join(base, "other-old"), old, old);
  writeFileSync(join(r, "lara.local.json"), JSON.stringify({ test: { tmp: base } }));
  expect(resolveTestTmp(r, now, "/fallback")).toBe(base);
  expect(existsSync(join(base, "lara-old"))).toBe(false);
  expect(existsSync(join(base, "lara-new"))).toBe(true);
  expect(existsSync(join(base, "other-old"))).toBe(true);
});

test("the fallback is never swept", () => {
  const r = root();
  const fb = join(r, "fb");
  mkdirSync(join(fb, "lara-old"), { recursive: true });
  const old = new Date(Date.now() - 2 * DAY);
  utimesSync(join(fb, "lara-old"), old, old);
  expect(resolveTestTmp(r, Date.now(), fb)).toBe(fb);
  expect(existsSync(join(fb, "lara-old"))).toBe(true);
});
