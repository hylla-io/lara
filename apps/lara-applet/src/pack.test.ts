import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pack } from "./pack.ts";
import { readTreeAll } from "./tree.ts";
import { verify } from "./verify.ts";

const roots: string[] = [];
async function temp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), "lara-applet-test-"));
  roots.push(d);
  return d;
}
afterAll(async () => {
  for (const d of roots) await rm(d, { recursive: true, force: true });
});

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const build = async (): Promise<Map<string, Uint8Array>> =>
  new Map([
    ["index.html", enc('<script type="module" src="assets/page.js"></script>')],
    ["assets/page.js", enc('fetch("/api/x")')],
  ]);

test("packing the same site twice gives the same bytes, and the bundle verifies", async () => {
  const root = await temp();
  const a = await pack({ build, name: "lara", out: join(root, "a") });
  await pack({ build, name: "lara", out: join(root, "b") });
  const [ta, tb] = await Promise.all([readTreeAll(join(root, "a")), readTreeAll(join(root, "b"))]);
  expect([...tb.files.keys()]).toEqual([...ta.files.keys()]);
  for (const [p, bytes] of ta.files) expect(Buffer.compare(bytes, tb.files.get(p)!)).toBe(0);
  expect(new TextDecoder().decode(ta.files.get("manifest.json"))).toBe(a.manifestText);
  const r = await verify(join(root, "a"), { name: "lara" });
  expect(r.problems).toEqual([]);
  expect(r.totalBytes).toBe(a.totalBytes);
});

test("pack reads a site folder and writes only into an empty folder", async () => {
  const root = await temp();
  const siteDir = join(root, "site");
  for (const [p, b] of await build()) {
    await Bun.write(join(siteDir, p), b);
  }
  const r = await pack({ siteDir, name: "lara", out: join(root, "out") });
  expect(r.manifest.files.length).toBe(2);
  expect(await readFile(join(root, "out", "assets", "page.js"), "utf8")).toBe('fetch("/api/x")');
  await expect(pack({ siteDir, name: "lara", out: join(root, "out") })).rejects.toThrow(/not empty/);
});

test("a link in the bundle folder fails verify, and in a site folder fails pack", async () => {
  const root = await temp();
  await pack({ build, name: "lara", out: join(root, "out") });
  await symlink(join(root, "out", "index.html"), join(root, "out", "again.html"));
  expect((await verify(join(root, "out"))).problems).toContain("again.html is not a plain file");
  await writeFile(join(root, "x.txt"), "x");
  await expect(pack({ siteDir: join(root, "out"), name: "lara", out: join(root, "o2") })).rejects.toThrow(/not plain files/);
});
