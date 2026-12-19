import { expect, test } from "bun:test";
import { emptyGraph, studyOrder } from "karta";
import { crossings, layerOf, layoutMap, MAP_SIZE, mapSizeFor, orderLayers, type Prereq, studyOrderOf } from "./graph-layout.ts";

test("a layer is the longest prerequisite path into a concept", () => {
  const edges: Prereq[] = [["a", "b"], ["b", "c"], ["a", "c"], ["d", "c"]];
  expect(Object.fromEntries(layerOf(["a", "b", "c", "d"], edges))).toEqual({ a: 0, b: 1, c: 2, d: 0 });
});

test("unknown ids, self loops and repeated edges are ignored; a cycle does not hang", () => {
  const layers = layerOf(["a", "b"], [["a", "a"], ["a", "zz"], ["a", "b"], ["a", "b"], ["b", "a"]]);
  expect([...layers.keys()].sort()).toEqual(["a", "b"]);
  expect(Math.max(...layers.values())).toBe(1);
});

test("barycentre ordering removes a crossing that graph order makes", () => {
  // Graph order puts c above d, but a (top) leads to d and b (bottom) to c.
  const ids = ["a", "b", "c", "d"];
  const edges: Prereq[] = [["a", "d"], ["b", "c"]];
  expect(crossings([["a", "b"], ["c", "d"]], edges)).toBe(1);
  const layers = orderLayers(ids, edges);
  expect(crossings(layers, edges)).toBe(0);
  expect(layers).toEqual([["a", "b"], ["d", "c"]]);
});

test("a long edge is followed across the layers it passes", () => {
  // a -> y skips the middle layer, where it passes b -> z.
  const edges: Prereq[] = [["a", "y"], ["b", "z"]];
  expect(crossings([["a", "b"], ["z", "x"], ["c", "y"]], edges)).toBe(1);
  expect(crossings([["b", "a"], ["z", "x"], ["c", "y"]], edges)).toBe(0);
});

test("on a tangled graph the ordering ends with fewer crossings than graph order", () => {
  const ids = ["p", "q", "r", "s", "t", "u", "v", "w"];
  const edges: Prereq[] = [["p", "u"], ["q", "t"], ["r", "s"], ["s", "w"], ["t", "v"], ["u", "v"], ["r", "w"]];
  const depth = layerOf(ids, edges);
  const plain = [0, 1, 2].map((l) => ids.filter((id) => depth.get(id) === l));
  const ordered = orderLayers(ids, edges);
  expect(crossings(plain, edges)).toBeGreaterThan(0);
  expect(crossings(ordered, edges)).toBeLessThan(crossings(plain, edges));
  expect(ordered.flat().sort()).toEqual([...ids].sort());
});

test("the layout puts layers in columns, centred, with edges from right side to left side", () => {
  const size = { nodeW: 100, nodeH: 40, gapX: 20, gapY: 10 };
  const map = layoutMap(["a", "b", "c"], [["a", "c"], ["b", "c"]], size);
  expect(map.nodes).toEqual([
    { id: "a", layer: 0, index: 0, x: 0, y: 0 },
    { id: "b", layer: 0, index: 1, x: 0, y: 50 },
    { id: "c", layer: 1, index: 0, x: 120, y: 25 },
  ]);
  expect({ w: map.width, h: map.height }).toEqual({ w: 220, h: 90 });
  // The edge keeps its direction: an arrowhead ends it at the left side of the node it goes to.
  expect(map.edges[0]).toEqual({ from: "a", to: "c", d: "M100 20 C110 20 110 45 120 45", head: "M120 45 L112 40.5 L112 49.5 Z" });
  expect(layoutMap([], [])).toEqual({ layers: [], nodes: [], edges: [], width: 0, height: 0 });
});

test("study order follows karta's rule", () => {
  const ids = ["limits", "sets", "functions", "derivative", "chain-rule"];
  const edges: Prereq[] = [["functions", "limits"], ["sets", "functions"], ["limits", "derivative"], ["derivative", "chain-rule"], ["functions", "chain-rule"]];
  const graph = emptyGraph();
  for (const id of ids) graph.concepts.push({ id, title: id, kind: "definition", one_line: "", short: "", deep: [], spans: [], evidence: "inferred" });
  for (const [from, to] of edges) graph.edges.push({ from, to, kind: "prereq", assertedBy: [{ by: "person", id: "t" }] });
  const theirs = studyOrder(graph);
  expect(theirs.ok).toBe(true);
  expect(studyOrderOf(ids, edges)).toEqual(theirs.ok ? theirs.value : []);
  expect(studyOrderOf(["a", "b", "c"], [["a", "b"], ["b", "a"]])).toEqual(["c", "a", "b"]);
});

test("the map grows with enlarged text and keeps its base size otherwise", () => {
  expect(mapSizeFor(16)).toEqual(MAP_SIZE);
  expect(mapSizeFor(12)).toEqual(MAP_SIZE);
  expect(mapSizeFor(Number.NaN)).toEqual(MAP_SIZE);
  expect(mapSizeFor(32)).toEqual({ nodeW: 480, nodeH: 208, gapX: 144, gapY: 40 });
  const big = layoutMap(["a", "b"], [["a", "b"]], mapSizeFor(32));
  const small = layoutMap(["a", "b"], [["a", "b"]]);
  expect(big.width).toBeGreaterThan(small.width);
});
