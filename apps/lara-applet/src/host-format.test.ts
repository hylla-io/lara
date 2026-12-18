import { expect, test } from "bun:test";
import { type BundleManifest, decodeManifest, encodeManifest, FormatError } from "./host-format.ts";

const h = (c: string): string => c.repeat(64);
const m: BundleManifest = {
  name: "lara",
  version: "0123456789abcdef",
  entry: "index.html",
  api: "/api/",
  totalBytes: 10,
  files: [
    { path: "style.css", sha256: h("b"), size: 3, type: "text/css; charset=utf-8" },
    { path: "index.html", sha256: h("a"), size: 7, type: "text/html; charset=utf-8" },
  ],
};

test("a manifest is written in one form, files in path order, and read back", () => {
  const text = encodeManifest(m);
  expect(text.endsWith("}\n")).toBe(true);
  expect(encodeManifest({ ...m, files: [...m.files].reverse() })).toBe(text);
  const back = decodeManifest(text);
  expect(back.files.map((f) => f.path)).toEqual(["index.html", "style.css"]);
  expect(encodeManifest(back)).toBe(text);
  expect(Object.keys(JSON.parse(text))).toEqual(["v", "name", "version", "entry", "api", "totalBytes", "files"]);
});

test("a manifest that breaks the format is refused", () => {
  const base = JSON.parse(encodeManifest(m)) as Record<string, unknown>;
  const bad: Record<string, unknown>[] = [
    { ...base, v: 2 },
    { ...base, name: "Lara" },
    { ...base, version: "" },
    { ...base, entry: "../x.html" },
    { ...base, api: "/" },
    { ...base, totalBytes: -1 },
    { ...base, extra: 1 },
    { ...base, files: [{ path: "a", sha256: "x", size: 1, type: "t" }] },
    { ...base, files: [{ path: ".env", sha256: h("a"), size: 1, type: "t" }] },
  ];
  for (const b of bad) expect(() => decodeManifest(JSON.stringify(b))).toThrow(FormatError);
  expect(() => decodeManifest("not json")).toThrow(FormatError);
});
