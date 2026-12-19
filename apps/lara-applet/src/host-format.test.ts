import { expect, test } from "bun:test";
import { buildManifest, validateManifest } from "lara-delat";
import { type BundleManifest, decodeManifest, encodeManifest, FormatError } from "./host-format.ts";

const h = (c: string): string => c.repeat(64);
const m: BundleManifest = {
  name: "lara",
  version: "0123456789abcdef",
  entry: "index.html",
  files: [
    { path: "style.css", sha256: h("b"), size: 3, type: "text/css; charset=utf-8" },
    { path: "index.html", sha256: h("a"), size: 7, type: "text/html; charset=utf-8" },
  ],
};

test("a manifest has exactly Zephium's five keys, files in path order, and reads back", () => {
  const text = encodeManifest(m);
  expect(text.endsWith("}\n")).toBe(true);
  expect(encodeManifest({ ...m, files: [...m.files].reverse() })).toBe(text);
  const back = decodeManifest(text);
  expect(back.files.map((f) => f.path)).toEqual(["index.html", "style.css"]);
  expect(encodeManifest(back)).toBe(text);
  expect(Object.keys(JSON.parse(text))).toEqual(["v", "name", "version", "entry", "files"]);
  // The server's reader takes it as it is.
  expect(validateManifest(JSON.parse(text))).toEqual(JSON.parse(text));
});

test("the server's manifest of the same files is the same text", async () => {
  const server = await buildManifest(m.files);
  expect(encodeManifest({ ...m, version: server.version })).toBe(JSON.stringify(server, null, 2) + "\n");
});

test("a manifest that Zephium would refuse is refused", () => {
  const base = JSON.parse(encodeManifest(m)) as Record<string, unknown>;
  const bad: Record<string, unknown>[] = [
    { ...base, v: 2 },
    { ...base, name: "Lara" },
    { ...base, version: "" },
    { ...base, version: "1.2.0" },
    { ...base, version: "ABCDEF" },
    { ...base, entry: "start.html" },
    { ...base, api: "/api/" },
    { ...base, totalBytes: 10 },
    { ...base, files: [{ path: "a", sha256: "x", size: 1, type: "t" }] },
    { ...base, files: [{ path: ".env", sha256: h("a"), size: 1, type: "text/plain" }] },
    { ...base, files: [{ path: "index.html", sha256: h("a"), size: 1, type: "text/html\r\nx: y" }] },
    { ...base, files: [{ path: "style.css", sha256: h("a"), size: 1, type: "text/css" }] },
  ];
  for (const b of bad) expect(() => decodeManifest(JSON.stringify(b))).toThrow(FormatError);
  expect(() => decodeManifest("not json")).toThrow(FormatError);
});
