import { expect, test } from "bun:test";
import { encodeStroke, type Stroke } from "linje";
import { openChangeLog } from "./changelog.ts";
import { createStrokeStore, importLegacy, MAC_PAGE_DEVICE, StoreInputError } from "./store.ts";
import { counterIds, encode, memoryLogFiles } from "./test-fakes.ts";

function stroke(id: string): Stroke {
  return {
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" },
    samples: [
      { x: 1, y: 2, t: 0, pressure: 0.4 },
      { x: 3, y: 4, t: 8, pressure: 0.6 },
    ],
  };
}

// One id source for the whole file, so a second store over the same files never repeats an id.
const newId = counterIds();

async function setup(files = memoryLogFiles()) {
  const log = await openChangeLog({ dir: "/data", files });
  const store = createStrokeStore({ log, now: () => 1000, newId });
  return { files, log, store };
}

test("add, hide, show and list, with a repeated add stored once, all as change-log entries", async () => {
  const { files, log, store } = await setup();
  expect(await store.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: true, id: "a" });
  expect(await store.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: false, id: "a" });
  await store.add("p1", encodeStroke(stroke("b")));
  expect(await store.hide("p1", '{"ids":["a"]}')).toBe(1);
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["b"]);
  await store.show("p1", '{"ids":["a"]}');
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["a", "b"]);
  expect((await store.list("p2")).strokes).toEqual([]);
  expect([...files.data.keys()]).toEqual(["/data/log/changes.jsonl"]);
  const all = await log.all();
  expect(all.map((e) => [e.at, e.entry.device, e.entry.seq, e.entry.kind])).toEqual([
    [1, MAC_PAGE_DEVICE, 1, "stroke.add"],
    [2, MAC_PAGE_DEVICE, 2, "stroke.add"],
    [3, MAC_PAGE_DEVICE, 3, "stroke.hide"],
    [4, MAC_PAGE_DEVICE, 4, "stroke.show"],
  ]);
  expect(all[2]!.entry.payload).toEqual({ v: 1, page: "p1", ids: ["a"], meta: { seen: "1.2" } });
});

test("a stroke that arrived by sync and one from the page are one history", async () => {
  const { log, store } = await setup();
  const synced = JSON.parse(encodeStroke(stroke("s"))) as never;
  await log.append([{ id: "11111111-0000-4000-8000-000000000001", device: "ipad", seq: 1, time: 5, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: synced } }]);
  expect(await store.add("p1", encodeStroke(stroke("s")))).toEqual({ stored: false, id: "s" });
  await store.add("p1", encodeStroke(stroke("m")));
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["s", "m"]);
});

test("a fresh store finds ids already in the file", async () => {
  const { files, store } = await setup();
  await store.add("p1", encodeStroke(stroke("a")));
  const again = await setup(files);
  expect(await again.store.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: false, id: "a" });
  await again.store.add("p1", encodeStroke(stroke("b")));
  expect((await again.log.all()).map((e) => e.entry.seq)).toEqual([1, 2]);
});

test("writes to one page keep their order", async () => {
  const { store } = await setup();
  await Promise.all([store.add("p1", encodeStroke(stroke("a"))), store.hide("p1", '{"ids":["a"]}'), store.add("p1", encodeStroke(stroke("b")))]);
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["b"]);
});

test("bad input is refused before anything is written", async () => {
  const { files, store } = await setup();
  const cases: Array<[string, () => Promise<unknown>]> = [
    ["bad page", () => store.add("../x", encodeStroke(stroke("a")))],
    ["not json", () => store.add("p1", "{")],
    // linje reads stroke formats 1 and 2; 3 is a version neither has.
    ["unknown version", () => store.add("p1", JSON.stringify({ ...JSON.parse(encodeStroke(stroke("a"))), v: 3 }))],
    ["unknown key", () => store.add("p1", JSON.stringify({ ...JSON.parse(encodeStroke(stroke("a"))), extra: 1 }))],
    ["bad ids", () => store.hide("p1", '{"ids":[1]}')],
    ["bad page on list", () => store.list("P")],
  ];
  for (const [name, run] of cases) {
    let err: unknown = null;
    try {
      await run();
    } catch (e) {
      err = e;
    }
    expect({ name, refused: err instanceof StoreInputError }).toEqual({ name, refused: true });
  }
  expect(files.data.size).toBe(0);
});

test("stroke formats 1 and 2 are both stored and listed, from the page and by sync", async () => {
  const { log, store } = await setup();
  const twisted: Stroke = { ...stroke("t"), samples: stroke("t").samples.map((s) => ({ ...s, twist: 10 })) };
  const v2 = encodeStroke(twisted);
  expect(JSON.parse(v2).v).toBe(2);
  expect(JSON.parse(encodeStroke(stroke("a"))).v).toBe(1);
  expect(await store.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: true, id: "a" });
  expect(await store.add("p1", v2)).toEqual({ stored: true, id: "t" });
  const synced = JSON.parse(encodeStroke({ ...twisted, meta: { ...twisted.meta, id: "s" } })) as never;
  await log.append([{ id: "11111111-0000-4000-8000-000000000003", device: "ipad", seq: 1, time: 5, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: synced } }]);
  const got = await store.list("p1");
  expect({ ids: got.strokes.map((s) => s.id), versions: got.strokes.map((s) => s.v), skipped: got.skipped }).toEqual({ ids: ["a", "t", "s"], versions: [1, 2, 2], skipped: 0 });
});

test("an entry linje cannot read is skipped, not fatal", async () => {
  const { log, store } = await setup();
  await store.add("p1", encodeStroke(stroke("a")));
  await log.append([{ id: "11111111-0000-4000-8000-000000000002", device: "ipad", seq: 1, time: 5, kind: "stroke.add", payload: { v: 1, page: "p1", stroke: { v: 1, id: "bad" } } }]);
  const got = await store.list("p1");
  expect(got.strokes.map((s) => s.id)).toEqual(["a"]);
  expect(got.skipped).toBe(1);
});

test("the earlier per-page files are read in once, cut and unknown lines skipped", async () => {
  const files = memoryLogFiles();
  const add = (id: string): string => JSON.stringify({ op: "add", stroke: JSON.parse(encodeStroke(stroke(id))) });
  const legacy = [add("a"), add("b"), JSON.stringify({ op: "hide", ids: ["a"] }), '{"op":"add","stroke":{"v":1', '{"op":"paint"}'].join("\n") + "\n";
  await files.append("/data/p1.jsonl", encode(legacy));
  await files.append("/data/Not-A-Page.jsonl", encode(add("z") + "\n"));
  const { log, store } = await setup(files);
  expect(await importLegacy({ dir: "/data", files, log, now: () => 1 })).toEqual({ added: 3, skipped: 2 });
  expect(await importLegacy({ dir: "/data", files, log, now: () => 1 })).toEqual({ added: 0, skipped: 2 });
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["b"]);
  expect((await log.all()).map((e) => e.entry.seq)).toEqual([1, 2, 3]);
});
