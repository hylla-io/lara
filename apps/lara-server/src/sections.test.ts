import { expect, test } from "bun:test";
import { READING_VERSION, type Reading } from "blicka";
import { encodeStroke } from "linje";
import { openChangeLog } from "./changelog.ts";
import { createReadingStore } from "./readings.ts";
import { createSectionStore, foldSections, IMPLICIT_SECTION, SectionExistsError, SectionInputError } from "./sections.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const stroke = (id: string): string =>
  encodeStroke({
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" },
    samples: [
      { x: 1, y: 2, t: 0, pressure: 0.4 },
      { x: 3, y: 4, t: 8, pressure: 0.6 },
    ],
  });

const text = (t: string) => ({ kind: "text", text: { blocks: [{ kind: "text", text: t }] } });

async function setup() {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  let clock = 1000;
  const now = () => clock++;
  const newId = counterIds();
  return { log, strokes: createStrokeStore({ log, now, newId }), sections: createSectionStore({ log, now, newId }), readings: createReadingStore({ log, now, newId }) };
}

test("add, change and remove sections, each a change-log entry; listed by order key", async () => {
  const s = await setup();
  expect(await s.sections.list("p1")).toEqual([]);
  const a = await s.sections.add("p1", { id: "a", order: "V", ...text("first") });
  expect(a).toMatchObject({ id: "a", page: "p1", order: "V", kind: "text", text: { blocks: [{ kind: "text", text: "first" }] }, show: { as: "typed" } });
  // No order: it goes after the last one.
  const b = await s.sections.add("p1", { id: "b", kind: "explainer", explainer: { style: "walk", blocks: [{ kind: "math", latex: "a^2+b^2=c^2" }] } });
  expect(b.order > "V").toBe(true);
  // An id is made when none is given.
  const c = await s.sections.add("p1", { order: "A", kind: "ink", ink: { strokeIds: [] }, show: { as: "hand", hand: { clean: 0.5, spelling: "corrected", seed: 3 } } });
  expect(c.id).toMatch(/^[0-9a-f-]{36}$/);
  expect((await s.sections.list("p1")).map((x) => x.id)).toEqual([c.id, "a", "b"]);
  const moved = await s.sections.set("p1", "a", { order: "z", show: { as: "hand", hand: { clean: 1, spelling: "as-written", seed: 9 } } });
  expect(moved).toMatchObject({ id: "a", order: "z", show: { as: "hand" } });
  expect(moved!.updated).toBeGreaterThan(moved!.created);
  await s.sections.set("p1", "a", text("second"));
  expect(await s.sections.remove("p1", "b")).toBe(true);
  const list = await s.sections.list("p1");
  expect(list.map((x) => [x.id, x.order])).toEqual([[c.id, "A"], ["a", "z"]]);
  expect(list[1]!.text).toEqual({ blocks: [{ kind: "text", text: "second" }] });
  expect((await s.log.all()).map((e) => e.entry.kind)).toEqual(["section.add", "section.add", "section.add", "section.set", "section.set", "section.remove"]);
  expect(await s.sections.list("p2")).toEqual([]);
});

test("refusals: a used id, a kind change, a bad payload, an unknown section", async () => {
  const s = await setup();
  await s.sections.add("p1", { id: "a", ...text("x") });
  await expect(s.sections.add("p1", { id: "a", ...text("y") })).rejects.toBeInstanceOf(SectionExistsError);
  await s.sections.remove("p1", "a");
  // A removed id stays used: the fold would ignore a second add of it.
  await expect(s.sections.add("p1", { id: "a", ...text("y") })).rejects.toBeInstanceOf(SectionExistsError);
  await s.sections.add("p1", { id: "b", ...text("x") });
  const bad: Array<() => Promise<unknown>> = [
    () => s.sections.add("P1", text("x")),
    () => s.sections.add("p1", "not an object"),
    () => s.sections.add("p1", { id: "a/b", ...text("x") }),
    () => s.sections.add("p1", { ...text("x"), page: "p2" }),
    () => s.sections.add("p1", { kind: "text", text: { blocks: [{ kind: "text" }] } }),
    () => s.sections.add("p1", { kind: "ink", ink: { strokeIds: [] }, order: "V0" }),
    () => s.sections.add("p1", { kind: "text", text: { blocks: [{ kind: "text", text: "x".repeat(20_000) }, ...Array.from({ length: 15 }, () => ({ kind: "text", text: "y".repeat(20_000) }))] } }),
    () => s.sections.set("p1", "b", { ink: { strokeIds: [] } }),
    () => s.sections.set("p1", "b", { kind: "ink", order: "W" }),
    () => s.sections.set("p1", "b", {}),
    () => s.sections.set("p1", "b", { show: { as: "loud" } }),
  ];
  for (const run of bad) await expect(run()).rejects.toBeInstanceOf(SectionInputError);
  expect(await s.sections.set("p1", "nope", { order: "W" })).toBeNull();
  expect(await s.sections.remove("p1", "nope")).toBe(false);
  expect(await s.sections.set("p1", "a", { order: "W" })).toBeNull();
});

test("a page with strokes and no sections is one implicit ink section of all its visible strokes", async () => {
  const s = await setup();
  await s.strokes.add("p1", stroke("s1"));
  await s.strokes.add("p1", stroke("s2"));
  await s.strokes.add("p1", stroke("s3"));
  await s.strokes.hide("p1", '{"ids":["s2"]}');
  const [only, ...rest] = await s.sections.list("p1");
  expect(rest).toEqual([]);
  expect(only).toMatchObject({ id: IMPLICIT_SECTION, kind: "ink", ink: { strokeIds: ["s1", "s3"] }, show: { as: "typed" }, implicit: true });
  // A page with no strokes has no implicit section.
  expect(await s.sections.list("p2")).toEqual([]);
});

test("changing or adding next to the implicit section writes it down first, so old pages keep their ink", async () => {
  const s = await setup();
  await s.strokes.add("p1", stroke("s1"));
  const shown = await s.sections.set("p1", IMPLICIT_SECTION, { show: { as: "hand", hand: { clean: 0.3, spelling: "as-written", seed: 1 } } });
  expect(shown).toMatchObject({ id: IMPLICIT_SECTION, ink: { strokeIds: ["s1"] }, show: { as: "hand" } });
  expect(shown!.implicit).toBeUndefined();
  expect((await s.log.all()).map((e) => e.entry.kind)).toEqual(["stroke.add", "section.add", "section.set"]);

  const t = await setup();
  await t.strokes.add("p1", stroke("s1"));
  await t.sections.add("p1", { id: "n", ...text("note") });
  expect((await t.sections.list("p1")).map((x) => [x.id, x.kind, x.implicit ?? false])).toEqual([[IMPLICIT_SECTION, "ink", false], ["n", "text", false]]);
  // A stroke drawn later is not in the written-down section; the page puts it in one.
  await t.strokes.add("p1", stroke("s2"));
  expect((await t.sections.list("p1"))[0]!.ink).toEqual({ strokeIds: ["s1"] });

  const u = await setup();
  await u.strokes.add("p1", stroke("s1"));
  expect(await u.sections.remove("p1", IMPLICIT_SECTION)).toBe(true);
  expect(await u.sections.list("p1")).toEqual([]);
});

test("the fold: two devices' entries in arrival order; a set of another kind, or after a remove, is ignored; a bad entry is skipped", () => {
  const e = (n: number, device: string, kind: string, payload: object) => ({
    at: n,
    entry: { id: "00000000-0000-4000-8000-00000000000" + n, device, seq: n, time: n * 10, kind, payload: { v: 1, page: "p1", ...payload } as never },
  });
  const folded = foldSections(
    [
      e(1, "ipad", "section.add", { section: "x", order: "V", ...text("a"), show: { as: "typed" } }),
      e(2, "mac-page", "section.add", { section: "y", order: "V", ...text("b"), show: { as: "typed" } }),
      e(3, "ipad", "section.set", { section: "x", ink: { strokeIds: [] } }),
      e(4, "ipad", "section.add", { section: "x", order: "A", ...text("again"), show: { as: "typed" } }),
      e(5, "mac-page", "section.remove", { section: "y" }),
      e(6, "ipad", "section.set", { section: "y", order: "B" }),
      e(7, "ipad", "section.add", { section: "z", order: "V0", ...text("bad"), show: { as: "typed" } }),
    ],
    "p1",
  );
  expect(folded.sections.map((s) => [s.id, s.order, s.kind, s.created, s.updated])).toEqual([["x", "V", "text", 10, 10]]);
  expect(folded.skipped).toBe(1);
  expect([...folded.used].sort()).toEqual(["x", "y"]);
});

test("two sections with one order key, from two devices, sort by id", async () => {
  const s = await setup();
  await s.sections.add("p1", { id: "b", order: "V", ...text("b") });
  await s.sections.add("p1", { id: "a", order: "V", ...text("a") });
  expect((await s.sections.list("p1")).map((x) => x.id)).toEqual(["a", "b"]);
});

const READING: Reading = { version: READING_VERSION, blocks: [{ kind: "text", text: "hello", doubt: 0, doubts: [] }], usage: { inputTokens: 1, outputTokens: 1 }, model: "m" };
test("an ink section may name its reading", async () => {
  const s = await setup();
  const r = await s.readings.add({ page: "p1", strokeIds: ["s1"], box: { x: 0, y: 0, w: 1, h: 1 }, reading: READING });
  const sec = await s.sections.add("p1", { kind: "ink", ink: { strokeIds: ["s1"], readingId: r.id } });
  expect(sec.ink).toEqual({ strokeIds: ["s1"], readingId: r.id });
});
