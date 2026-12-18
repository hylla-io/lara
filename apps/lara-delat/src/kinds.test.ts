import { expect, test } from "bun:test";
import { conflicts } from "./conflicts.ts";
import { ContractError, type Entry, type Json } from "./entry.ts";
import { type ChangeKind, changeOf, HAND_TARGET, isChangeKind, KIND_HAND_SAVE, readChange, targetsOf } from "./kinds.ts";

const stroke = { v: 1, id: "s1", tool: "pen", xy: [1, 2], t: [0], p: [0.5] };
const box = { x: 1, y: 2, w: 3, h: 4 };
const block = { kind: "math", latex: "x=1", doubt: 0, doubts: [] };
const result = { version: 1, blocks: [block], model: "m" };

test("each kind reads, with its targets", () => {
  const cases: Array<[ChangeKind, Json, string[]]> = [
    ["stroke.add", { v: 1, page: "p1", stroke }, ["stroke:p1/s1"]],
    ["stroke.add", { v: 1, page: "p1", stroke: { ...stroke, v: 2, twist: [0] } }, ["stroke:p1/s1"]],
    ["stroke.hide", { v: 1, page: "p1", ids: ["a", "b"], meta: { seen: "1.3" } }, ["stroke:p1/a", "stroke:p1/b"]],
    ["stroke.show", { v: 1, page: "p1", ids: [] }, []],
    ["page.create", { v: 1, page: "p1", title: "Physics" }, ["page:p1"]],
    ["page.rename", { v: 1, page: "p1", title: "" }, ["page:p1"]],
    ["note.text", { v: 1, page: "p1", region: { id: "r1", x: 0, y: 0, w: 10, h: 5 }, text: "F = ma", source: "converted" }, ["note:p1/r1"]],
    ["reading.add", { v: 1, page: "p1", reading: "r1", box, strokeIds: ["s1"], result, meta: { seen: "0.2" } }, ["reading:p1/r1"]],
    ["reading.correct", { v: 1, page: "p1", reading: "r1", blocks: [block], reason: "misread" }, ["reading:p1/r1"]],
  ];
  for (const [kind, payload, targets] of cases) {
    const change = readChange(kind, payload);
    expect({ kind, page: "page" in change ? change.page : null, targets: targetsOf(change) }).toEqual({ kind, page: "p1", targets });
  }
  expect(readChange("stroke.hide", { v: 1, page: "p1", ids: ["a"], meta: { seen: "1.3" } }).meta).toEqual({ seen: "1.3" });
});

test("bad payloads are refused, case by case", () => {
  const cases: Array<[ChangeKind, Json]> = [
    ["stroke.add", { v: 2, page: "p1", stroke }],
    ["stroke.add", { v: 1, page: "P1", stroke }],
    ["stroke.add", { v: 1, page: "p1", stroke: { v: 3, id: "s" } }],
    ["stroke.add", { v: 1, page: "p1", stroke: { v: "2", id: "s" } }],
    ["stroke.add", { v: 1, page: "p1", stroke, extra: 1 }],
    ["stroke.hide", { v: 1, page: "p1", ids: [1] }],
    ["page.create", { v: 1, page: "p1", title: "x".repeat(201) }],
    ["note.text", { v: 1, page: "p1", region: { id: "r", x: 0, y: 0, w: -1, h: 0 }, text: "", source: "typed" }],
    ["note.text", { v: 1, page: "p1", region: { id: "r", x: 0, y: 0, w: 1, h: 1 }, text: "", source: "guessed" }],
    ["page.rename", { v: 1, page: "p1", title: "t", meta: { seen: 3 } }],
    ["page.rename", { v: 1, page: "p1", title: "t", meta: { other: 1 } }],
    ["reading.add", { v: 1, page: "p1", reading: "", box, strokeIds: [], result }],
    ["reading.add", { v: 1, page: "p1", reading: "r1", box: { ...box, w: -1 }, strokeIds: [], result }],
    ["reading.add", { v: 1, page: "p1", reading: "r1", box: { ...box, id: "r1" }, strokeIds: [], result }],
    ["reading.add", { v: 1, page: "p1", reading: "r1", box, strokeIds: [7], result }],
    ["reading.add", { v: 1, page: "p1", reading: "r1", box, strokeIds: [], result: [block] }],
    ["reading.add", { v: 1, page: "p1", reading: "r1", box, strokeIds: [] }],
    ["reading.add", { v: 2, page: "p1", reading: "r1", box, strokeIds: [], result }],
    ["reading.correct", { v: 1, page: "p1", reading: "r1", blocks: [block], reason: "guess" }],
    ["reading.correct", { v: 1, page: "p1", reading: "r1", blocks: ["x=1"], reason: "misread" }],
    ["reading.correct", { v: 1, page: "p1", reading: "r1", blocks: Array.from({ length: 201 }, () => block), reason: "misread" }],
    ["reading.correct", { v: 1, page: "p1", reading: "r1", blocks: [], reason: "misread", box }],
  ];
  for (const [kind, payload] of cases) expect(() => readChange(kind, payload)).toThrow(ContractError);
});

const H1 = "a".repeat(64);
const H2 = "b".repeat(64);

test("hand.save reads, with or without progress, and aims at the one hand", () => {
  expect(isChangeKind(KIND_HAND_SAVE)).toBe(true);
  const plain = readChange("hand.save", { v: 1, hand: H1, handBytes: 120 });
  expect(plain).toEqual({ kind: "hand.save", v: 1, hand: H1, handBytes: 120 });
  expect(targetsOf(plain)).toEqual([HAND_TARGET]);
  const full = readChange("hand.save", { v: 1, hand: H1, handBytes: 120, progress: H2, progressBytes: 900, meta: { seen: "0.4" } });
  expect(full).toEqual({ kind: "hand.save", v: 1, hand: H1, handBytes: 120, progress: H2, progressBytes: 900, meta: { seen: "0.4" } });
});

test("bad hand.save payloads are refused, case by case", () => {
  const cases: Json[] = [
    { v: 2, hand: H1, handBytes: 1 },
    { v: 1, hand: "A".repeat(64), handBytes: 1 },
    { v: 1, hand: H1 },
    { v: 1, hand: H1, handBytes: -1 },
    { v: 1, hand: H1, handBytes: 1.5 },
    { v: 1, hand: H1, handBytes: 33 * 1024 * 1024 },
    { v: 1, hand: H1, handBytes: 1, progress: H2 },
    { v: 1, hand: H1, handBytes: 1, progressBytes: 3 },
    { v: 1, hand: H1, handBytes: 1, progress: "x", progressBytes: 3 },
    { v: 1, hand: H1, handBytes: 1, progress: H2, progressBytes: "3" },
    { v: 1, hand: H1, handBytes: 1, page: "p1" },
    { v: 1, hand: H1, handBytes: 1, meta: { seen: 3 } },
  ];
  for (const payload of cases) expect(() => readChange("hand.save", payload)).toThrow(ContractError);
});

test("two hand saves from two devices that have not seen each other are a conflict on the hand", () => {
  const save = (id: string, device: string): Entry => ({ id, device, seq: 1, time: 0, kind: KIND_HAND_SAVE, payload: { v: 1, hand: H1, handBytes: 1 } });
  const a = save("00000000-0000-4000-8000-000000000001", "d1");
  const b = save("00000000-0000-4000-8000-000000000002", "d2");
  expect(changeOf(a)?.kind).toBe("hand.save");
  expect(conflicts([{ entry: a, at: 1 }, { entry: b, at: 2 }])).toEqual([{ target: HAND_TARGET, a: a.id, b: b.id }]);
});
