import { expect, test } from "bun:test";
import { encodeStroke, type Stroke } from "linje";
import { createStrokeStore, foldRecords, StoreInputError, type StoreFiles } from "./store.ts";

function memoryFiles(): StoreFiles & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async append(path, text) {
      data.set(path, (data.get(path) ?? "") + text);
    },
    async read(path) {
      return data.get(path) ?? null;
    },
  };
}

function stroke(id: string): Stroke {
  return {
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" },
    samples: [
      { x: 1, y: 2, t: 0, pressure: 0.4 },
      { x: 3, y: 4, t: 8, pressure: 0.6 },
    ],
  };
}

test("add, hide, show and list, with a repeated add stored once", async () => {
  const files = memoryFiles();
  const store = createStrokeStore({ dir: "/data", files });
  expect(await store.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: true, id: "a" });
  expect(await store.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: false, id: "a" });
  await store.add("p1", encodeStroke(stroke("b")));
  expect(await store.hide("p1", '{"ids":["a"]}')).toBe(1);
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["b"]);
  await store.show("p1", '{"ids":["a"]}');
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["a", "b"]);
  expect((await store.list("p2")).strokes).toEqual([]);
  expect([...files.data.keys()]).toEqual(["/data/p1.jsonl"]);
  expect(files.data.get("/data/p1.jsonl")!.trim().split("\n").length).toBe(4);
});

test("a fresh store finds ids already in the file", async () => {
  const files = memoryFiles();
  await createStrokeStore({ dir: "/d", files }).add("p1", encodeStroke(stroke("a")));
  const again = createStrokeStore({ dir: "/d", files });
  expect(await again.add("p1", encodeStroke(stroke("a")))).toEqual({ stored: false, id: "a" });
});

test("writes to one page keep their order", async () => {
  const files = memoryFiles();
  const store = createStrokeStore({ dir: "/d", files });
  await Promise.all([store.add("p1", encodeStroke(stroke("a"))), store.hide("p1", '{"ids":["a"]}'), store.add("p1", encodeStroke(stroke("b")))]);
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["b"]);
});

test("bad input is refused before anything is written", async () => {
  const files = memoryFiles();
  const store = createStrokeStore({ dir: "/d", files });
  const cases: Array<[string, () => Promise<unknown>]> = [
    ["bad page", () => store.add("../x", encodeStroke(stroke("a")))],
    ["not json", () => store.add("p1", "{")],
    ["wrong version", () => store.add("p1", JSON.stringify({ ...JSON.parse(encodeStroke(stroke("a"))), v: 2 }))],
    ["unknown key", () => store.add("p1", JSON.stringify({ ...JSON.parse(encodeStroke(stroke("a"))), extra: 1 }))],
    ["bad ids", () => store.hide("p1", '{"ids":[1]}')],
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

test("a cut or unknown line is skipped, not fatal", () => {
  const good = JSON.stringify({ op: "add", stroke: JSON.parse(encodeStroke(stroke("a"))) });
  const got = foldRecords(good + "\n" + '{"op":"add","stroke":{"v":1' + "\n" + '{"op":"paint"}' + "\n");
  expect(got.strokes.map((s) => s.id)).toEqual(["a"]);
  expect(got.skipped).toBe(2);
});
