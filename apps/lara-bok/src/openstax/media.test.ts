import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileOf, item } from "./book-problems.test-support.ts";
import { main } from "./cli.ts";
import {
  fetchMedia, FIRST_WAIT_MS, type Http, MANIFEST, type MediaFolder, mediaDirOfItems, nodeMediaFolder, pictureType, planMedia, rawUrl, readManifest, sha256Hex, TRIES, USER_AGENT, wantedFiles,
} from "./media.ts";
import { tinyPng } from "./tiny-png.test-support.ts";
import { removeTempDirs, tempDirSync } from "../test-tmp.ts";

afterAll(removeTempDirs);

const REPO = "https://github.com/openstax/osbooks-made-up-bundle";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const book = (files: string[][]) => {
  const f = fileOf("Fixture Algebra", "precalculus", files.map((fs, i) => item({ module: "m1", kind: "exercise", part: "section-exercises", number: String(i + 1), section: i === 0 ? "1.1" : "1.2", statement: "Look." + fs.map((x) => "\n![a](../media/" + x + ")").join("") })));
  return { ...f, source: { ...f.source, repository: REPO, commit: COMMIT } };
};
const png = tinyPng();
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const gif = new TextEncoder().encode("GIF89a....");

/** A fake HTTP: answers by URL from a table, records every call, and how many ran at once. */
function recorder(answer: (url: string, n: number) => { status: number; bytes?: Uint8Array; tooLarge?: boolean } | "throw") {
  const calls: string[] = [];
  let open = 0;
  let most = 0;
  const http: Http = {
    async get(url) {
      calls.push(url);
      open++;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 1));
      open--;
      const a = answer(url, calls.filter((c) => c === url).length);
      if (a === "throw") throw new Error("connection reset");
      return { status: a.status, bytes: a.bytes ?? new Uint8Array(), tooLarge: a.tooLarge ?? false };
    },
  };
  return { http, calls, most: () => most };
}
function memoryFolder(start: Record<string, Uint8Array> = {}) {
  const files = new Map(Object.entries(start));
  const writes: string[] = [];
  const folder: MediaFolder = {
    read: async (n) => files.get(n) ?? null,
    write: async (n, b) => void (writes.push(n), files.set(n, b)),
    list: async () => [...files.keys()],
  };
  return { folder, files, writes };
}
const sleeps: number[] = [];
const sleep = async (ms: number): Promise<void> => void sleeps.push(ms);
const url = (f: string): string => "https://raw.githubusercontent.com/openstax/osbooks-made-up-bundle/" + COMMIT + "/media/" + f;

describe("which files, from where", () => {
  test("only the items' media files, each once, in name order; one section's alone", () => {
    const b = book([["B.png", "A.jpg"], ["A.jpg", "C.gif"]]);
    expect(wantedFiles(b)).toEqual(["A.jpg", "B.png", "C.gif"]);
    expect(wantedFiles(b, "1.1")).toEqual(["A.jpg", "B.png"]);
  });
  test("the raw address at the pinned commit, and nothing for a record or a name that does not read", () => {
    expect(rawUrl(REPO, COMMIT, "A.jpg")).toBe(url("A.jpg"));
    expect(rawUrl(REPO + ".git", COMMIT, "A.jpg")).toBe(url("A.jpg"));
    for (const [r, c, f] of [["https://github.com/someone/else", COMMIT, "A.jpg"], ["https://example.org/openstax/x", COMMIT, "A.jpg"], [REPO, "main", "A.jpg"], [REPO, COMMIT, "../A.jpg"], [REPO, COMMIT, "a/b.png"], [REPO, COMMIT, "x.svg"]])
      expect(rawUrl(r!, c!, f!)).toBeNull();
  });
  test("a picture by its first bytes: JPEG, PNG, GIF; an HTML page or a Git LFS pointer is none", () => {
    expect([jpeg, png, gif].map(pictureType)).toEqual(["image/jpeg", "image/png", "image/gif"]);
    for (const t of ["<!DOCTYPE html>", "version https://git-lfs.github.com/spec/v1", "<svg></svg>", ""]) expect(pictureType(new TextEncoder().encode(t))).toBeNull();
  });
  test("the media folder sits beside web/", () => {
    expect(mediaDirOfItems(join("data", "books", "openstax-x", "web", "x.items.json"))).toBe(join("data", "books", "openstax-x", "media"));
  });
  test("the plan: files here and in the manifest are kept; the rest asked for", () => {
    const b = book([["A.jpg", "B.png"]]);
    const m = { format: "lara-bok-openstax-media" as const, version: 1 as const, slug: "s", repository: REPO, commit: COMMIT, files: { "A.jpg": { sha256: sha256Hex(jpeg), bytes: jpeg.length, type: "image/jpeg" as const } } };
    expect(planMedia(b, m, new Set(["A.jpg"]))).toEqual({ wanted: ["A.jpg", "B.png"], fetch: [{ file: "B.png", url: url("B.png") }], have: ["A.jpg"], refused: [] });
    // In the manifest but gone from the folder: asked for again.
    expect(planMedia(b, m, new Set()).fetch.map((f) => f.file)).toEqual(["A.jpg", "B.png"]);
  });
});

describe("fetching", () => {
  test("asks only for the wanted files, at most four at a time; writes each and the manifest with its sha256 and size", async () => {
    const names = Array.from({ length: 10 }, (_, i) => "F" + i + ".png");
    const r = recorder(() => ({ status: 200, bytes: png }));
    const m = memoryFolder();
    const out = await fetchMedia({ items: book([names]), folder: m.folder, http: r.http, sleep });
    expect([...r.calls].sort()).toEqual(names.map(url).sort());
    expect(r.most()).toBeLessThanOrEqual(4);
    expect(r.most()).toBeGreaterThan(1);
    expect([out.fetched, out.bytes, out.failed]).toEqual([10, 10 * png.length, []]);
    const manifest = readManifest(new TextDecoder().decode(m.files.get(MANIFEST)!))!;
    expect(manifest.files["F3.png"]).toEqual({ sha256: sha256Hex(png), bytes: png.length, type: "image/png" });
    expect([manifest.repository, manifest.commit]).toEqual([REPO, COMMIT]);
  });
  test("refuses what is not a picture, too large, or not found; tries again after a busy or lost answer, waiting longer each time", async () => {
    sleeps.length = 0;
    const r = recorder((u, n) => {
      if (u.endsWith("Html.png")) return { status: 200, bytes: new TextEncoder().encode("<html>") };
      if (u.endsWith("Big.png")) return { status: 200, tooLarge: true };
      if (u.endsWith("Gone.png")) return { status: 404 };
      if (u.endsWith("Busy.png")) return n < 3 ? { status: 503 } : { status: 200, bytes: png };
      if (u.endsWith("Lost.png")) return "throw";
      return { status: 200, bytes: jpeg };
    });
    const m = memoryFolder();
    const out = await fetchMedia({ items: book([["Html.png", "Big.png", "Gone.png", "Busy.png", "Lost.png", "Ok.jpg"]]), folder: m.folder, http: r.http, sleep, concurrency: 1 });
    expect(Object.fromEntries(out.failed.map((f) => [f.file, f.why]))).toEqual({
      "Html.png": "not a picture (its first bytes are no JPEG, PNG or GIF)", "Big.png": "larger than 5242880 bytes", "Gone.png": "the server answered 404",
      "Lost.png": "could not be reached (connection reset) after " + TRIES + " tries",
    });
    expect(r.calls.filter((c) => c.endsWith("Gone.png")).length).toBe(1);
    expect(r.calls.filter((c) => c.endsWith("Busy.png")).length).toBe(3);
    expect(sleeps).toEqual([FIRST_WAIT_MS, 2 * FIRST_WAIT_MS, FIRST_WAIT_MS, 2 * FIRST_WAIT_MS, 4 * FIRST_WAIT_MS]);
    expect([...m.files.keys()].sort()).toEqual(["Busy.png", "Ok.jpg", MANIFEST]);
  });
  test("stops at the total cap: nothing past it is written or asked for", async () => {
    const r = recorder(() => ({ status: 200, bytes: png }));
    const m = memoryFolder();
    const out = await fetchMedia({ items: book([["A.png", "B.png", "C.png", "D.png"]]), folder: m.folder, http: r.http, sleep, concurrency: 1, maxTotalBytes: 2 * png.length + 1 });
    expect([out.fetched, out.capped, r.calls.length]).toEqual([2, true, 3]);
    expect(out.failed.map((f) => f.file)).toEqual(["C.png", "D.png"]);
    expect(m.files.has("C.png")).toBe(false);
  });
  test("resumes: a second run asks for nothing; a picture left in the folder by a stopped run is kept, not asked for again", async () => {
    const m = memoryFolder({ "A.png": png, "B.png": new TextEncoder().encode("half") });
    const r = recorder(() => ({ status: 200, bytes: jpeg }));
    const first = await fetchMedia({ items: book([["A.png", "B.png", "C.jpg"]]), folder: m.folder, http: r.http, sleep });
    expect([first.kept, first.fetched]).toEqual([1, 2]);
    expect(r.calls.sort()).toEqual([url("B.png"), url("C.jpg")]);
    const again = recorder(() => ({ status: 500 }));
    const second = await fetchMedia({ items: book([["A.png", "B.png", "C.jpg"]]), folder: m.folder, http: again.http, sleep });
    expect([again.calls, second.plan.have, second.fetched]).toEqual([[], ["A.png", "B.png", "C.jpg"], 0]);
  });
  test("a dry run asks for nothing and writes nothing", async () => {
    const r = recorder(() => ({ status: 200, bytes: png }));
    const m = memoryFolder();
    const out = await fetchMedia({ items: book([["A.png", "B.png"]]), folder: m.folder, http: r.http, sleep, dryRun: true });
    expect([r.calls, m.writes, out.plan.fetch.length]).toEqual([[], [], 2]);
  });
  test("the User-Agent names no one", () => {
    expect(USER_AGENT).toMatch(/^[a-z-]+\/\d+\.\d+$/u);
  });
});

describe("lara-bok openstax media", () => {
  const setup = (): string => {
    const dir = tempDirSync("lara-media-");
    mkdirSync(join(dir, "web"));
    writeFileSync(join(dir, "web", "made-up.items.json"), JSON.stringify(book([["A.png", "B.png"], ["C.png"]])));
    return dir;
  };
  test("--dry-run lists what it would fetch and the count, and asks for nothing", async () => {
    const dir = setup();
    const lines: string[] = [];
    const r = recorder(() => ({ status: 200, bytes: png }));
    expect(await main(["media", "--book", dir, "--dry-run"], (l) => lines.push(l), { http: r.http, sleep })).toBe(0);
    expect(r.calls).toEqual([]);
    expect(lines).toContain("3 media files are shown by the items; 0 already here; 3 to fetch.");
    expect(lines).toContain("  would fetch " + url("A.png"));
  });
  test("one section's files into <book>/media with the manifest, written whole", async () => {
    const dir = setup();
    const lines: string[] = [];
    const r = recorder(() => ({ status: 200, bytes: png }));
    expect(await main(["media", "--book", dir, "--section", "1.1"], (l) => lines.push(l), { http: r.http, sleep })).toBe(0);
    expect(r.calls.sort()).toEqual([url("A.png"), url("B.png")]);
    expect(new Uint8Array(readFileSync(join(dir, "media", "A.png")))).toEqual(png);
    expect(await nodeMediaFolder(join(dir, "media")).list()).toEqual(expect.arrayContaining(["A.png", "B.png", MANIFEST]));
    expect((await nodeMediaFolder(join(dir, "media")).list()).some((n) => n.includes(".part"))).toBe(false);
    expect(lines.some((l) => l.startsWith("Fetched 2 ("))).toBe(true);
  });
});
