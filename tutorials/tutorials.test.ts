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
import { sentencesOf, wordsIn } from "./timing.ts";

describe("the tutorials", () => {
  test("twelve, in the order of the brief, ids unique", () => {
    expect(TUTORIALS.length).toBe(12);
    expect(new Set(TUTORIALS.map((l) => l.tutorial.id)).size).toBe(12);
    expect(TUTORIALS.map((l) => l.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  test("each file is named by its id", () => {
    for (const l of TUTORIALS) expect(l.file).toBe(l.tutorial.id + ".ts");
  });
  test("short sentences, one idea each: no sentence over 22 words", () => {
    for (const l of TUTORIALS) for (const s of l.tutorial.steps) for (const sentence of sentencesOf(s.say)) expect([l.tutorial.id, wordsIn(sentence) <= 22]).toEqual([l.tutorial.id, true]);
  });
  test("only Train your hand is being rebuilt, and it has no steps yet", () => {
    expect(TUTORIALS.filter((l) => l.tutorial.rebuilding === true).map((l) => l.tutorial.id)).toEqual(["train-your-hand"]);
    expect(TUTORIALS.find((l) => l.tutorial.id === "train-your-hand")!.tutorial.steps.length).toBe(0);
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
