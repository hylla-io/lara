import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { line } from "./test-strokes.ts";
import { fromWire, isPageId, parseIds, parseSavedOutbox, parseStrokeList, requestFor, saveOutboxText, toWire } from "./wire.ts";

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

test("the saved outbox keeps what it cannot read as refused, with the reason", () => {
  const good = toWire({ kind: "add", stroke: a });
  const text = JSON.stringify([good, { kind: "hide", ids: ["a"] }, { kind: "add", stroke: { v: 9 } }, { kind: "boom" }, 7]);
  const saved = parseSavedOutbox(text);
  expect(saved.pending).toEqual([good, { kind: "hide", ids: ["a"] }]);
  expect(saved.refused.map((r) => r.data)).toEqual(['{"kind":"add","stroke":{"v":9}}', '{"kind":"boom"}', "7"]);
  expect(saved.refused[0]?.reason).toStartWith("could not be read back: linje stroke:");
  expect(saved.refused[1]?.reason).toBe("could not be read back: not a known kind of change");
  expect(parseSavedOutbox(null)).toEqual({ pending: [], refused: [] });
  expect(parseSavedOutbox("{")).toEqual({ pending: [], refused: [{ data: "{", reason: "the saved changes are not readable JSON" }] });
});

test("a stroke saved with an out-of-range angle by an older page is kept, not dropped", () => {
  // Written by the encoder before it kept rounded angles in range: altitude 1.5708 > pi/2.
  const old = { ...(toWire({ kind: "add", stroke: a }) as { stroke: object }).stroke, angle: [1.5708, 0, 1.5708, 0, 1.5708, 0] };
  const text = JSON.stringify([{ kind: "add", stroke: old }]);
  const saved = parseSavedOutbox(text);
  expect(saved.pending).toEqual([]);
  expect(saved.refused.length).toBe(1);
  expect(JSON.parse(saved.refused[0]!.data)).toEqual({ kind: "add", stroke: old });
  expect(saved.refused[0]!.reason).toContain("altitude");
});

test("pending and refused changes survive a save and a reload", () => {
  const good = toWire({ kind: "add", stroke: a });
  const refused = [{ data: '{"kind":"add"}', reason: "refused: samples[0].altitude: must be between 0 and 1.57" }];
  const back = parseSavedOutbox(saveOutboxText({ pending: [good], refused }));
  expect(back).toEqual({ pending: [good], refused });
});
