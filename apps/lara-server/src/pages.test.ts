import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { openChangeLog } from "./changelog.ts";
import { createPageStore, PageInputError } from "./pages.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const stroke = (id: string) => encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.5 }] });

async function setup(files = memoryLogFiles()) {
  let clock = 1_000;
  const log = await openChangeLog({ dir: "/data", files });
  const newId = counterIds();
  const pages = createPageStore({ log, now: () => clock, newId });
  const strokes = createStrokeStore({ log, now: () => clock, newId });
  return { files, log, pages, strokes, tick: (ms: number) => (clock += ms) };
}

test("p1 exists from the start, once", async () => {
  const s = await setup();
  await s.pages.ensureFirst();
  await s.pages.ensureFirst();
  expect(await s.pages.list()).toEqual([{ id: "p1", title: "Page 1", created: 1000, updated: 1000, strokes: 0 }]);
});

test("make, rename and list newest first, with visible strokes counted", async () => {
  const s = await setup();
  await s.pages.ensureFirst();
  s.tick(10);
  const made = await s.pages.create({ title: "  Fysik  " });
  expect(made).toEqual({ id: "00000000-0000-4000-8000-000000000002", title: "Fysik", created: 1010, updated: 1010, strokes: 0 });
  s.tick(10);
  const untitled = await s.pages.create({});
  expect(untitled.title).toBe("Untitled");
  s.tick(10);
  const renamed = await s.pages.rename({ id: made.id, title: "Physics" });
  expect(renamed).toEqual({ ...made, title: "Physics", updated: 1030 });
  expect(await s.pages.rename({ id: "nope", title: "x" })).toBeNull();
  await expect(s.pages.rename({ id: made.id, title: " " })).rejects.toBeInstanceOf(PageInputError);
  await expect(s.pages.create({ title: "x".repeat(201) })).rejects.toBeInstanceOf(PageInputError);
  await expect(s.pages.create({ title: "a" + String.fromCharCode(7) + "b" })).rejects.toBeInstanceOf(PageInputError);

  expect((await s.strokes.add("p1", stroke("a"))).stored).toBe(true);
  await s.strokes.add("p1", stroke("b"));
  await s.strokes.add("p1", stroke("b"));
  await s.strokes.hide("p1", JSON.stringify({ ids: ["a"] }));
  const list = await s.pages.list();
  expect(list.map((p) => [p.id, p.title, p.strokes])).toEqual([
    [untitled.id, "Untitled", 0],
    [made.id, "Physics", 0],
    ["p1", "Page 1", 1],
  ]);
});

test("pages survive a restart", async () => {
  const s = await setup();
  await s.pages.ensureFirst();
  const made = await s.pages.create({ title: "A" });
  await s.pages.rename({ id: made.id, title: "B" });
  const again = await setup(s.files);
  await again.pages.ensureFirst();
  expect((await again.pages.list()).map((p) => [p.id, p.title])).toEqual([
    [made.id, "B"],
    ["p1", "Page 1"],
  ]);
});

test("remove: the page leaves the list for good; an unknown id is false", async () => {
  const s = await setup();
  await s.pages.ensureFirst();
  s.tick(10);
  const made = await s.pages.create({ title: "Scratch" });
  expect(await s.pages.remove(made.id)).toBe(true);
  expect((await s.pages.list()).map((p) => p.id)).toEqual(["p1"]);
  expect(await s.pages.remove(made.id)).toBe(false);
  expect(await s.pages.remove("nope")).toBe(false);
});
