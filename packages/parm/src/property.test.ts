/**
 * Properties of the fold over many generated logs (test-gen.ts): what must hold for every log,
 * not only for the cases in fold.test.ts.
 */
import { describe, expect, test } from "bun:test";
import { type ItemMove, readParm } from "./entries.ts";
import { fold, heldBy, projectOf } from "./fold.ts";
import { DEFAULT_PROJECT } from "./model.ts";
import { moveItem, restoreProject, undoMove } from "./rules.ts";
import { KNOWN, randomWrites } from "./test-gen.ts";
import { plain, random, shuffle } from "./test-log.ts";

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe.each(SEEDS)("log %i", (seed) => {
  const rnd = random(seed * 7919);
  const { entries } = randomWrites(rnd, 120);
  const view = fold(entries);

  test("the order entries come in does not matter, nor does an entry coming twice", () => {
    const want = plain(view);
    for (let i = 0; i < 8; i++) expect(plain(fold(shuffle(rnd, entries)))).toEqual(want);
    const again = shuffle(rnd, [...entries, ...entries.filter(() => rnd() < 0.3)]);
    expect(plain(fold(again))).toEqual(want);
  });

  test("the default project is always there, once; projects are in order; none is both live and removed", () => {
    expect(view.projects.filter((p) => p.id === DEFAULT_PROJECT).length).toBe(1);
    const sorted = [...view.projects].sort((a, b) => cmp(a.order, b.order) || cmp(a.id, b.id));
    expect(view.projects).toEqual(sorted);
    for (const r of view.removed) expect(view.byId.has(r.id)).toBe(false);
    expect(view.removed.some((r) => r.id === DEFAULT_PROJECT)).toBe(false);
    expect(view.byId.size).toBe(view.projects.length);
  });

  test("every item shows in exactly one live project", () => {
    for (const k of KNOWN) expect(view.byId.has(projectOf(view, k, k.from))).toBe(true);
  });

  test("a conflict is two or more heads with different values, oldest first; every head is an entry that wrote the field", () => {
    const ids = new Set(entries.map((e) => e.id));
    for (const c of view.conflicts) {
      expect(c.versions.length).toBeGreaterThanOrEqual(2);
      expect(new Set(c.versions.map((v) => JSON.stringify(v.value))).size).toBeGreaterThan(1);
      expect(view.heads.get(c.target)).toEqual(c.versions.map((v) => v.id));
    }
    for (const [, heads] of view.heads) for (const h of heads) expect(ids.has(h)).toBe(true);
  });

  test("a move by a device that has seen all puts the item there, and its undo puts it back", () => {
    const device = "d9";
    let seq = 0;
    const put = (w: { kind: string; payload: unknown }, log: typeof entries) => [...log, { id: "u" + ++seq, device, seq, time: 99_999 + seq, kind: w.kind, payload: w.payload }];
    for (const k of KNOWN) {
      for (const to of view.projects.map((p) => p.id)) {
        const before = projectOf(view, k, k.from);
        const w = moveItem(view, k, to, k.from);
        const moved = put(w, entries);
        expect(projectOf(fold(moved), k, k.from)).toBe(to);
        const undone = put(undoMove(fold(moved), readParm(w.kind, w.payload) as ItemMove), moved);
        expect(projectOf(fold(undone), k, k.from)).toBe(before);
        expect(fold(undone).conflicts).toEqual(fold(entries).conflicts.filter((c) => !c.target.startsWith("parm.item:" + k.kind + ":" + k.id)));
      }
    }
  });

  test("a restore by a device that has seen all brings back every item the removed project held", () => {
    for (const r of view.removed) {
      const held = heldBy(view, r.id, KNOWN);
      const w = restoreProject(view, r.id);
      const back = fold([...entries, { id: "r1", device: "d9", seq: 1, time: 99_999, kind: w.kind, payload: w.payload }]);
      expect(back.byId.has(r.id)).toBe(true);
      for (const k of held) expect(projectOf(back, k, k.from)).toBe(r.id);
    }
  });
});

test("the generator makes conflicts, removes and skipped entries across the seeds (it tests what it claims)", () => {
  let conflicts = 0;
  let removed = 0;
  let skipped = 0;
  for (const seed of SEEDS) {
    const v = fold(randomWrites(random(seed * 7919), 120).entries);
    conflicts += v.conflicts.length;
    removed += v.removed.length;
    skipped += v.skipped;
  }
  expect(conflicts).toBeGreaterThan(20);
  expect(removed).toBeGreaterThan(20);
  expect(skipped).toBeGreaterThan(5);
});
