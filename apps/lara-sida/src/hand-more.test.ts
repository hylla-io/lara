import { expect, test } from "bun:test";
import { createTrainer } from "handstil/trainer";
import { BUILTIN_HAND, write } from "handstil";
import { WALK_X_HEIGHT, ZOOM } from "./hand-surface.ts";
import { lineWidthFor, walkLines } from "./hand-walk-layout.ts";
import { fitsLines, isExtra, MATH_LINES, MAX_OWN_CHARS, MAX_OWN_PROMPTS, MORE_POOL, nextMore, ownPrompts, PARAGRAPHS, writeExtra } from "./hand-more.ts";
import { newWalk, nextPrompt, PART_WORDS, walkPlan, walkTrainer } from "./hand-walk.ts";

test("the pool mixes every kind, each prompt once, and maths is written as maths", () => {
  const ids = MORE_POOL.map((p) => p.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(new Set(MORE_POOL.map((p) => p.part))).toEqual(new Set(["lines", "digits", "math", "paragraph"] as const));
  expect(MORE_POOL.filter((p) => p.role === "math").map((p) => p.text)).toEqual([...MATH_LINES]);
  // The first five are one of each kind, so a person who writes only a few sees them all.
  expect(MORE_POOL.slice(0, 5).map((p) => p.part)).toEqual(["lines", "lines", "digits", "math", "paragraph"]);
  for (const p of MORE_POOL) expect(PART_WORDS[p.part]).toBeTruthy();
  // None of them is a prompt of the walk itself.
  const walk = new Set(walkPlan({ handed: "right", allCaps: false }).map((p) => p.text));
  expect(MORE_POOL.some((p) => walk.has(p.text))).toBe(false);
});

test("no prompt comes twice until the pool is used up; then it starts over", () => {
  let used: readonly string[] = [];
  const seen: string[] = [];
  for (let i = 0; i < MORE_POOL.length; i++) {
    const d = nextMore(used);
    seen.push(d.prompt.id);
    used = d.used;
  }
  expect(new Set(seen).size).toBe(MORE_POOL.length);
  const again = nextMore(used);
  expect(again.prompt.id).toBe(MORE_POOL[0]!.id);
  expect(again.used).toEqual([MORE_POOL[0]!.id]);
  // An id that is not in the pool (an older pool's) changes nothing.
  expect(nextMore(["more:gone:x"]).prompt.id).toBe(MORE_POOL[0]!.id);
});

test("where a paragraph does not fit on four ruled lines (a phone), it is not asked, and the rest still come once each", () => {
  const phone = lineWidthFor(390, ZOOM.start, WALK_X_HEIGHT, 92 + 24);
  const ipad = lineWidthFor(1180, ZOOM.start, WALK_X_HEIGHT, 92 + 24);
  const fits = (w: number) => (p: (typeof MORE_POOL)[number]) => fitsLines(p, w, WALK_X_HEIGHT);
  expect(MORE_POOL.filter(fits(ipad)).length).toBe(MORE_POOL.length);
  const onPhone = MORE_POOL.filter(fits(phone));
  expect(onPhone.some((p) => p.part === "paragraph")).toBe(false);
  expect(onPhone.length).toBe(MORE_POOL.length - PARAGRAPHS.length);
  let used: readonly string[] = [];
  const seen: string[] = [];
  for (let i = 0; i < onPhone.length + 1; i++) {
    const d = nextMore(used, MORE_POOL, fits(phone));
    seen.push(d.prompt.id);
    used = d.used;
  }
  expect(new Set(seen.slice(0, -1)).size).toBe(onPhone.length);
  expect(seen.at(-1)).toBe(onPhone[0]!.id);
  // Nothing fits: the whole pool is used rather than nothing.
  expect(nextMore([], MORE_POOL, () => false).prompt.id).toBe(MORE_POOL[0]!.id);
});

test("a paragraph wraps onto three or four ruled lines at the iPad's walk widths", () => {
  const reserve = 92 + 24;
  for (const stage of [1180, 1366]) {
    for (const zoom of [ZOOM.min, ZOOM.start]) {
      const width = lineWidthFor(stage, zoom, WALK_X_HEIGHT, reserve);
      for (const p of PARAGRAPHS) {
        const n = walkLines(p, width, WALK_X_HEIGHT).length;
        expect({ p, stage, zoom, n: n >= 3 && n <= 4 }).toEqual({ p, stage, zoom, n: true });
      }
    }
  }
  // A sentence of the pool takes one or two lines there.
  const width = lineWidthFor(1180, ZOOM.start, WALK_X_HEIGHT, reserve);
  for (const p of MORE_POOL.filter((q) => q.part !== "paragraph")) expect(walkLines(p.text, width, WALK_X_HEIGHT).length).toBeLessThanOrEqual(2);
});

test("own text becomes prompts: one for each sentence or line, long ones cut at a space, nothing empty", () => {
  const p = ownPrompts("  The cat sat.   Then it slept!\n\nIs it   still there?\nyes  ");
  expect(p.map((q) => q.text)).toEqual(["The cat sat.", "Then it slept!", "Is it still there?", "yes"]);
  expect(p.every((q) => q.part === "own" && q.role === "text" && isExtra(q))).toBe(true);
  expect(new Set(p.map((q) => q.id)).size).toBe(p.length);
  expect(ownPrompts(" \n \t ")).toEqual([]);
  const long = Array.from({ length: 60 }, (_, i) => "word" + i).join(" ");
  const cut = ownPrompts(long);
  expect(cut.length).toBeGreaterThan(1);
  expect(cut.every((q) => Array.from(q.text).length <= MAX_OWN_CHARS)).toBe(true);
  expect(cut.map((q) => q.text).join(" ")).toBe(long);
  // A word longer than a prompt is cut; a very long text gives at most MAX_OWN_PROMPTS.
  expect(Array.from(ownPrompts("x".repeat(500))[0]!.text).length).toBe(MAX_OWN_CHARS);
  expect(ownPrompts(Array.from({ length: 100 }, () => "Hi.").join(" ")).length).toBe(MAX_OWN_PROMPTS);
  expect(ownPrompts("x + 1 = 2", "math")[0]!.role).toBe("math");
});

test("a line written after the walk teaches the hand as the walk's do, and is not kept as done", () => {
  const state = walkTrainer(createTrainer());
  const walk0 = newWalk({ handed: "right", allCaps: false });
  const walk = { ...walk0, done: walkPlan(walk0.setup).map((p) => p.id) };
  expect(nextPrompt(walkPlan(walk.setup), walk)).toBeNull();
  const prompt = ownPrompts("bad cab")[0]!;
  const xh = 20;
  const w = write(prompt.text, BUILTIN_HAND, { seed: 3, x: 0, y: 100, size: xh / BUILTIN_HAND.metrics.xHeight, settings: { jitterScale: 0.2 } });
  const r = writeExtra(state, walk, prompt, [{ text: prompt.text, strokes: w.strokes, guides: { baseline: 100, xHeight: xh } }]);
  expect(r.letters).toBeGreaterThan(0);
  expect(["a", "b"].some((k) => r.state.entries[k]?.status === "accepted")).toBe(true);
  expect(r.walk.done).toEqual(walk.done);
  expect(r.walk.spacing.length).toBe(walk.spacing.length + 1);
});
