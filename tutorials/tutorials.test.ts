/**
 * The tutorials as a whole: each is well formed and written in the owner's style; the Help page's catalog is what the
 * scripts make; and, only when media have been made, each tutorial's media were made from its script as it is now.
 */
import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { MEDIA_DIR } from "./paths.ts";
import { hashOf, TUTORIALS } from "./all.ts";
import { CATALOG_PATH, catalogText } from "./catalog.ts";
import { parseManifest, staleLines, type TutorialManifest } from "./manifest.ts";
import { sayOf } from "./format.ts";
import { sentencesOf, wordsIn } from "./timing.ts";

describe("the tutorials", () => {
  test("sixteen, from the first minute to depth, ids unique", () => {
    expect(TUTORIALS.map((l) => l.tutorial.id)).toEqual(["first-page", "tool-panel", "undo-and-fingers", "library", "paper-and-pages", "sections", "agent-on-page", "ask-and-explain", "speech", "explainers", "course", "train-your-hand", "your-hand", "settings", "storage", "inside-ro"]);
    expect(new Set(TUTORIALS.map((l) => l.tutorial.id)).size).toBe(16);
    expect(TUTORIALS.map((l) => l.number)).toEqual(TUTORIALS.map((_, i) => i + 1));
  });
  test("nothing said twice: no sentence is in two steps", () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const l of TUTORIALS) for (const s of l.tutorial.steps) for (const sentence of sentencesOf(sayOf(s))) {
      const k = sentence.toLowerCase();
      if (seen.has(k)) twice.push(sentence + " (" + seen.get(k) + ", " + l.tutorial.id + ")");
      else seen.set(k, l.tutorial.id);
    }
    expect(twice).toEqual([]);
  });
  test("each has a Try it into the real place", () => {
    expect(TUTORIALS.filter((l) => l.tutorial.tryIt === undefined).map((l) => l.tutorial.id)).toEqual([]);
  });
  test("each file is named by its id", () => {
    for (const l of TUTORIALS) expect(l.file).toBe(l.tutorial.id + ".ts");
  });
  test("short sentences, one idea each: no sentence over 22 words", () => {
    for (const l of TUTORIALS) for (const s of l.tutorial.steps) for (const sentence of sentencesOf(sayOf(s))) expect([l.tutorial.id, wordsIn(sentence) <= 22]).toEqual([l.tutorial.id, true]);
  });
  test("none is being rebuilt: every tutorial has its steps", () => {
    expect(TUTORIALS.filter((l) => l.tutorial.rebuilding === true || l.tutorial.steps.length === 0).map((l) => l.tutorial.id)).toEqual([]);
  });
  test("the Help page's catalog is what the scripts make (else: bun run tutorials --text)", async () => {
    expect(await readFile(CATALOG_PATH, "utf8")).toBe(await catalogText(TUTORIALS));
  });
});

describe("the made media", () => {
  test("match their scripts, when any are made (else: bun run tutorials)", async () => {
    const made = new Map<string, TutorialManifest>();
    let names: string[] = [];
    try {
      names = await readdir(MEDIA_DIR);
    } catch {
      names = [];
    }
    for (const n of names) {
      if (n.startsWith(".") || n === "index.vtt") continue;
      const m = parseManifest(JSON.parse(await readFile(join(MEDIA_DIR, n, "manifest.json"), "utf8")));
      made.set(m.id, m);
    }
    const scripts = await Promise.all(TUTORIALS.filter((l) => l.tutorial.rebuilding !== true).map(async (l) => ({ number: l.number, id: l.tutorial.id, title: l.tutorial.title, hash: await hashOf(l) })));
    expect(staleLines(scripts, made)).toEqual([]);
  });
});
