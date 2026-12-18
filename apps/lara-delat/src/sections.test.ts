import { expect, test } from "bun:test";
import { ContractError, type Json } from "./entry.ts";
import { changeOf, readChange, targetsOf } from "./kinds.ts";
import { compareSections, isOrderKey, orderBetween, readSectionBlock, readShow } from "./sections.ts";

const ink = { strokeIds: ["s1", "s2"], readingId: "r1" };
const typed = { as: "typed" } as const;
const hand = { as: "hand", hand: { clean: 0.6, spelling: "corrected", seed: 7 } } as const;
const blocks = [
  { kind: "text", text: "Force is mass times acceleration.", highlights: [{ from: 0, to: 5, mark: "key" }] },
  { kind: "math", latex: "F = ma", text: "F equals m a" },
];

test("each section kind reads, with its target", () => {
  const cases: Array<[Json, unknown]> = [
    [{ v: 1, page: "p1", section: "a", order: "V", kind: "ink", ink, show: typed }, { content: { kind: "ink", ink } }],
    [{ v: 1, page: "p1", section: "a", order: "V", kind: "ink", ink: { strokeIds: [] }, show: hand }, { content: { kind: "ink", ink: { strokeIds: [] } }, show: hand }],
    [{ v: 1, page: "p1", section: "a", order: "V", kind: "text", text: { blocks }, show: typed }, { content: { kind: "text", text: { blocks } } }],
    [{ v: 1, page: "p1", section: "a", order: "V", kind: "explainer", explainer: { style: "atlas", blocks }, show: hand, meta: { seen: "0.3" } }, { content: { kind: "explainer", explainer: { style: "atlas", blocks } }, meta: { seen: "0.3" } }],
  ];
  for (const [payload, want] of cases) {
    const change = readChange("section.add", payload);
    expect(change).toMatchObject({ kind: "section.add", v: 1, page: "p1", section: "a", order: "V", ...(want as object) });
    expect(targetsOf(change)).toEqual(["section:p1/a"]);
  }
  expect(readChange("section.set", { v: 1, page: "p1", section: "a", order: "W" })).toEqual({ kind: "section.set", v: 1, page: "p1", section: "a", order: "W" });
  expect(readChange("section.set", { v: 1, page: "p1", section: "a", text: { blocks: [] }, show: hand })).toEqual({
    kind: "section.set",
    v: 1,
    page: "p1",
    section: "a",
    content: { kind: "text", text: { blocks: [] } },
    show: hand,
  });
  const removed = readChange("section.remove", { v: 1, page: "p1", section: "a" });
  expect(targetsOf(removed)).toEqual(["section:p1/a"]);
  expect(changeOf({ id: "00000000-0000-4000-8000-000000000001", device: "d", seq: 1, time: 0, kind: "section.remove", payload: { v: 1, page: "p1", section: "a" } })?.kind).toBe("section.remove");
});

test("bad section payloads are refused, case by case", () => {
  const add = { v: 1, page: "p1", section: "a", order: "V", kind: "text", text: { blocks }, show: typed };
  const cases: Array<["section.add" | "section.set" | "section.remove", Json]> = [
    ["section.add", { ...add, v: 2 }],
    ["section.add", { ...add, page: "P" }],
    ["section.add", { ...add, section: "a/b" }],
    ["section.add", { ...add, section: "" }],
    ["section.add", { ...add, order: "V0" }],
    ["section.add", { ...add, order: "" }],
    ["section.add", { ...add, order: "a b" }],
    ["section.add", { ...add, order: "x".repeat(129) }],
    ["section.add", { ...add, kind: "picture" }],
    ["section.add", { ...add, kind: "ink" }],
    ["section.add", { ...add, ink }],
    ["section.add", { v: 1, page: "p1", section: "a", order: "V", kind: "text", show: typed }],
    ["section.add", { ...add, show: undefined as unknown as Json }],
    ["section.add", { ...add, show: { as: "shout" } }],
    ["section.add", { ...add, show: { as: "hand", hand: { clean: 1.5, spelling: "corrected", seed: 1 } } }],
    ["section.add", { ...add, show: { as: "hand", hand: { clean: 0.5, spelling: "fixed", seed: 1 } } }],
    ["section.add", { ...add, show: { as: "hand", hand: { clean: 0.5, spelling: "corrected", seed: -1 } } }],
    ["section.add", { ...add, show: { as: "hand", hand: { clean: 0.5, spelling: "corrected", seed: 1.5 } } }],
    ["section.add", { ...add, extra: 1 }],
    ["section.add", { ...add, text: { blocks: [{ kind: "picture" }] } }],
    ["section.add", { ...add, text: { blocks: [{ kind: "text" }] } }],
    ["section.add", { ...add, text: { blocks: [{ kind: "text", text: "x", latex: "x" }] } }],
    ["section.add", { ...add, text: { blocks: [{ kind: "math", text: "x" }] } }],
    ["section.add", { ...add, text: { blocks: [{ kind: "text", text: "abc", highlights: [{ from: 1, to: 4, mark: "key" }] }] } }],
    ["section.add", { ...add, text: { blocks: [{ kind: "text", text: "abc", highlights: [{ from: 2, to: 2, mark: "key" }] }] } }],
    ["section.add", { ...add, text: { blocks: [{ kind: "text", text: "abc", highlights: [{ from: 0, to: 1, mark: "Key!" }] }] } }],
    ["section.add", { ...add, text: { blocks: Array.from({ length: 201 }, () => blocks[0]!) } }],
    ["section.add", { ...add, kind: "explainer", text: undefined as unknown as Json, explainer: { style: "lecture", blocks } }],
    ["section.add", { ...add, kind: "ink", text: undefined as unknown as Json, ink: { strokeIds: [7] } }],
    ["section.set", { v: 1, page: "p1", section: "a" }],
    ["section.set", { v: 1, page: "p1", section: "a", kind: "text" }],
    ["section.set", { v: 1, page: "p1", section: "a", ink, text: { blocks } }],
    ["section.remove", { v: 1, page: "p1" }],
    ["section.remove", { v: 1, page: "p1", section: "a", order: "V" }],
  ];
  for (const [kind, payload] of cases) {
    const clean = JSON.parse(JSON.stringify(payload)) as Json;
    expect({ payload: clean, refused: (() => { try { readChange(kind, clean); return false; } catch (e) { return e instanceof ContractError; } })() }).toEqual({ payload: clean, refused: true });
  }
});

test("blocks and show read on their own", () => {
  expect(readSectionBlock({ kind: "math", latex: "\\frac{a}{b}", highlights: [{ from: 1, to: 5, mark: "q" }] })).toEqual({ kind: "math", latex: "\\frac{a}{b}", highlights: [{ from: 1, to: 5, mark: "q" }] });
  expect(readShow({ as: "typed", hand: { clean: 0, spelling: "as-written", seed: 4294967295 } })).toEqual({ as: "typed", hand: { clean: 0, spelling: "as-written", seed: 4294967295 } });
});

test("order keys: a key between any two, so a section goes in place with no renumbering", () => {
  expect(orderBetween(null, null)).toBe("V");
  const keys = ["V"];
  // Insert at the start, at the end and in the middle many times; the list stays sorted and unique.
  for (let i = 0; i < 300; i++) {
    const at = i % 3 === 0 ? 0 : i % 3 === 1 ? keys.length : Math.floor(keys.length / 2);
    const k = orderBetween(keys[at - 1] ?? null, keys[at] ?? null);
    expect(isOrderKey(k)).toBe(true);
    if (at > 0) expect(keys[at - 1]! < k).toBe(true);
    if (at < keys.length) expect(k < keys[at]!).toBe(true);
    keys.splice(at, 0, k);
  }
  expect(new Set(keys).size).toBe(keys.length);
  expect([...keys].sort()).toEqual(keys);
  // Two neighbours that differ by one digit still have room between them.
  const between = orderBetween("V", "W");
  expect("V" < between && between < "W").toBe(true);
  expect(() => orderBetween("W", "V")).toThrow(ContractError);
  expect(() => orderBetween("V", "V")).toThrow(ContractError);
  expect(() => orderBetween("V0", null)).toThrow(ContractError);
});

test("two sections with one key sort by id", () => {
  const list = [{ order: "V", id: "b" }, { order: "V", id: "a" }, { order: "U", id: "z" }];
  expect([...list].sort(compareSections).map((s) => s.id)).toEqual(["z", "a", "b"]);
});
