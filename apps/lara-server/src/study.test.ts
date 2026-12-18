import { expect, test } from "bun:test";
import { simpleScheduler } from "karta";
import { createStudy, masteryText, parseMastery, StudyFullError, StudyStoreError } from "./study.ts";
import { cyclicGraph, smallGraph } from "./study-fixture.ts";
import { memoryTextFile } from "./test-fakes.ts";

const DAY = 86_400_000;

function setup(options: { graph?: string | null; mastery?: string | null; maxMasteryBytes?: number } = {}) {
  const graphFile = memoryTextFile(options.graph ?? null);
  const masteryFile = memoryTextFile(options.mastery ?? null);
  const clock = { now: 10 * DAY };
  const study = createStudy({
    graphFile,
    masteryFile,
    scheduler: simpleScheduler(),
    now: () => clock.now,
    ...(options.maxMasteryBytes !== undefined ? { maxMasteryBytes: options.maxMasteryBytes } : {}),
  });
  return { study, graphFile, masteryFile, clock };
}

test("with no graph file the graph is empty and nothing is mastered or next", async () => {
  const s = setup();
  expect((await s.study.graph()).concepts).toEqual([]);
  expect(await s.study.mastered()).toEqual([]);
  expect(await s.study.next()).toEqual([]);
});

test("a graph that passes the checker is stored whole; one that fails is refused and nothing is written", async () => {
  const s = setup();
  const bad = await s.study.replaceGraph(cyclicGraph());
  expect(bad.ok).toBe(false);
  expect(s.graphFile.writes).toBe(0);
  const shape = await s.study.replaceGraph({ format: "karta", version: 9 });
  expect(shape.ok).toBe(false);
  const good = await s.study.replaceGraph(smallGraph());
  expect(good.ok).toBe(true);
  expect(JSON.parse(s.graphFile.text!)).toEqual(smallGraph());
  expect(await s.study.next()).toEqual([{ id: "a", title: "Concept a", one_line: "What a is." }]);
});

test("a stored graph that does not read is an error, not an empty graph", async () => {
  await expect(setup({ graph: "{" }).study.graph()).rejects.toBeInstanceOf(StudyStoreError);
  await expect(setup({ graph: '{"format":"other"}' }).study.graph()).rejects.toBeInstanceOf(StudyStoreError);
  await expect(setup({ mastery: '{"v":2}' }).study.mastered()).rejects.toBeInstanceOf(StudyStoreError);
});

test("a review is stored at the server's time, with credit flowing along encompasses edges", async () => {
  const s = setup({ graph: JSON.stringify(smallGraph()) });
  const after = await s.study.review("a", "good");
  expect(after).toEqual({ mastered: ["a"], due: [{ id: "a", at: 11 * DAY }] });
  expect(await s.study.next()).toEqual([
    { id: "b", title: "Concept b", one_line: "What b is." },
    { id: "c", title: "Concept c", one_line: "What c is." },
  ]);
  s.clock.now = 12 * DAY;
  const c = await s.study.review("c", "easy");
  expect(c?.mastered).toEqual(["a", "c"]);
  const stored = parseMastery(s.masteryFile.text);
  expect(stored.get("a")).toEqual([
    { at: 10 * DAY, grade: 3, credit: 1 },
    { at: 12 * DAY, grade: 4, credit: 0.5 },
  ]);
  expect(stored.get("c")).toEqual([{ at: 12 * DAY, grade: 4, credit: 1 }]);
});

test("mastery fades with time: a concept reviewed long ago is due and no longer mastered", async () => {
  const s = setup({ graph: JSON.stringify(smallGraph()) });
  await s.study.review("a", "good");
  s.clock.now = 40 * DAY;
  expect(await s.study.mastered()).toEqual([]);
});

test("a review of a concept the graph lacks is refused and nothing is written", async () => {
  const s = setup({ graph: JSON.stringify(smallGraph()) });
  expect(await s.study.review("zz", "good")).toBeNull();
  expect(s.masteryFile.writes).toBe(0);
});

test("a review that would pass the mastery cap is refused and the file is kept", async () => {
  const s = setup({ graph: JSON.stringify(smallGraph()), maxMasteryBytes: 40 });
  await expect(s.study.review("a", "good")).rejects.toBeInstanceOf(StudyFullError);
  expect(s.masteryFile.writes).toBe(0);
});

test("explain and plan use the stored mastery and the server's time", async () => {
  const s = setup({ graph: JSON.stringify(smallGraph()) });
  await s.study.review("a", "good");
  const b = await s.study.explain("b");
  expect(b?.ok && b.value.ready).toBe(true);
  expect(b?.ok && b.value.prerequisites).toEqual([{ id: "a", title: "Concept a", one_line: "What a is.", mastered: true }]);
  expect(await s.study.explain("zz")).toBeNull();
  const p = await s.study.plan({ goal: ["d"], minutesPerDay: 30, days: 2 });
  expect(p.ok).toBe(true);
  if (!p.ok) return;
  expect(p.value.days[0]!.at).toBe(10 * DAY);
  expect(p.value.days.flatMap((d) => d.items.filter((i) => i.kind === "new").map((i) => i.conceptId))).toEqual(["b", "d"]);
  const bad = await s.study.plan({ goal: ["zz"], minutesPerDay: 30, days: 2 });
  expect(bad.ok).toBe(false);
});

test("the mastery file reads back as written", () => {
  const h = new Map([["a", [{ at: 1, grade: 3 as const, credit: 1 }]]]);
  expect(parseMastery(masteryText(h))).toEqual(h);
  expect(parseMastery(null)).toEqual(new Map());
  expect(() => parseMastery('{"v":1,"histories":{"a":[{"at":1,"grade":7,"credit":1}]}}')).toThrow(StudyStoreError);
});

test("two reviews at once are both kept", async () => {
  const s = setup({ graph: JSON.stringify(smallGraph()) });
  await Promise.all([s.study.review("a", "good"), s.study.review("a", "hard")]);
  expect(parseMastery(s.masteryFile.text).get("a")?.map((e) => e.grade)).toEqual([3, 2]);
});
