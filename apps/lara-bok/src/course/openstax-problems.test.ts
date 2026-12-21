import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Graph, toJson } from "karta";
import { memoryStore, type StateStore } from "../state.ts";
import { runCli } from "../cli.ts";
import type { CliDeps } from "../cli-common.ts";
import { alg, algebra, calc, calculus, course } from "../openstax/book-problems.test-support.ts";
import { openstaxBackup, openstaxProblemsCourse } from "./openstax-problems.ts";
import type { Held } from "./pieces.ts";

const DAY = Date.UTC(2026, 11, 20, 12);
const held: Held[] = [
  { stage: "B", what: "alg: a range", faults: ["thin"], grain: "item", reason: "thin-statement", book: "alg", chapter: "Chapter 1. Lines", item: "problem", title: "Exercise 1–3", sections: ["1.1 Section Exercises"] },
  { stage: "B", what: "alg: nine", faults: ["thin"], grain: "item", reason: "thin-statement", book: "alg", chapter: "Chapter 1. Lines", item: "problem", title: "Exercise 9", sections: ["1.1 Section Exercises"] },
];

/** A built course in memory: course.json pointing at two items files, the graph, and held.json. */
async function folder(): Promise<{ files: Map<string, string>; store: StateStore; writes: string[]; deps: { readText(p: string): Promise<string>; store: StateStore; now(): number } }> {
  const files = new Map<string, string>([
    [join("lib", "course.json"), JSON.stringify({ format: "lara-bok-course", version: 1, problemSets: [], books: [
      { file: "alg.md", source: alg, statementsFrom: "web/alg.items.json" }, { file: "calc.md", source: calc, statementsFrom: "web/calc.items.json" },
    ] })],
    [join("lib", "web/alg.items.json"), JSON.stringify(algebra)], [join("lib", "web/calc.items.json"), JSON.stringify(calculus)],
  ]);
  const inner = memoryStore();
  const writes: string[] = [];
  const store: StateStore = { ...inner, write: async (p, t) => (writes.push(p), inner.write(p, t)) };
  await inner.write(join("lib", "course-graph.json"), toJson(course()));
  await inner.write(join("lib", "held.json"), JSON.stringify({ held, untagged: [] }, null, 2) + "\n");
  const readText = async (p: string): Promise<string> => files.get(p) ?? Promise.reject(new Error("no file " + p));
  return { files, store, writes, deps: { readText, store, now: () => DAY } };
}

describe("lara-bok course openstax-problems", () => {
  test("a dry run reports and writes nothing", async () => {
    const f = await folder();
    const r = await openstaxProblemsCourse("lib", f.deps, { dryRun: true });
    expect(f.writes).toEqual([]);
    expect(r.lines).toContain("Dry run: nothing was written.");
    expect(r.lines.some((l) => l.startsWith("alg: 7 problems, 1 in the book's words, 6 that only pointed at it."))).toBe(true);
    expect(r.lines).toContain("Held for a person: 1 of 2 thin-statement entries of these books released, their problems now posed.");
  });

  test("writes the graph and held.json after a dated copy of each, and a second run writes nothing", async () => {
    const f = await folder();
    const graphBefore = await f.store.read(join("lib", "course-graph.json"));
    const heldBefore = await f.store.read(join("lib", "held.json"));
    const r = await openstaxProblemsCourse("lib", f.deps, { dryRun: false });
    const g = join("lib", "course-graph.json");
    const h = join("lib", "held.json");
    expect(openstaxBackup(g, "2026-12-20")).toBe(join("lib", "course-graph.pre-openstax-problems.2026-12-20.bak.json"));
    expect(f.writes).toEqual([openstaxBackup(g, "2026-12-20"), g, openstaxBackup(h, "2026-12-20"), h]);
    expect(r.wrote).toEqual([g, h]);
    expect(await f.store.read(openstaxBackup(g, "2026-12-20"))).toBe(graphBefore);
    expect(await f.store.read(openstaxBackup(h, "2026-12-20"))).toBe(heldBefore);
    const after = JSON.parse((await f.store.read(g))!) as Graph;
    expect(after.problems.find((p) => p.id === "alg/p1")?.item?.label).toBe("Example 1");
    expect((JSON.parse((await f.store.read(h))!) as { held: Held[]; untagged: unknown[] })).toEqual({ held: [held[1]!], untagged: [] });
    f.writes.length = 0;
    const again = await openstaxProblemsCourse("lib", f.deps, { dryRun: false });
    expect(f.writes).toEqual([]);
    expect(again.lines.at(-1)).toBe("Nothing to change: the problems and the units are as this pass makes them.");
  });

  test("with a curriculum: each unit lists its concepts' problems after the pass, curriculum.json kept as it was beside it", async () => {
    const f = await folder();
    const cur = { format: "lara-bok-curriculum", version: 1, reviews: { scheduler: "simple", daysPerUnit: 2 }, held: [], tracks: [
      { id: "precalculus", group: "relearn", name: "Precalculus", placement: [], empty: false, units: [
        { id: "unit/precalculus/1", title: "Slopes", concepts: ["alg/slope", "alg/vertical-line"], readings: [], problems: [], reviews: [], needsFrom: [] },
        { id: "unit/precalculus/2", title: "Intercepts", concepts: ["alg/intercept"], readings: [], problems: [], reviews: [], needsFrom: [] },
      ] },
    ] };
    const curPath = join("lib", "curriculum.json");
    await f.store.write(curPath, JSON.stringify(cur, null, 2) + "\n");
    await f.store.write(join("lib", "games.json"), JSON.stringify({ format: "lara-bok-games", version: 1, games: [] }) + "\n");
    f.writes.length = 0;
    const r = await openstaxProblemsCourse("lib", f.deps, { dryRun: false });
    expect(r.wrote).toContain(curPath);
    expect(await f.store.read(openstaxBackup(curPath, "2026-12-20"))).toBe(JSON.stringify(cur, null, 2) + "\n");
    const after = JSON.parse((await f.store.read(curPath))!) as typeof cur & { tracks: { units: { problems: string[] }[] }[] };
    expect(after.tracks[0]!.units.map((u) => u.problems.length > 0)).toEqual([true, true]);
    expect(r.lines).toContain("Units of Precalculus: 2 of 2 list problems (before: 0), " + after.tracks[0]!.units.reduce((n, u) => n + u.problems.length, 0) + " problems listed.");
    f.writes.length = 0;
    await openstaxProblemsCourse("lib", f.deps, { dryRun: false });
    expect(f.writes).toEqual([]);
  });

  test("a course an earlier pass wrote comes out as the course before it: the same graph and held list", async () => {
    const before = await folder();
    await openstaxProblemsCourse("lib", before.deps, { dryRun: false });
    const passed = (await before.store.read(join("lib", "course-graph.json")))!;
    // An earlier pass's graph: an added problem tied loosely, and one added that today's rules leave out.
    const g = JSON.parse(passed) as Graph;
    const added = g.problems.find((p) => p.item?.added === true)!;
    added.concepts = ["alg/vertical-line"];
    g.problems.push({ ...added, id: "alg/problem-loose", item: { ...added.item!, ref: "m1#it-elsewhere" } });
    const later = await folder();
    await later.store.write(join("lib", "course-graph.json"), toJson(g));
    await later.store.write(join("lib", "held.json"), (await before.store.read(join("lib", "held.json")))!);
    await openstaxProblemsCourse("lib", later.deps, { dryRun: false });
    expect(await later.store.read(join("lib", "course-graph.json"))).toBe(passed);
    expect(await later.store.read(join("lib", "held.json"))).toBe(await before.store.read(join("lib", "held.json")));
  });

  test("the command line: --dry-run, its report, and nothing sent", async () => {
    const f = await folder();
    const lines: string[] = [];
    const d = { readText: f.deps.readText, writeText: async () => undefined, print: (l: string) => void lines.push(l), store: f.store, now: () => DAY,
      makeModel: () => { throw new Error("no model"); }, ledger: () => { throw new Error("no ledger"); }, fetch: async () => { throw new Error("no network"); } } as unknown as CliDeps;
    expect(await runCli(["course", "openstax-problems", "--library", "lib", "--dry-run"], d)).toBe(0);
    expect(f.writes).toEqual([]);
    expect(lines.at(-2)).toBe("Dry run: nothing was written.");
    expect(lines.at(-1)).toBe("Nothing was sent.");
  });

  test("a course not built yet is refused, and nothing is written", async () => {
    const f = await folder();
    const empty = { ...f.deps, store: { ...f.store, read: async (p: string) => (p.endsWith("course-graph.json") ? null : f.store.read(p)) } };
    await expect(openstaxProblemsCourse("lib", empty, { dryRun: false })).rejects.toThrow("build the course first");
    expect(f.writes).toEqual([]);
  });
});
