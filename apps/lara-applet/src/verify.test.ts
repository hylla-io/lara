import { expect, test } from "bun:test";
import { planBundle } from "./bundle.ts";
import { encodeManifest, MANIFEST_FILE } from "./host-format.ts";
import { verifyFiles } from "./verify.ts";

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

async function good(): Promise<Map<string, Uint8Array>> {
  const files = new Map([
    ["index.html", enc('<script type="module" src="/assets/page.js"></script>')],
    ["assets/page.js", enc('fetch("/api/x")')],
  ]);
  const plan = await planBundle(files, { name: "lara" });
  return new Map([...files, [MANIFEST_FILE, enc(plan.manifestText)]]);
}

test("a packed bundle passes", async () => {
  const r = await verifyFiles(await good(), { name: "lara" });
  expect(r.problems).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.manifest!.totalBytes).toBe(r.totalBytes);
});

test("each fault is found", async () => {
  const cases: [string, (b: Map<string, Uint8Array>) => void, RegExp][] = [
    ["changed file", (b) => b.set("assets/page.js", enc('fetch("/api/y")')), /does not match its sha256/],
    ["longer file", (b) => b.set("assets/page.js", enc('fetch("/api/xy")')), /bytes, the manifest says/],
    ["stray file", (b) => b.set(".DS_Store", enc("")), /\.DS_Store is a stray file/],
    ["missing file", (b) => b.delete("assets/page.js"), /listed but missing/],
    ["no manifest", (b) => b.delete(MANIFEST_FILE), /there is no manifest\.json/],
    ["broken manifest", (b) => b.set(MANIFEST_FILE, enc("{")), /not JSON/],
  ];
  for (const [what, change, want] of cases) {
    const b = await good();
    change(b);
    const r = await verifyFiles(b);
    expect({ what, ok: r.ok }).toEqual({ what, ok: false });
    expect(r.problems.join("\n")).toMatch(want);
  }
});

test("the paired name, the entry, the cap, odd entries and network references are checked", async () => {
  expect((await verifyFiles(await good(), { name: "other" })).problems.join()).toMatch(/not the paired name other/);
  expect((await verifyFiles(await good(), { maxBytes: 10 })).problems.join()).toMatch(/over the cap of 10/);
  expect((await verifyFiles(await good(), {}, ["link"])).problems).toContain("link is not a plain file");

  const b = await good();
  const m = JSON.parse(new TextDecoder().decode(b.get(MANIFEST_FILE))) as { entry: string; name: string };
  const noEntry = new Map(b);
  noEntry.set(MANIFEST_FILE, enc(JSON.stringify({ ...m, entry: "start.html" })));
  expect((await verifyFiles(noEntry)).problems.join()).toMatch(/entry start\.html is not among the files/);

  // A bundle whose hashes are right but whose page reaches out: made by hand, as pack refuses it.
  const out = new Map([["index.html", enc('<script src="https://cdn.example.com/x.js"></script>')]]);
  const sha = new Bun.CryptoHasher("sha256").update(out.get("index.html")!).digest("hex");
  const files = [{ path: "index.html", sha256: sha, size: out.get("index.html")!.length, type: "text/html; charset=utf-8" }];
  let total = out.get("index.html")!.length;
  for (let i = 0; i < 3; i++) total = out.get("index.html")!.length + enc(encodeManifest({ name: "lara", version: "1", entry: "index.html", api: "/api/", totalBytes: total, files })).length;
  out.set(MANIFEST_FILE, enc(encodeManifest({ name: "lara", version: "1", entry: "index.html", api: "/api/", totalBytes: total, files })));
  const r = await verifyFiles(out);
  expect(r.problems).toEqual(["network reference index.html:1 absolute-url https://cdn.example.com/x.js"]);
});
