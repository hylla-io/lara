import { expect, test } from "bun:test";
import { PackError, planBundle } from "./bundle.ts";
import { decodeManifest } from "./host-format.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const site = (): Map<string, Uint8Array> =>
  new Map([
    ["index.html", enc('<link rel="stylesheet" href="/style.css"><script type="module" src="/assets/page.js"></script>')],
    ["style.css", enc("body{margin:0}")],
    ["assets/page.js", enc('fetch("/api/pages")')],
  ]);

async function problems(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PackError) return e.message;
    throw e;
  }
  return "";
}

test("the plan is the same for the same files, in any order, and its total holds the manifest", async () => {
  const a = await planBundle(site(), { name: "lara" });
  const b = await planBundle(new Map([...site()].reverse()), { name: "lara" });
  expect(b.manifestText).toBe(a.manifestText);
  const m = decodeManifest(a.manifestText);
  expect(m.version).toMatch(/^[0-9a-f]{16}$/);
  expect(m.files.map((f) => f.path)).toEqual(["assets/page.js", "index.html", "style.css"]);
  const fileBytes = [...site().values()].reduce((n, x) => n + x.length, 0);
  expect(a.totalBytes).toBe(fileBytes + enc(a.manifestText).length);
  expect(m.files.find((f) => f.path === "style.css")!.sha256).toBe(new Bun.CryptoHasher("sha256").update("body{margin:0}").digest("hex"));
  const changed = site();
  changed.set("style.css", enc("body{margin:1}"));
  expect((await planBundle(changed, { name: "lara" })).manifest.version).not.toBe(m.version);
  expect((await planBundle(site(), { name: "lara", version: "0a1b" })).manifest.version).toBe("0a1b");
});

test("a pack with network references fails with the whole list", async () => {
  const s = site();
  s.set("assets/page.js", enc('fetch("https://api.example.com/x");fetch("/sync/push")'));
  s.set("style.css", enc("@import url(//fonts.example.com/a.css);"));
  const msg = await problems(planBundle(s, { name: "lara" }));
  expect(msg).toContain("assets/page.js:1 absolute-url https://api.example.com/x");
  expect(msg).toContain("assets/page.js:1 load-outside /sync/push");
  expect(msg).toContain("style.css:1 protocol-relative //fonts.example.com/a.css");
});

test("a bad name, a missing entry, a stray manifest.json, a bad path and an oversized bundle are refused", async () => {
  expect(await problems(planBundle(site(), { name: "Lara" }))).toContain("lower-case letter");
  const noEntry = site();
  noEntry.delete("index.html");
  expect(await problems(planBundle(noEntry, { name: "lara" }))).toContain("the entry index.html is not among the files");
  expect(await problems(planBundle(site(), { name: "lara", version: "a b" }))).toContain("version");
  expect(await problems(planBundle(site(), { name: "lara", version: "1.2.0" }))).toContain("lower-case hex");
  const withManifest = site();
  withManifest.set("manifest.json", enc("{}"));
  expect(await problems(planBundle(withManifest, { name: "lara" }))).toContain("its own manifest.json");
  const dotted = site();
  dotted.set(".env", enc("x"));
  expect(await problems(planBundle(dotted, { name: "lara" }))).toContain("not a plain relative path");
  expect(await problems(planBundle(site(), { name: "lara", maxBytes: 100 }))).toContain("over the cap of 100");
});
