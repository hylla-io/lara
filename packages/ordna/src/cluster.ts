/**
 * Loose ink in groups: strokes no section holds, joined when they lie close (single linkage on
 * the gap between their boxes). Close means within a gap that grows with the size of the writing:
 * the median stroke size times a factor, kept between a floor and a ceiling. A group's id comes
 * from its strokes' ids, so the same ink gives the same id on every device and in apply.
 */
import { boxOfXy, gap, hash, type Rect, union } from "./geometry.ts";
import type { PageView, StrokeIn } from "./view.ts";

export interface ClusterOptions {
  /** The joining gap as a share of the median stroke size. */
  readonly factor?: number;
  readonly minGap?: number;
  readonly maxGap?: number;
}

export interface InkGroup {
  /** "g" and a hash of the sorted stroke ids. */
  readonly id: string;
  readonly strokeIds: readonly string[];
  readonly rect: Rect;
  /** The neat layer that covers all of this group, when one does. */
  readonly neat?: string;
}

export const DEFAULT_CLUSTER: Required<ClusterOptions> = { factor: 0.8, minGap: 6, maxGap: 60 };

export function groupId(strokeIds: readonly string[]): string {
  return "g" + hash([...strokeIds].sort().join("\n"));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The joining gap for these strokes. */
export function joinGap(boxes: readonly Rect[], options: ClusterOptions = {}): number {
  const o = { ...DEFAULT_CLUSTER, ...options };
  const size = median(boxes.map((b) => Math.max(b.w, b.h)));
  return Math.min(o.maxGap, Math.max(o.minGap, size * o.factor));
}

/** Groups strokes by closeness. Pure; the order of the result is by the group's top, then left. */
export function cluster(strokes: readonly StrokeIn[], options: ClusterOptions = {}): InkGroup[] {
  const items: { id: string; box: Rect }[] = [];
  for (const s of strokes) {
    const box = boxOfXy(s.xy);
    if (box !== null) items.push({ id: s.id, box });
  }
  const limit = joinGap(items.map((i) => i.box), options);
  items.sort((a, b) => a.box.x - b.box.x);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!.box;
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]!.box;
      if (b.x - (a.x + a.w) > limit) break;
      if (gap(a, b) <= limit) parent[find(j)] = find(i);
    }
  }
  const byRoot = new Map<number, { id: string; box: Rect }[]>();
  items.forEach((item, i) => {
    const r = find(i);
    const list = byRoot.get(r);
    if (list === undefined) byRoot.set(r, [item]);
    else list.push(item);
  });
  const groups = [...byRoot.values()].map((list) => {
    const strokeIds = list.map((i) => i.id).sort();
    return { id: groupId(strokeIds), strokeIds, rect: union(list.map((i) => i.box))! };
  });
  return groups.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || (a.id < b.id ? -1 : 1));
}

/** The page's loose ink: visible strokes no region holds, grouped; a group a neat layer covers names it. */
export function inkGroups(view: PageView, options: ClusterOptions = {}): InkGroup[] {
  const held = new Set(view.regions.flatMap((r) => r.strokeIds));
  const loose = view.strokes.filter((s) => !held.has(s.id));
  const groups = cluster(loose, options);
  const neat = view.neat ?? [];
  return groups.map((g) => {
    const layer = neat.find((n) => g.strokeIds.every((id) => n.cover.strokeIds.includes(id)));
    return layer === undefined ? g : { ...g, neat: layer.id };
  });
}
