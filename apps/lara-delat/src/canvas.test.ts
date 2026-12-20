import { expect, test } from "bun:test";
import { applySettingsPatch, DEFAULT_SETTINGS, readRegionResult, readSettingsPatch } from "./canvas.ts";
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
