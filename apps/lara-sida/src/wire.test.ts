import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { line } from "./test-strokes.ts";
import { fromWire, isPageId, parseIds, parseQueue, parseStrokeList, requestFor, toWire } from "./wire.ts";

const a = line({ id: "a", from: [0, 0], to: [10, 0] });

test("page ids", () => {
  const cases: Array<[string, boolean]> = [["p1", true], ["math-2026", true], ["", false], ["-x", false], ["P1", false], ["../x", false], ["a".repeat(65), false]];
  for (const [id, ok] of cases) expect({ id, ok: isPageId(id) }).toEqual({ id, ok });
});

test("each operation has its request", () => {
  expect(requestFor(toWire({ kind: "add", stroke: a }), "p1")).toEqual({ path: "/api/strokes?page=p1", body: encodeStroke(a) });
  expect(requestFor({ kind: "hide", ids: ["a"] }, "p1")).toEqual({ path: "/api/strokes/hide?page=p1", body: '{"ids":["a"]}' });
  expect(requestFor({ kind: "show", ids: ["a"] }, "p1")).toEqual({ path: "/api/strokes/show?page=p1", body: '{"ids":["a"]}' });
});

test("an add survives the wire", () => {
  const back = fromWire(toWire({ kind: "add", stroke: a }));
  expect(back.kind === "add" && back.stroke.meta).toEqual(a.meta);
});

test("id lists, case by case", () => {
  const cases: Array<[string, string, string[] | "error"]> = [
    ["fine", '{"ids":["a","b"]}', ["a", "b"]],
    ["empty", '{"ids":[]}', []],
    ["not json", "ids", "error"],
    ["array body", '["a"]', "error"],
    ["number id", '{"ids":[1]}', "error"],
    ["empty id", '{"ids":[""]}', "error"],
  ];
  for (const [name, body, want] of cases) {
    let got: string[] | "error";
    try {
      got = parseIds(body);
    } catch {
      got = "error";
    }
    expect({ name, got }).toEqual({ name, got: want });
  }
});

test("stroke lists keep good strokes and count bad ones", () => {
  const good = toWire({ kind: "add", stroke: a });
  const got = parseStrokeList({ strokes: [good.kind === "add" ? good.stroke : null, { v: 2 }] });
  expect(got.strokes.map((s) => s.meta.id)).toEqual(["a"]);
  expect(got.bad).toBe(1);
  expect(parseStrokeList("nope")).toEqual({ strokes: [], bad: 0 });
});

test("the stored queue drops what it cannot read", () => {
  const good = toWire({ kind: "add", stroke: a });
  const text = JSON.stringify([good, { kind: "hide", ids: ["a"] }, { kind: "add", stroke: { v: 9 } }, { kind: "boom" }, 7]);
  expect(parseQueue(text)).toEqual([good, { kind: "hide", ids: ["a"] }]);
  expect(parseQueue(null)).toEqual([]);
  expect(parseQueue("{")).toEqual([]);
});
