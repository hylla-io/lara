import { expect, test } from "bun:test";
import { applySettingsPatch, capBytes, DEFAULT_SETTINGS, INK_KEEP, inkCapOf, inkKeepRead, inkKept, inkOriginalOf, inkPurgeDue, originalDays, readRegionResult, readRegionShape, readSettingsPatch } from "./canvas.ts";
import { conflicts } from "./conflicts.ts";
import { ContractError, type Entry, type Json, validateEntry } from "./entry.ts";
import { type ChangeKind, changeOf, isChangeKind, readChange, targetsOf } from "./kinds.ts";

const H = "a".repeat(64);
const shape = { id: "r1", rect: { x: 0, y: -5, w: 100, h: 40 }, lasso: [[0, 0], [10, 0], [5, 8]], title: "Newton", strokeIds: ["s1", "s2"] };
const portal = { id: "q1", from: { x: 1, y: 2, region: "r1" }, to: { page: "p2", x: 30, y: 40 }, label: "proof", by: "agent" };
const lean = { statement: "theorem t : 1 + 1 = 2", checked: "not-run" };

test("each canvas kind reads, with its targets", () => {
  const cases: Array<[ChangeKind, Json, string[]]> = [
    ["canvas.region.set", { v: 1, page: "p1", region: shape }, ["region:p1/r1"]],
    ["canvas.region.set", { v: 1, page: "p1", region: { id: "r2", rect: { x: 0, y: 0, w: 0, h: 0 }, strokeIds: [] } }, ["region:p1/r2"]],
    ["canvas.region.remove", { v: 1, page: "p1", region: "r1" }, ["region:p1/r1"]],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting", want: "auto", image: { blob: H, width: 10, height: 20 } }, ["region:p1/r1"]],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "lean", latex: "1+1=2", lean }, by: "reader" }, ["region:p1/r1"]],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "image" }, image: { blob: H, width: 1, height: 1 } }, ["region:p1/r1"]],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed", error: "the reader could not read this" }, ["region:p1/r1"]],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "ink" }, ["region:p1/r1"]],
    ["canvas.portal.set", { v: 1, page: "p1", portal }, ["portal:p1/q1"]],
    ["canvas.portal.remove", { v: 1, page: "p1", portal: "q1", meta: { seen: "0.3" } }, ["portal:p1/q1"]],
    ["canvas.view.set", { v: 1, page: "p1", view: { x: -3, y: 4.5, zoom: 2 } }, ["view:p1"]],
    ["settings.set", { v: 1, patch: { ink: { keep: "never-store" } } }, ["settings"]],
  ];
  for (const [kind, payload, targets] of cases) {
    expect(isChangeKind(kind)).toBe(true);
    const change = readChange(kind, payload);
    expect({ kind: change.kind, targets: targetsOf(change) }).toEqual({ kind, targets });
  }
  expect(readChange("canvas.region.set", { v: 1, page: "p1", region: shape })).toEqual({ kind: "canvas.region.set", v: 1, page: "p1", region: shape } as never);
});

test("bad canvas payloads are refused, case by case", () => {
  const cases: Array<[ChangeKind, Json]> = [
    ["canvas.region.set", { v: 2, page: "p1", region: shape }],
    ["canvas.region.set", { v: 1, page: "P1", region: shape }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, id: "a/b" } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, rect: { x: 0, y: 0, w: -1, h: 1 } } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, rect: { x: 2e9, y: 0, w: 1, h: 1 } } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, lasso: [[0, 0], [1, 1]] } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, lasso: [[0, 0], [1, 1], [1, "x"]] } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, title: "x".repeat(201) } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, state: "ink" } }],
    ["canvas.region.set", { v: 1, page: "p1", region: { ...shape, strokeIds: [""] } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "done" }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting" }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted" }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed" }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "ink", error: "x" }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed", error: "x", result: { kind: "text", text: "a" } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting", image: { blob: "abc", width: 1, height: 1 } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting", image: { blob: H, width: 0, height: 1 } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting", want: "poem", image: { blob: H, width: 1, height: 1 } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text" } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "lean", lean: { statement: "x", checked: "maybe" } } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "graph", graph: { nodes: [{ id: "a", label: "A" }], edges: [{ from: "a", to: "b" }] } } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "graph", graph: { nodes: [{ id: "a", label: "A" }, { id: "a", label: "B" }], edges: [] } } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "a", html: "<b>" } }],
    ["canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed", error: "x".repeat(501) }],
    ["canvas.portal.set", { v: 1, page: "p1", portal: { ...portal, by: "robot" } }],
    ["canvas.portal.set", { v: 1, page: "p1", portal: { ...portal, to: { x: 1, y: 2 } } }],
    ["canvas.portal.set", { v: 1, page: "p1", portal: { ...portal, from: { x: 1, y: 2, page: "p1" } } }],
    ["canvas.view.set", { v: 1, page: "p1", view: { x: 0, y: 0, zoom: 0 } }],
    ["canvas.view.set", { v: 1, page: "p1", view: { x: 0, y: 0 } }],
    ["settings.set", { v: 1, patch: {} }],
    ["settings.set", { v: 1, patch: { ink: { keep: "forever" } } }],
    ["settings.set", { v: 1, patch: { chrome: { corner: "middle" } } }],
    ["settings.set", { v: 1, page: "p1", patch: { chrome: { mode: "zen" } } }],
  ];
  for (const [kind, payload] of cases) {
    let refused = false;
    try {
      readChange(kind, payload);
    } catch (e) {
      refused = e instanceof ContractError;
    }
    expect({ kind, payload, refused }).toEqual({ kind, payload, refused: true });
  }
});

test("a settings patch changes only what it names; the defaults keep less ink and a quiet screen", () => {
  expect(DEFAULT_SETTINGS).toEqual({ ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } });
  const next = applySettingsPatch(DEFAULT_SETTINGS, readSettingsPatch({ ink: { level: "least" }, chrome: { corner: "bl" } }, "patch"));
  expect(next).toEqual({ ink: { keep: "keep", level: "least" }, chrome: { mode: "zen", corner: "bl" } });
  expect(DEFAULT_SETTINGS.ink.level).toBe("default");
});

test("a result keeps only known fields, and its kind's field must be there", () => {
  expect(readRegionResult({ kind: "graph", graph: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b", label: "implies" }] }, doubts: [{ text: "b or 6?", alternatives: ["6"] }] }, "r")).toEqual({
    kind: "graph",
    graph: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b", label: "implies" }] },
    doubts: [{ text: "b or 6?", alternatives: ["6"] }],
  });
  expect(() => readRegionResult({ kind: "latex", text: "x" }, "r")).toThrow(ContractError);
});

test("two devices changing one region at once are a conflict; an entry of these kinds passes the entry check", () => {
  const entry = (id: string, device: string, payload: Json): Entry => validateEntry({ id, device, seq: 1, time: 0, kind: "canvas.region.set", payload });
  const a = entry("00000000-0000-4000-8000-000000000001", "d1", { v: 1, page: "p1", region: shape, meta: { seen: "0.0" } });
  const b = entry("00000000-0000-4000-8000-000000000002", "d2", { v: 1, page: "p1", region: { ...shape, title: "other" }, meta: { seen: "0.0" } });
  expect(changeOf(a)?.kind).toBe("canvas.region.set");
  expect(conflicts([{ at: 1, entry: a }, { at: 2, entry: b }]).map((c) => c.target)).toEqual(["region:p1/r1"]);
});

test("the writing part: a small object for every device, replaced whole, forgotten by null", () => {
  const p = readSettingsPatch({ writing: { pen: { tip: "fineliner", width: 3 }, allCaps: true } }, "patch");
  const s = applySettingsPatch(DEFAULT_SETTINGS, p);
  expect(s.writing).toEqual({ pen: { tip: "fineliner", width: 3 }, allCaps: true });
  expect(applySettingsPatch(s, readSettingsPatch({ ink: { level: "full" } }, "patch")).writing).toEqual(s.writing);
  expect(applySettingsPatch(s, readSettingsPatch({ writing: null }, "patch")).writing).toBeUndefined();
  expect(() => readSettingsPatch({ writing: "caps" }, "patch")).toThrow(ContractError);
  expect(() => readSettingsPatch({ writing: { x: "y".repeat(2000) } }, "patch")).toThrow(ContractError);
});

// ---- how long the original ink is kept ---------------------------------------------------------------------

const DAY = 86_400_000;
const converted = { state: "converted" as const, strokeIds: ["a"], converted: 1_000 };

test("the original ink is kept 30 days unless chosen; 7 days, 1 day or forever can be chosen for every device", () => {
  expect(inkOriginalOf(DEFAULT_SETTINGS)).toBe("30d");
  const s = applySettingsPatch(DEFAULT_SETTINGS, readSettingsPatch({ ink: { original: "7d" } }, "patch"));
  expect(inkOriginalOf(s)).toBe("7d");
  expect(s.ink.keep).toBe("keep");
  expect([originalDays("30d"), originalDays("7d"), originalDays("1d"), originalDays("forever")]).toEqual([30, 7, 1, null]);
  expect(() => readSettingsPatch({ ink: { original: "2d" } }, "patch")).toThrow(ContractError);
});

test("a section's ink is due for removal at exactly the kept time after its first result, and not before", () => {
  expect(inkPurgeDue(converted, "30d", 1_000 + 30 * DAY - 1)).toBe(false);
  expect(inkPurgeDue(converted, "30d", 1_000 + 30 * DAY)).toBe(true);
  expect(inkPurgeDue(converted, "1d", 1_000 + DAY)).toBe(true);
  expect(inkPurgeDue(converted, "forever", 1_000 + 3_650 * DAY)).toBe(false);
});

test("never due: kept by the person, shown as ink or side by side, already removed, not converted, or no ink", () => {
  const late = 1_000 + 100 * DAY;
  expect(inkPurgeDue({ ...converted, keepInk: true }, "1d", late)).toBe(false);
  expect(inkPurgeDue({ ...converted, show: "ink" }, "1d", late)).toBe(false);
  expect(inkPurgeDue({ ...converted, show: "both" }, "1d", late)).toBe(false);
  expect(inkPurgeDue({ ...converted, show: "hand" }, "1d", late)).toBe(true);
  expect(inkPurgeDue({ ...converted, inkRemoved: { days: 1 } }, "1d", late)).toBe(false);
  expect(inkPurgeDue({ ...converted, state: "failed" }, "1d", late)).toBe(false);
  expect(inkPurgeDue({ ...converted, strokeIds: [] }, "1d", late)).toBe(false);
  const { converted: _c, ...never } = converted;
  expect(inkPurgeDue(never, "1d", late)).toBe(false);
});

test("a region shape may say keepInk, true or false, and nothing else", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] };
  expect(readRegionShape({ ...shape, keepInk: true }, "region").keepInk).toBe(true);
  expect(() => readRegionShape({ ...shape, keepInk: "yes" }, "region")).toThrow(ContractError);
});

test("a purge entry reads: ids, the region and the days it was kept; its targets are its strokes", () => {
  const c = readChange("stroke.purge", { v: 1, page: "p1", ids: ["a", "b"], region: "r1", days: 30 });
  expect(c).toEqual({ kind: "stroke.purge", v: 1, page: "p1", ids: ["a", "b"], region: "r1", days: 30 });
  expect(targetsOf(c)).toEqual(["stroke:p1/a", "stroke:p1/b"]);
  expect(() => readChange("stroke.purge", { v: 1, page: "p1", ids: ["a"], days: -1 })).toThrow(ContractError);
  expect(isChangeKind("stroke.purge")).toBe(true);
});

test("Keep at most: the stops in megabytes or no limit; 200 MB by default; longer kept times", () => {
  expect(readSettingsPatch({ ink: { cap: 200 } }, "s")).toEqual({ ink: { cap: 200 } });
  expect(readSettingsPatch({ ink: { cap: "none" } }, "s")).toEqual({ ink: { cap: "none" } });
  expect(() => readSettingsPatch({ ink: { cap: 123 } }, "s")).toThrow(ContractError);
  expect(() => readSettingsPatch({ ink: { cap: "200" } }, "s")).toThrow(ContractError);
  expect(inkCapOf(DEFAULT_SETTINGS)).toBe(200);
  expect(inkCapOf(applySettingsPatch(DEFAULT_SETTINGS, { ink: { cap: 10000 } }))).toBe(10000);
  expect(capBytes(50)).toBe(50_000_000);
  expect(capBytes("none")).toBeNull();
  expect(originalDays("90d")).toBe(90);
  expect(originalDays("1y")).toBe(365);
  expect(readSettingsPatch({ ink: { original: "1y" } }, "s")).toEqual({ ink: { original: "1y" } });
});

test("kept ink: converted, its result in place of the ink, with ink, none removed", () => {
  const r = { state: "converted" as const, strokeIds: ["a"], converted: 1 };
  expect(inkKept(r)).toBe(true);
  expect(inkKept({ ...r, show: "hand" as const })).toBe(true);
  expect(inkKept({ ...r, show: "ink" as const })).toBe(false);
  expect(inkKept({ ...r, show: "both" as const })).toBe(false);
  expect(inkKept({ ...r, inkRemoved: { days: 3 } })).toBe(false);
  expect(inkKept({ ...r, strokeIds: [] })).toBe(false);
  expect(inkKept({ ...r, state: "ink" as const })).toBe(false);
  // Pinned ink is kept too (it counts), it just never goes.
  expect(inkKept({ ...r, keepInk: true })).toBe(true);
});

test('"Do not keep it" (0d) makes converted ink due at once; the retired "Ink after converting" always reads as keep', () => {
  const DAY = 86_400_000;
  expect(originalDays("0d")).toBe(0);
  const converted = { state: "converted" as const, strokeIds: ["a"], result: { kind: "text", text: "x" }, converted: 5 * DAY };
  expect(inkPurgeDue(converted, "0d", 5 * DAY)).toBe(true);
  expect(inkPurgeDue({ ...converted, keepInk: true }, "0d", 6 * DAY)).toBe(false);
  // Every kept value, and none, keeps the ink: the migration never drops anyone's ink.
  for (const k of [...INK_KEEP, undefined]) expect({ k, read: inkKeepRead(k) }).toEqual({ k, read: "keep" });
  expect(readSettingsPatch({ ink: { original: "0d" } }, "patch")).toEqual({ ink: { original: "0d" } });
});
