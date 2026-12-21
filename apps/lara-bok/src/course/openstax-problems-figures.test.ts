import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { emptyGraph, type FigureBlock, type Graph, toJson } from "karta";
import { memoryStore } from "../state.ts";
import { alg, concept, fileOf, item, stub } from "../openstax/book-problems.test-support.ts";
import { MEDIA_FORMAT } from "../openstax/media.ts";
import { openstaxProblemsCourse } from "./openstax-problems.ts";

const LINE: FigureBlock = { kind: "figure", file: "Line_1.png", alt: "A rising line.", number: "1" };
const items = fileOf("Fixture Algebra", "precalculus", [
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "1", statement: "Read the slope of the line in Figure 1.\n![A rising line.](../media/Line_1.png)", figures: [LINE] }),
]);
const entry = { sha256: "a".repeat(64), bytes: 10, type: "image/png" };

/** A course folder in memory: course.json pointing at web/alg.items.json, so the book's media folder is lib/media. */
async function folder(media: { manifest: boolean; files: string[] }) {
  const files = new Map<string, string>([
    [join("lib", "course.json"), JSON.stringify({ format: "lara-bok-course", version: 1, problemSets: [], books: [{ file: "alg.md", source: alg, statementsFrom: "web/alg.items.json" }] })],
    [join("lib", "web/alg.items.json"), JSON.stringify(items)],
  ]);
  if (media.manifest) files.set(join("lib", "media", "manifest.json"), JSON.stringify({ format: MEDIA_FORMAT, version: 1, slug: "fixture", repository: "r", commit: "c", files: { "Line_1.png": entry } }));
  const store = memoryStore();
  const g = emptyGraph();
  g.sources = [alg];
  g.concepts = [concept("alg/slope", "Slope", "alg", "Chapter 1. Lines", "1.1 Slopes")];
  g.problems = [stub("alg/p1", "alg", "Exercise 1: Read a slope.", "Chapter 1. Lines", "1.1 Section Exercises", ["alg/slope"])];
  await store.write(join("lib", "course-graph.json"), toJson(g));
  const listed: string[] = [];
  const deps = {
    readText: async (p: string): Promise<string> => files.get(p) ?? Promise.reject(new Error("no file " + p)),
    listDir: async (p: string): Promise<string[]> => (listed.push(p), p === join("lib", "media") ? [...media.files, ...(media.manifest ? ["manifest.json"] : [])] : []),
    store, now: () => Date.UTC(2026, 11, 20, 12),
  };
  return { deps, store, listed };
}
const problem = async (store: ReturnType<typeof memoryStore>) => (JSON.parse((await store.read(join("lib", "course-graph.json")))!) as Graph).problems.find((p) => p.id === "alg/p1")!;

describe("course openstax-problems and the book's media folder", () => {
  test("the figure's file is in the folder and its manifest: the problem shows it and is not marked", async () => {
    const f = await folder({ manifest: true, files: ["Line_1.png"] });
    const r = await openstaxProblemsCourse("lib", f.deps, { dryRun: false });
    expect(f.listed).toEqual([join("lib", "media")]);
    const p = await problem(f.store);
    expect(p.statement.some((b) => b.kind === "figure" && b.file === "Line_1.png")).toBe(true);
    expect(p.item?.figure).toBeUndefined();
    expect(r.lines.some((l) => l.includes("Showing the book's figures: 1 (1 pictures, 0 not in the media folder). Needing the book's figure: 0."))).toBe(true);
  });
  test("the file is not there, or the manifest does not name it: the figure block stays and so does the mark", async () => {
    for (const media of [{ manifest: true, files: [] }, { manifest: false, files: ["Line_1.png"] }]) {
      const f = await folder(media);
      await openstaxProblemsCourse("lib", f.deps, { dryRun: false });
      const p = await problem(f.store);
      expect(p.statement.some((b) => b.kind === "figure")).toBe(true);
      expect(p.item?.figure).toBe(true);
    }
  });
});
