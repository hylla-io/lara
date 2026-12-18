import { expect, test } from "bun:test";
import { ContractError } from "./entry.ts";
import { buildManifest, isAppletPath, validateManifest } from "./manifest.ts";

const h = (c: string): string => c.repeat(64);

test("a manifest is built in path order with a stable version", async () => {
  const files = [
    { path: "style.css", sha256: h("b"), size: 3, type: "text/css; charset=utf-8" },
    { path: "index.html", sha256: h("a"), size: 5, type: "text/html; charset=utf-8" },
  ];
  const m = await buildManifest(files);
  expect(m.files.map((f) => f.path)).toEqual(["index.html", "style.css"]);
  expect(m.version).toMatch(/^[0-9a-f]{16}$/);
  expect((await buildManifest([...files].reverse())).version).toBe(m.version);
  expect((await buildManifest([{ ...files[0]!, size: 4 }, files[1]!])).version).not.toBe(m.version);
  expect(validateManifest(JSON.parse(JSON.stringify(m)))).toEqual(m);
});

test("bad manifests and paths are refused", async () => {
  await expect(buildManifest([{ path: "style.css", sha256: h("b"), size: 3, type: "text/css" }])).rejects.toThrow(ContractError);
  const cases: Array<[string, boolean]> = [
    ["index.html", true],
    ["assets/ink-page.js", true],
    ["../x", false],
    [".env", false],
    ["a//b", false],
    ["/abs", false],
    ["a\\b", false],
  ];
  for (const [path, want] of cases) expect({ path, got: isAppletPath(path) }).toEqual({ path, got: want });
});
