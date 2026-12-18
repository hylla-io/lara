/**
 * Narration for a list of scenes, such as paj's demo scenes: one folder per scene with its sentence clips, the
 * joined scene file and narration.json, and an index, demo.json, that a page server serves beside them. A page
 * reads demo.json and hands each scene's narration to paj's withNarration with the scene folder as its base.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Joiner } from "./join.ts";
import { narrate, type Narration, type SpeakFn } from "./narrate.ts";

export interface SceneText {
  readonly title: string;
  readonly sentences: readonly string[];
}

export interface DemoScene {
  readonly title: string;
  /** The scene's folder inside the out folder, such as "01-the-unit-circle". */
  readonly dir: string;
  readonly narration: Narration;
}

export interface DemoIndex {
  readonly voice: string;
  readonly scenes: readonly DemoScene[];
}

export interface NarrateScenesOptions {
  readonly scenes: readonly SceneText[];
  readonly voice: string;
  readonly speak: SpeakFn;
  readonly join: Joiner;
  readonly outDir: string;
  readonly speed?: number;
}

/** A folder name from a title: lower-case letters and digits joined by hyphens, at most 40 characters. */
export function slug(title: string): string {
  const s = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return s === "" ? "scene" : s;
}

export async function narrateScenes(options: NarrateScenesOptions): Promise<DemoIndex> {
  if (options.scenes.length === 0) throw new Error("lara-rost: no scenes to narrate");
  await mkdir(options.outDir, { recursive: true });
  const scenes: DemoScene[] = [];
  // One scene after another, for the same reason narrate speaks one sentence at a time.
  for (const [i, scene] of options.scenes.entries()) {
    const dir = `${String(i + 1).padStart(2, "0")}-${slug(scene.title)}`;
    const narration = await narrate({
      sentences: scene.sentences,
      voice: options.voice,
      speak: options.speak,
      join: options.join,
      outDir: join(options.outDir, dir),
      ...(options.speed === undefined ? {} : { speed: options.speed }),
    });
    scenes.push({ title: scene.title, dir, narration });
  }
  const index: DemoIndex = { voice: options.voice, scenes };
  await writeFile(join(options.outDir, "demo.json"), JSON.stringify(index, null, 2) + "\n");
  return index;
}
