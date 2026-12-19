/**
 * A layered map of the concept graph, as plain data. A concept's layer is the length of the
 * longest prerequisite path into it, so everything it needs sits in a column to its left. Within
 * a layer, concepts are ordered by the barycentre of their neighbours, sweeping right then left,
 * which cuts most edge crossings; the order with the fewest crossings is kept. Ties keep graph
 * order (the order of the book).
 */

/** A prerequisite edge: `from` is learned before `to`. */
export type Prereq = readonly [from: string, to: string];

export interface PlacedNode {
  readonly id: string;
  readonly layer: number;
  readonly index: number;
  readonly x: number;
  readonly y: number;
}

export interface PlacedEdge {
  readonly from: string;
  readonly to: string;
  /** An SVG path from the right side of `from` to the left side of `to`. */
  readonly d: string;
  /** A filled arrowhead ending the edge at `to`, so its direction shows. */
  readonly head: string;
}

/** The arrowhead's length and half width, in the layout's units. */
const HEAD = { long: 8, half: 4.5 };

export interface MapLayout {
  readonly layers: readonly (readonly string[])[];
  readonly nodes: readonly PlacedNode[];
  readonly edges: readonly PlacedEdge[];
  readonly width: number;
  readonly height: number;
}

export interface LayoutSize {
  readonly nodeW: number;
  readonly nodeH: number;
  readonly gapX: number;
  readonly gapY: number;
}

export const MAP_SIZE: LayoutSize = { nodeW: 240, nodeH: 104, gapX: 72, gapY: 20 };

/** The map's sizes for the page's text size: nodes grow with enlarged text, never shrink below the base. */
export function mapSizeFor(fontPx: number, base: LayoutSize = MAP_SIZE): LayoutSize {
  const k = Number.isFinite(fontPx) && fontPx > 16 ? fontPx / 16 : 1;
  return { nodeW: Math.round(base.nodeW * k), nodeH: Math.round(base.nodeH * k), gapX: Math.round(base.gapX * k), gapY: Math.round(base.gapY * k) };
}
const SWEEPS = 4;

/** The edges between known, distinct concepts, each once, in their first order. */
function cleanEdges(ids: readonly string[], edges: readonly Prereq[]): Prereq[] {
  const known = new Set(ids);
  const seen = new Set<string>();
  const out: Prereq[] = [];
  for (const [from, to] of edges) {
    const key = JSON.stringify([from, to]);
    if (from === to || !known.has(from) || !known.has(to) || seen.has(key)) continue;
    seen.add(key);
    out.push([from, to]);
  }
  return out;
}

/** Each concept's layer: 0 with no prerequisites, else one more than its deepest prerequisite. An edge that closes a cycle is ignored. */
export function layerOf(ids: readonly string[], edges: readonly Prereq[]): Map<string, number> {
  const into = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [from, to] of cleanEdges(ids, edges)) into.get(to)!.push(from);
  const depth = new Map<string, number>();
  const onPath = new Set<string>();
  const visit = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    onPath.add(id);
    let d = 0;
    for (const p of into.get(id) ?? []) if (!onPath.has(p)) d = Math.max(d, visit(p) + 1);
    onPath.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const id of ids) visit(id);
  return depth;
}

const spot = (layers: readonly (readonly string[])[]): Map<string, number> => {
  const at = new Map<string, number>();
  for (const layer of layers) layer.forEach((id, i) => at.set(id, (i + 0.5) / layer.length));
  return at;
};

/** Crossings between edges, counted in each gap between neighbouring layers; a long edge is followed straight across. */
export function crossings(layers: readonly (readonly string[])[], edges: readonly Prereq[]): number {
  const at = spot(layers);
  const layerAt = new Map<string, number>();
  layers.forEach((layer, l) => layer.forEach((id) => layerAt.set(id, l)));
  const spans = cleanEdges([...layerAt.keys()], edges)
    .map(([from, to]) => ({ a: layerAt.get(from)!, b: layerAt.get(to)!, ya: at.get(from)!, yb: at.get(to)! }))
    .filter((e) => e.a < e.b);
  const yAt = (e: { a: number; b: number; ya: number; yb: number }, l: number): number => e.ya + ((e.yb - e.ya) * (l - e.a)) / (e.b - e.a);
  let n = 0;
  for (let l = 0; l + 1 < layers.length; l++) {
    const here = spans.filter((e) => e.a <= l && e.b >= l + 1).map((e) => [yAt(e, l), yAt(e, l + 1)] as const);
    for (let i = 0; i < here.length; i++) {
      for (let j = i + 1; j < here.length; j++) {
        const [p, q] = [here[i]!, here[j]!];
        if ((p[0] - q[0]) * (p[1] - q[1]) < 0) n++;
      }
    }
  }
  return n;
}

/** The layers, each ordered to cut crossings. */
export function orderLayers(ids: readonly string[], edges: readonly Prereq[]): string[][] {
  const clean = cleanEdges(ids, edges);
  const layerAt = layerOf(ids, clean);
  const count = Math.max(-1, ...layerAt.values()) + 1;
  let layers: string[][] = Array.from({ length: count }, () => []);
  for (const id of ids) layers[layerAt.get(id)!]!.push(id);
  const before = new Map<string, string[]>(ids.map((id) => [id, []]));
  const after = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [from, to] of clean) {
    if (layerAt.get(from)! >= layerAt.get(to)!) continue;
    before.get(to)!.push(from);
    after.get(from)!.push(to);
  }
  const reorder = (current: string[][], l: number, by: Map<string, string[]>): string[][] => {
    const at = spot(current);
    const layer = current[l]!;
    const keyed = layer.map((id, i) => {
      const ns = by.get(id)!;
      const bc = ns.length === 0 ? (i + 0.5) / layer.length : ns.reduce((s, n) => s + at.get(n)!, 0) / ns.length;
      return { id, i, bc };
    });
    keyed.sort((p, q) => p.bc - q.bc || p.i - q.i);
    return current.map((x, k) => (k === l ? keyed.map((e) => e.id) : x));
  };
  let best = layers;
  let fewest = crossings(layers, clean);
  for (let s = 0; s < SWEEPS && fewest > 0; s++) {
    for (let l = 1; l < count; l++) layers = reorder(layers, l, before);
    for (let l = count - 2; l >= 0; l--) layers = reorder(layers, l, after);
    const n = crossings(layers, clean);
    if (n < fewest) [best, fewest] = [layers, n];
  }
  return best.map((l) => [...l]);
}

/** Where each concept goes: layers are columns from left to right, each column centred. */
export function layoutMap(ids: readonly string[], edges: readonly Prereq[], size: LayoutSize = MAP_SIZE): MapLayout {
  const layers = orderLayers(ids, edges);
  const rowH = size.nodeH + size.gapY;
  const tallest = Math.max(0, ...layers.map((l) => l.length));
  const nodes: PlacedNode[] = [];
  layers.forEach((layer, l) => {
    const top = ((tallest - layer.length) * rowH) / 2;
    layer.forEach((id, index) => nodes.push({ id, layer: l, index, x: l * (size.nodeW + size.gapX), y: top + index * rowH }));
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const placed: PlacedEdge[] = cleanEdges(ids, edges).flatMap(([from, to]) => {
    const a = byId.get(from)!;
    const b = byId.get(to)!;
    if (a.layer >= b.layer) return [];
    const [x1, y1, x2, y2] = [a.x + size.nodeW, a.y + size.nodeH / 2, b.x, b.y + size.nodeH / 2];
    const mid = (x1 + x2) / 2;
    const head = "M" + x2 + " " + y2 + " L" + (x2 - HEAD.long) + " " + (y2 - HEAD.half) + " L" + (x2 - HEAD.long) + " " + (y2 + HEAD.half) + " Z";
    return [{ from, to, d: "M" + x1 + " " + y1 + " C" + mid + " " + y1 + " " + mid + " " + y2 + " " + x2 + " " + y2, head }];
  });
  const width = layers.length === 0 ? 0 : layers.length * size.nodeW + (layers.length - 1) * size.gapX;
  const height = tallest === 0 ? 0 : tallest * rowH - size.gapY;
  return { layers, nodes, edges: placed, width, height };
}

/**
 * The concepts in study order, by karta's rule: a concept comes after all its prerequisites,
 * ties broken by graph order. Concepts caught in a cycle follow at the end, in graph order.
 */
export function studyOrderOf(ids: readonly string[], edges: readonly Prereq[]): string[] {
  const rank = new Map(ids.map((id, i) => [id, i]));
  const indegree = new Map(ids.map((id) => [id, 0]));
  const out = new Map<string, string[]>();
  for (const [from, to] of cleanEdges(ids, edges)) {
    indegree.set(to, indegree.get(to)! + 1);
    out.set(from, [...(out.get(from) ?? []), to]);
  }
  const ready = ids.filter((id) => indegree.get(id) === 0);
  const order: string[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => rank.get(a)! - rank.get(b)!);
    const next = ready.shift()!;
    order.push(next);
    for (const to of out.get(next) ?? []) {
      const d = indegree.get(to)! - 1;
      indegree.set(to, d);
      if (d === 0) ready.push(to);
    }
  }
  const placed = new Set(order);
  return [...order, ...ids.filter((id) => !placed.has(id))];
}
