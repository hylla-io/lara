import { describe, expect, test } from "bun:test";
import { type Adjustment, applyAdjustments, checkAdjustments } from "./adjust.ts";
import { BUILTIN_HAND } from "./builtin.ts";
import { describeHand } from "./describe.ts";
import { HandError } from "./form.ts";
import { previewAdjustments } from "./preview.ts";
import { editGlyph, findLoops, GLYPH_REGIONS, REGION_NAMES, regionWeights, SHAPE_EDITS, SHAPE_OPERATIONS } from "./regions.ts";

const M = BUILTIN_HAND.metrics;
const glyph = (k: string) => BUILTIN_HAND.glyphs[k]![0]!;
const pts = (k: string) => glyph(k).paths.flat();

describe("regions", () => {
  test("top weighs the highest points fully and the lowest not at all", () => {
    const w = regionWeights(glyph("o"), { name: "top" }, M).flat();
    const ys = pts("o").map((q) => q.y);
    expect(w[ys.indexOf(Math.min(...ys))]).toBe(1);
    expect(w[ys.indexOf(Math.max(...ys))]).toBe(0);
    expect(w.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  test("the falloff is smooth: weights between 0 and 1 exist and change gradually", () => {
    const w = regionWeights(glyph("o"), { name: "left" }, M).flat();
    expect(w.some((v) => v > 0 && v < 1)).toBe(true);
  });

  test("start and end take the first and last stroke unless one is named", () => {
    const s = regionWeights(glyph("a"), { name: "start" }, M);
    expect(s[0]![0]).toBe(1);
    expect(s[1]!.every((v) => v === 0)).toBe(true);
    const e = regionWeights(glyph("a"), { name: "end", stroke: 0 }, M);
    expect(e[0]![e[0]!.length - 1]).toBe(1);
  });

  test("ascender, descender and bowl exist only where the letter has them", () => {
    expect(regionWeights(glyph("l"), { name: "ascender" }, M).flat().some((v) => v === 1)).toBe(true);
    expect(() => regionWeights(glyph("a"), { name: "ascender" }, M)).toThrow(HandError);
    expect(regionWeights(glyph("y"), { name: "descender" }, M).flat().some((v) => v === 1)).toBe(true);
    expect(() => regionWeights(glyph("o"), { name: "descender" }, M)).toThrow(HandError);
    expect(() => regionWeights(glyph("l"), { name: "bowl" }, M)).toThrow(HandError);
    expect(findLoops(glyph("b"))[0]!.stroke).toBe(1);
  });

  test("a bowl near a point picks the loop nearest it", () => {
    const loops = findLoops(glyph("8"));
    expect(loops.length).toBeGreaterThan(0);
    const w = regionWeights(glyph("8"), { name: "bowl", near: loops[0]!.centre }, M)[0]!;
    expect(w[loops[0]!.first]).toBe(1);
  });

  test("bad regions are refused", () => {
    expect(() => regionWeights(glyph("a"), { name: "middle" as "top" }, M)).toThrow(HandError);
    expect(() => regionWeights(glyph("a"), { name: "start", stroke: 5 }, M)).toThrow(HandError);
  });

  test("the vocabulary is data with one line each", () => {
    expect(GLYPH_REGIONS.map((r) => r.name)).toEqual([...REGION_NAMES]);
    expect(SHAPE_EDITS.map((s) => s.name)).toEqual([...SHAPE_OPERATIONS]);
    for (const d of [...GLYPH_REGIONS, ...SHAPE_EDITS]) {
      expect(d.description.length).toBeGreaterThan(10);
      expect(d.description).not.toContain("\n");
    }
  });
});

describe("shape edits", () => {
  test('"make the top curve a bit to the left": top points move left, the bottom stays', () => {
    const before = glyph("a");
    const after = editGlyph(before, { region: { name: "top" }, operation: "shift", direction: "left", amount: 0.2 }, M);
    const all = before.paths.flatMap((p, i) => p.map((q, j) => ({ q, i, j })));
    const top = all.reduce((a, b) => (b.q.y < a.q.y ? b : a));
    const bottom = all.reduce((a, b) => (b.q.y > a.q.y ? b : a));
    expect(after.paths[top.i]![top.j]!.x).toBeCloseTo(top.q.x - 0.2 * M.xHeight, 4);
    expect(after.paths[top.i]![top.j]!.y).toBe(top.q.y);
    expect(after.paths[bottom.i]![bottom.j]).toEqual(bottom.q);
  });

  test("bend more pushes the middle of a curve off its chord; -1 straightens it", () => {
    const before = glyph("c");
    const region = { name: "whole" as const };
    const chordGap = (g: typeof before): number => {
      const p = g.paths[0]!;
      const a = p[0]!;
      const b = p[p.length - 1]!;
      const m = p[Math.floor(p.length / 2)]!;
      return Math.abs((b.x - a.x) * (a.y - m.y) - (a.x - m.x) * (b.y - a.y)) / Math.hypot(b.x - a.x, b.y - a.y);
    };
    expect(chordGap(editGlyph(before, { region, operation: "bend", amount: 0.5 }, M))).toBeGreaterThan(chordGap(before));
    expect(chordGap(editGlyph(before, { region, operation: "bend", amount: -1 }, M))).toBeLessThan(1e-3);
  });

  test("lengthen a terminal moves its tip outward along the stroke", () => {
    const before = glyph("l");
    const p = before.paths[0]!;
    const len = (g: typeof before) => g.paths[0]!.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - g.paths[0]![i]!.x, q.y - g.paths[0]![i]!.y), 0);
    const longer = editGlyph(before, { region: { name: "end" }, operation: "terminal", amount: 0.2 }, M);
    const shorter = editGlyph(before, { region: { name: "end" }, operation: "terminal", amount: -0.2 }, M);
    expect(len(longer)).toBeGreaterThan(len(before));
    expect(len(shorter)).toBeLessThan(len(before));
    expect(longer.paths[0]![0]).toEqual(p[0]!);
  });

  test("open a loop widens the gap where it closes; close narrows it", () => {
    const before = glyph("a");
    const loop = findLoops(before)[0]!;
    const gap = (g: typeof before) => Math.hypot(g.paths[0]![loop.last]!.x - g.paths[0]![loop.first]!.x, g.paths[0]![loop.last]!.y - g.paths[0]![loop.first]!.y);
    expect(gap(editGlyph(before, { region: { name: "bowl" }, operation: "loop", amount: 0.2 }, M))).toBeGreaterThan(gap(before));
    expect(gap(editGlyph(before, { region: { name: "bowl" }, operation: "loop", amount: -0.1 }, M))).toBeLessThan(gap(before));
  });

  test("lean on the whole letter slants it about its foot", () => {
    const after = editGlyph(glyph("l"), { region: { name: "whole" }, operation: "lean", amount: 10 }, M);
    const top = after.paths[0]![0]!;
    expect(top.x).toBeGreaterThan(glyph("l").paths[0]![0]!.x);
  });

  test("each edit is checked: amount, direction, region the operation takes", () => {
    const bad: Adjustment[] = [
      { glyph: "a", setting: "shift", change: 0.1, region: { name: "top" } },
      { glyph: "a", setting: "shift", change: 0.9, direction: "left", region: { name: "top" } },
      { glyph: "a", setting: "terminal", change: 0.1, region: { name: "top" } },
      { glyph: "a", setting: "loop", change: 0.1, region: { name: "start" } },
      { glyph: "a", setting: "bend", change: 0.1, direction: "up", region: { name: "top" } },
      { glyph: "a", setting: "bend", change: 0.1 },
      { glyph: "l", setting: "loop", change: 0.1, region: { name: "bowl" } },
      { glyph: "a", setting: "width", change: 1.1, region: { name: "top" } },
      { glyph: "a", setting: "bend", change: 0.1, region: { name: "top" }, variant: 3 },
    ];
    const problems = checkAdjustments(BUILTIN_HAND, bad);
    expect(problems.map((p) => p.index)).toEqual(bad.map((_, i) => i));
  });

  test("an edit through applyAdjustments is undone exactly by its undo", () => {
    const list: Adjustment[] = [
      { glyph: "a", setting: "shift", change: 0.15, direction: "left", region: { name: "top" } },
      { glyph: "a", setting: "loop", change: 0.1, region: { name: "bowl" } },
      { glyph: "y", setting: "terminal", change: 0.2, region: { name: "end" } },
      { setting: "slant", change: 2 },
    ];
    const done = applyAdjustments(BUILTIN_HAND, list);
    expect(done.hand.glyphs.a).not.toEqual(BUILTIN_HAND.glyphs.a);
    expect(applyAdjustments(done.hand, done.undo).hand).toEqual(BUILTIN_HAND);
  });

  test("a preview shows before and after without changing the hand", () => {
    const list: Adjustment[] = [{ glyph: "a", setting: "shift", change: 0.15, direction: "left", region: { name: "top" } }];
    const p = previewAdjustments(BUILTIN_HAND, list, { seed: 2 });
    expect(p.problems).toEqual([]);
    expect(p.before).toContain("<title id=\"handstil-title\">Before: a</title>");
    expect(p.after).toContain("After: a");
    expect(p.before).not.toBe(p.after);
    const refused = previewAdjustments(BUILTIN_HAND, [{ glyph: "a", setting: "shift", change: 0.15, region: { name: "top" } }]);
    expect(refused.problems.length).toBe(1);
    expect(refused.after).toBeUndefined();
  });

  test("describeHand names each glyph's parts beyond the common ones", () => {
    const d = describeHand(BUILTIN_HAND, { glyphs: ["o", "l", "y", "b"] });
    const parts = Object.fromEntries(d.glyphs.map((g) => [g.key, g.parts]));
    expect(parts.o![0]).toMatch(/^bowl 0 at /);
    expect(parts.l).toEqual(["ascender"]);
    expect(parts.y).toEqual(["descender"]);
    expect(parts.b).toContain("ascender");
    expect(parts.b!.some((p) => p.startsWith("bowl 1 at "))).toBe(true);
    expect(d.adjustable.shape).toEqual(SHAPE_OPERATIONS);
    expect(d.adjustable.regions).toEqual(REGION_NAMES);
  });
});
