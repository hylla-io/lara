import { expect, test } from "bun:test";
import {
  canvasPath, convertBody, convertFailure, convertPath, DEFAULT_SETTINGS, errorCode, parseCanvas, parsePortal, parseRegion, parseRegionReply, parseResult, parseSearch,
  parseSettings, portalBody, portalDeletePath, regionBody, regionDeletePath, resultPath, searchPath, settingsBody, supportFor, viewBody,
} from "./canvas-api.ts";

const region = {
  id: "r1",
  page: "p1",
  rect: { x: 10, y: 20, w: 300, h: 120 },
  state: "converted",
  strokeIds: ["a", "b"],
  image: { blob: "k1", width: 600, height: 240 },
  result: { kind: "latex", latex: "x^2", doubts: [{ text: "x", alternatives: ["\\times"] }] },
  created: 1,
  changed: 2,
};

test("a region in the contract's shape is read whole, and a damaged one is refused", () => {
  const r = parseRegion(region);
  expect(r).toEqual({ ...region, state: "converted", result: { kind: "latex", latex: "x^2", doubts: [{ text: "x", alternatives: ["\\times"] }] } } as never);
  expect(parseRegion({ ...region, state: "done" })).toBeUndefined();
  expect(parseRegion({ ...region, rect: { x: 0, y: 0, w: -1, h: 1 } })).toBeUndefined();
  expect(parseRegion({ ...region, strokeIds: [1] })).toBeUndefined();
  expect(parseRegion({ ...region, lasso: [[0, 0], [1, 0], [1, 1]] })?.lasso).toEqual([[0, 0], [1, 0], [1, 1]]);
  expect(parseRegionReply({ region })?.id).toBe("r1");
});

test("results keep only what their reader knows; a graph edge to an unknown node is left out", () => {
  expect(parseResult({ kind: "poem", text: "x" })).toBeUndefined();
  const g = parseResult({ kind: "graph", graph: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b", label: "is" }, { from: "a", to: "z" }] } });
  expect(g?.graph?.edges).toEqual([{ from: "a", to: "b", label: "is" }]);
  const lean = parseResult({ kind: "lean", lean: { statement: "theorem t : 1 = 1", checked: "no", errors: ["bad"] } });
  expect(lean?.lean).toEqual({ statement: "theorem t : 1 = 1", checked: "no", errors: ["bad"] });
  expect(parseResult({ kind: "lean", lean: { statement: "x", checked: "maybe" } })?.lean).toBeUndefined();
});

test("a check kept on a result is read back; a pair that does not read is left out", () => {
  const r = parseResult({ kind: "latex", latex: "a \\\\ b", steps: [{ from: 0, to: 1, verdict: "equal" }, { from: -1, to: 1, verdict: "equal" }, { from: 0, to: 1, verdict: "NOT OK" }] });
  expect(r?.steps).toEqual([{ from: 0, to: 1, verdict: "equal" }]);
  expect(parseResult({ kind: "latex", latex: "a", steps: "x" })?.steps).toBeUndefined();
});

test("the canvas answer keeps every good item and drops the bad ones", () => {
  const portal = { id: "q1", page: "p1", from: { x: 1, y: 2, region: "r1" }, to: { page: "p2", x: 3, y: 4 }, label: "see", by: "agent", created: 5 };
  const c = parseCanvas({ page: "p1", regions: [region, { id: "bad" }], portals: [portal, { id: "x" }], view: { x: 1, y: 2, zoom: 1.5 } }, "p1");
  expect(c?.regions.map((r) => r.id)).toEqual(["r1"]);
  expect(c?.portals).toEqual([portal as never]);
  expect(c?.view).toEqual({ x: 1, y: 2, zoom: 1.5 });
  expect(parseCanvas({ regions: [] }, "p1")).toBeUndefined();
  expect(parsePortal({ ...portal, to: { x: 3, y: 4 } })).toBeUndefined();
});

test("settings fall back to the contract's defaults field by field", () => {
  expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
  expect(DEFAULT_SETTINGS).toEqual({ ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } });
  expect(parseSettings({ ink: { keep: "never-store", level: "huge" }, chrome: { corner: "bl" } })).toEqual({ ink: { keep: "never-store", level: "default" }, chrome: { mode: "zen", corner: "bl" } });
  expect(JSON.parse(settingsBody({ chrome: { corner: "br" } }))).toEqual({ patch: { chrome: { corner: "br" } } });
});

test("search hits are read, and meaning is off unless the server says on", () => {
  const s = parseSearch({ hits: [{ page: "p1", region: "r1", snippet: "x", score: 0.5, by: "words" }, { page: "p1" }], meaning: "on" });
  expect(s).toEqual({ hits: [{ page: "p1", region: "r1", snippet: "x", score: 0.5, by: "words" }], concepts: [], explainers: [], meaning: "on", fallback: null });
  expect(parseSearch({}).meaning).toBe("off");
  expect(parseSearch({})).toEqual({ hits: [], concepts: [], explainers: [], meaning: "off", fallback: null });
  expect(parseSearch({ explainers: [{ id: "x1", title: "Limits", snippet: "Near the point", score: 1 }, { id: "", title: "no id" }, { title: "no id either" }] }).explainers).toEqual([{ id: "x1", title: "Limits", snippet: "Near the point" }]);
  const full = parseSearch({ hits: [], concepts: [{ id: "c1", title: "Limit", gist: "g", by: "both" }, { id: "c2" }], meaning: "on", fallback: "unreachable" });
  expect([full.concepts, full.fallback]).toEqual([[{ id: "c1", title: "Limit", gist: "g", by: "both" }], "unreachable"]);
  expect(parseSearch({ fallback: "whatever" }).fallback).toBeNull();
  expect(searchPath("a b", "both")).toBe("/api/search?q=a%20b&mode=both");
});

test("the paths and bodies are the contract's", () => {
  expect(canvasPath("p1")).toBe("/api/canvas?page=p1");
  expect(regionDeletePath("r 1", "p1")).toBe("/api/canvas/region/r%201?page=p1");
  expect(convertPath("r1")).toBe("/api/canvas/region/r1/convert");
  expect(resultPath("r1")).toBe("/api/canvas/region/r1/result");
  expect(portalDeletePath("q1", "p2")).toBe("/api/canvas/portal/q1?page=p2");
  expect(JSON.parse(regionBody("p1", { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] }))).toEqual({ page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] } });
  expect(JSON.parse(convertBody({ page: "p1", want: "image", png: "AA==", width: 2, height: 3 }))).toEqual({ page: "p1", want: "image", png: "AA==", width: 2, height: 3 });
  expect(JSON.parse(viewBody("p1", { x: 1, y: 2, zoom: 3 }))).toEqual({ page: "p1", view: { x: 1, y: 2, zoom: 3 } });
  const portal = { id: "q", page: "p1", from: { x: 1, y: 2 }, to: { page: "p2", x: 3, y: 4, region: "r" }, by: "person" as const, created: 9 };
  // The shape only: the server refuses keys it adds itself.
  expect(JSON.parse(portalBody("p1", portal))).toEqual({ page: "p1", portal: { id: "q", from: { x: 1, y: 2 }, to: { page: "p2", x: 3, y: 4, region: "r" }, by: "person" } });
});

test("a 404 from GET /api/canvas means strokes only; conversion failures are plain sentences", () => {
  expect(supportFor(200)).toBe("canvas");
  expect(supportFor(404)).toBe("strokes-only");
  expect(supportFor(null)).toBe("unreachable");
  expect(supportFor(500)).toBe("unreachable");
  expect(convertFailure(503, "no-reader")).toContain("only Picture works");
  expect(convertFailure(null, undefined)).toContain("not answering");
  expect(errorCode({ error: "no-reader", message: "m" })).toBe("no-reader");
  expect(errorCode("x")).toBeUndefined();
});
