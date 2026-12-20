import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND, scaleGlyph, smallRatio, withScript, write } from "handstil";
import { createTrainer, joinProgress, loadTrainer, splitProgress } from "handstil/trainer";
import type { Stroke } from "linje";
import {
  addSamples,
  charOfKey,
  clearLetter,
  keyFor,
  newWalk,
  nextPrompt,
  progressOf,
  progressText,
  publishedHand,
  readWalk,
  retrainLetters,
  skipPrompt,
  startOver,
  ownKeys,
  walkPlan,
  walkTrainer,
  type Prompt,
  type WalkRecord,
  writeLines,
  writePrompt,
} from "./hand-walk.ts";
import { strokesByLine, walkLines } from "./hand-walk-layout.ts";
import { unitsToMm, WALK_X_HEIGHT } from "./hand-surface.ts";

const SIZE = 120;
const BASE = 300;
const guides = { baseline: BASE, xHeight: BUILTIN_HAND.metrics.xHeight * SIZE };
/** A person's writing, stood in for by the built-in hand with its own seed. */
const pen = (text: string, hand = BUILTIN_HAND, size = SIZE): Stroke[] => [...write(text, hand, { seed: 11, x: 30, y: BASE, size, settings: { jitterScale: 0.6 } }).strokes];
const fresh = () => walkTrainer(createTrainer());
const right = newWalk({ handed: "right", allCaps: false });

describe("the plan", () => {
  test("words first, then lines, digits and a maths part; the words hold every letter", () => {
    const plan = walkPlan({ handed: "right", allCaps: false });
    const parts = [...new Set(plan.map((p) => p.part))];
    expect(parts).toEqual(["words", "lines", "digits", "math"]);
    const letters = new Set(plan.filter((p) => p.part === "words").flatMap((p) => [...p.text]));
    expect([..."abcdefghijklmnopqrstuvwxyz"].every((c) => letters.has(c))).toBe(true);
    expect(plan.filter((p) => p.part === "math").every((p) => p.role === "math")).toBe(true);
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length);
  });

  test("all caps asks for capitals and for small capitals", () => {
    const plan = walkPlan({ handed: "left", allCaps: true });
    expect(plan[0]!.text).toBe("THE");
    const small = plan.filter((p) => p.part === "small");
    expect(small.length).toBe(10);
    expect(small.every((p) => p.small === true && p.text === p.text.toLowerCase())).toBe(true);
  });

  test("a letter asked again comes when its part is over", () => {
    const plan = walkPlan({ handed: "right", allCaps: false });
    const words = plan.filter((p) => p.part === "words");
    const again: Prompt = { id: "again:text:r:1", part: "again", text: "r r r", role: "text" };
    let w: WalkRecord = { ...right, done: [words[0]!.id], again: [again] };
    expect(nextPrompt(plan, w)?.id).toBe(words[1]!.id);
    w = { ...w, done: words.map((p) => p.id) };
    expect(nextPrompt(plan, w)?.id).toBe("again:text:r:1");
    w = skipPrompt(w, again);
    expect(nextPrompt(plan, w)?.part).toBe("lines");
    expect(nextPrompt(plan, { ...w, done: plan.map((p) => p.id) })).toBeNull();
  });

  test("progress counts what is done against what is left", () => {
    const plan = walkPlan({ handed: "right", allCaps: false });
    expect(progressOf(plan, right)).toEqual({ done: 0, total: plan.length, fraction: 0 });
    const p = progressOf(plan, skipPrompt(right, plan[0]!));
    expect(p.done).toBe(1);
    expect(p.fraction).toBeCloseTo(1 / plan.length);
  });
});

describe("writing a prompt", () => {
  const plan = walkPlan({ handed: "right", allCaps: false });

  test("a written word trains its letters, and the line's spacing is kept", () => {
    const prompt = plan.find((p) => p.text === "jump")!;
    const r = writePrompt(fresh(), right, prompt, { strokes: pen("jump"), guides });
    expect(r.letters).toBe(4);
    expect(r.unsure).toEqual([]);
    for (const k of "jump") expect(r.state.entries[k]?.status).toBe("accepted");
    expect(r.state.hand.glyphs.j).not.toEqual(BUILTIN_HAND.glyphs.j);
    expect(r.walk.done).toEqual([prompt.id]);
    expect(r.walk.spacing.length).toBe(1);
  });

  test("letters run together are asked again alone, once the part is over", () => {
    const prompt = plan.find((p) => p.text === "sort")!;
    const strokes = pen("sort");
    const w = write("sort", BUILTIN_HAND, { seed: 11, x: 30, y: BASE, size: SIZE, settings: { jitterScale: 0.6 } });
    const own = strokes.map((s) => {
      const xs = s.samples.map((q) => q.x);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      return w.boxes.find((b) => b.ink && cx >= b.ink.minX - 1 && cx <= b.ink.maxX + 1)?.index ?? -1;
    });
    const rt: Stroke = { meta: strokes[0]!.meta, samples: strokes.filter((_, i) => own[i]! >= 2).flatMap((s) => s.samples) };
    const r = writePrompt(fresh(), right, prompt, { strokes: [...strokes.filter((_, i) => own[i]! < 2), rt], guides });
    expect(r.state.entries.s?.status).toBe("accepted");
    expect(r.state.entries.r).toBeUndefined();
    expect(r.walk.again.map((p) => p.text)).toEqual(["r r r", "t t t"]);
    expect(r.walk.again[0]!.why).toBe("I could not tell your r from your t.");
    // Written alone, the r is taken in and no longer asked.
    const again = r.walk.again[0]!;
    const r2 = writePrompt(r.state, r.walk, again, { strokes: pen("r r r"), guides });
    expect(r2.state.entries.r?.samples.length).toBe(3);
    expect(r2.walk.again.map((p) => p.text)).toEqual(["t t t"]);
  });

  test("maths is its own hand: a maths x is kept apart from a text x", () => {
    const prompt = plan.find((p) => p.text === "x + y = 1")!;
    const r = writePrompt(fresh(), right, prompt, { strokes: pen("x + y = 1"), guides });
    expect(r.letters).toBe(5);
    for (const k of ["math:x", "math:+", "math:y", "math:=", "math:1"]) expect(r.state.entries[k]?.status).toBe("accepted");
    expect(r.state.entries.x).toBeUndefined();
    expect(r.state.hand.glyphs.x).toEqual(BUILTIN_HAND.glyphs.x!);
    expect(r.walk.spacing).toEqual([]);
  });

  test("keys: a sign by its name, maths under math:, a character the hand lacks has none", () => {
    expect(keyFor("a", "text")).toBe("a");
    expect(keyFor("∫", "math")).toBe("math:integral");
    expect(keyFor("−", "text")).toBe("-");
    expect(keyFor("€", "text")).toBeNull();
    expect(charOfKey("math:integral")).toEqual({ char: "∫", role: "math" });
    expect(charOfKey("q")).toEqual({ char: "q", role: "text" });
  });

  test("stopping early builds the hand from what there is", () => {
    const prompt = plan[0]!;
    const r = writePrompt(fresh(), right, prompt, { strokes: pen(prompt.text), guides });
    const hand = publishedHand(r.state, r.walk);
    for (const k of prompt.text) expect(hand.glyphs[k]).toEqual(r.state.hand.glyphs[k]!);
    expect(hand.glyphs.q).toEqual(BUILTIN_HAND.glyphs.q!);
  });

  test("clearing a letter lets it be written again", () => {
    const r = writePrompt(fresh(), right, plan.find((p) => p.text === "box")!, { strokes: pen("box"), guides });
    const s = clearLetter(r.state, "b");
    expect(s.entries.b).toBeUndefined();
    expect(s.hand.glyphs.b).toEqual(BUILTIN_HAND.glyphs.b!);
    expect(s.entries.o?.status).toBe("accepted");
  });

  test("a patch rubbed into a glyph is kept when the glyph is fitted again", () => {
    const r = writePrompt(fresh(), right, plan.find((p) => p.text === "box")!, { strokes: pen("box"), guides });
    const patch = { rubbed: [], drawn: [[{ x: 0.1, y: -0.1 }, { x: 0.2, y: -0.2 }]] };
    const s = addSamples(r.state, [{ key: "o", sample: r.state.entries.o!.samples[0]! }], { o: [patch] });
    const last = s.hand.glyphs.o![0]!.paths.at(-1)!;
    expect(last).toEqual([{ x: 0.1, y: -0.1 }, { x: 0.2, y: -0.2 }]);
  });
});

describe("all caps", () => {
  test("small capitals train the small letters; untrained ones are the capital made smaller", () => {
    const caps = newWalk({ handed: "right", allCaps: true });
    const plan = walkPlan(caps.setup);
    const capsHand = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
    const big = writePrompt(fresh(), caps, plan.find((p) => p.text === "AND")!, { strokes: pen("AND", capsHand), guides });
    expect(big.unsure).toEqual([]);
    expect(big.state.entries.A?.status).toBe("accepted");
    const small = writePrompt(big.state, big.walk, plan.find((p) => p.text === "jump")!, { strokes: pen("jump".toUpperCase(), capsHand, SIZE * smallRatio(BUILTIN_HAND)), guides });
    expect(small.unsure).toEqual([]);
    expect(small.state.entries.j?.status).toBe("accepted");
    const hand = publishedHand(small.state, small.walk);
    expect(hand.glyphs.j).toEqual(small.state.hand.glyphs.j!);
    expect(hand.glyphs.a).toEqual(small.state.hand.glyphs.A!.map((g) => scaleGlyph(g, smallRatio(hand))));
  });
});

describe("writing a letter again", () => {
  test("its writing and changes are cleared, and it is asked alone before anything else", () => {
    const plan = walkPlan(right.setup);
    const r = writePrompt(fresh(), right, plan.find((p) => p.text === "box")!, { strokes: pen("box"), guides });
    const w = { ...r.walk, patches: { b: [{ adjust: { setting: "width", change: 1.1 } }] } };
    const again = retrainLetters(r.state, w, ["b", "math:x"]);
    expect(again.state.entries.b).toBeUndefined();
    expect(again.walk.patches.b).toBeUndefined();
    expect(nextPrompt(plan, again.walk)).toEqual({ id: "again:text:b:retrain", part: "again", text: "b b b", role: "text", now: true });
    const done = writePrompt(again.state, again.walk, nextPrompt(plan, again.walk)!, { strokes: pen("b b b"), guides });
    expect(done.state.entries.b?.samples.length).toBe(3);
    expect(nextPrompt(plan, done.walk)?.text).toBe("x x x");
    expect(nextPrompt(plan, done.walk)?.role).toBe("math");
  });
});

test("starting over clears every shape and the walk, and keeps the choices", () => {
  const r = writePrompt(fresh(), right, walkPlan(right.setup)[0]!, { strokes: pen("the"), guides });
  const w = { ...r.walk, setup: { handed: "left" as const, allCaps: false }, turn: 0.2, handEdits: [{ setting: "size", change: 4 }] };
  const s = startOver(r.state, w);
  expect(ownKeys(s.state)).toEqual([]);
  expect(Object.keys(s.state.entries)).toEqual([]);
  expect(s.state.hand.glyphs.t).toEqual(BUILTIN_HAND.glyphs.t!);
  expect(s.walk).toEqual({ ...newWalk(w.setup), turn: 0.2 });
});

describe("the record", () => {
  test("travels inside the progress, which the trainer still loads", () => {
    const r = writePrompt(fresh(), right, walkPlan(right.setup)[0]!, { strokes: pen("the"), guides });
    const walk = { ...r.walk, turn: 0.3, setup: { handed: "left" as const, allCaps: true }, patches: { t: [{ rubbed: [{ x: 0, y: 0, r: 0.1 }], drawn: [] }, { adjust: { setting: "bend", change: 0.15, region: { name: "whole" as const } } }] }, handEdits: [{ setting: "wordGap", change: 0.04 }] };
    const text = progressText(r.state, walk);
    expect(readWalk(text)).toEqual(walk);
    const parts = splitProgress(text);
    const back = joinProgress(parts);
    expect(readWalk(back)).toEqual(walk);
    expect(loadTrainer(back).entries.t?.status).toBe("accepted");
  });

  test("old progress, with no walk, starts a fresh one; nonsense is refused field by field", () => {
    expect(readWalk(JSON.stringify(createTrainer()))).toEqual(newWalk({ handed: "right", allCaps: false }));
    expect(readWalk(null)).toEqual(newWalk({ handed: "right", allCaps: false }));
    const odd = readWalk(JSON.stringify({ walk: { setup: { handed: "up" }, done: [1, "a"], pen: { tip: "brush" }, again: [{ id: "x", text: "" }], turn: "far" } }));
    expect(odd.setup).toEqual({ handed: "right", allCaps: false });
    expect(odd.done).toEqual(["a"]);
    expect(odd.again).toEqual([]);
    expect(odd.turn).toBe(0);
  });
});

describe("a prompt over several ruled lines, at the writer's zoom", () => {
  const X = WALK_X_HEIGHT;
  const unit = X / BUILTIN_HAND.metrics.xHeight;
  const prompt: Prompt = { id: "lines:the quick brown fox", part: "lines", text: "the quick brown fox", role: "text" };
  /** The prompt written line by line on its ruled lines, as the walk keeps it: in page units. */
  const onLines = (width: number) => {
    const lines = walkLines(prompt.text, width, X);
    const strokes = lines.flatMap((l, i) => write(l.text, BUILTIN_HAND, { seed: 20 + i, x: l.x0 + 8, y: l.baseline, size: unit, settings: { jitterScale: 0.5 } }).strokes);
    return { lines, strokes: [...strokes] };
  };
  const written = (lines: ReturnType<typeof walkLines>, strokes: readonly Stroke[]) => {
    const by = strokesByLine(strokes, lines);
    return lines.map((l, i) => ({ text: l.text, strokes: by[i]!, guides: { baseline: l.baseline, xHeight: l.xHeight } }));
  };

  test("each line is cut on its own guides; the prompt is done once and every line's spacing is kept", () => {
    const { lines, strokes } = onLines(X * 1.3 * 10);
    expect(lines.map((l) => l.text)).toEqual(["the quick", "brown fox"]);
    const r = writeLines(fresh(), right, prompt, written(lines, strokes));
    for (const k of "thequickbrownfx") expect(r.state.entries[k]?.status).toBe("accepted");
    expect(r.walk.done).toEqual([prompt.id]);
    expect(r.walk.spacing.length).toBe(2);
    // A line left empty teaches nothing and is no error.
    const half = writeLines(fresh(), right, prompt, written(lines, strokesByLine(strokes, lines)[0]!));
    expect(half.state.entries.b).toBeUndefined();
    expect(half.walk.done).toEqual([prompt.id]);
  });

  test("written at zoom 1 or zoom 2, a letter is kept at the same size in real units; its scale says how large it was on the glass", () => {
    const { lines, strokes } = onLines(X * 1.3 * 30);
    const at = (zoom: number) => writeLines(fresh(), right, prompt, written(lines, strokes), new Map(strokes.map((s) => [s.meta.id, zoom])));
    const one = at(1).state.entries.t!.samples.at(-1)!;
    const two = at(2).state.entries.t!.samples.at(-1)!;
    expect(one.scale).toBe(1);
    expect(two.scale).toBe(2);
    expect(unitsToMm(one.xHeight)).toBeCloseTo(4.5, 1);
    expect(unitsToMm(two.xHeight)).toBeCloseTo(unitsToMm(one.xHeight), 9);
    expect(unitsToMm(two.xHeight, two.scale)).toBeCloseTo(9, 1);
    // And the fitted shape is the same: the fit reads the sample in its own x-heights.
    expect(at(2).state.hand.glyphs.t).toEqual(at(1).state.hand.glyphs.t);
  });

  test("the zoom is kept in the record, and nonsense is read as the start", () => {
    expect(readWalk(progressText(fresh(), { ...right, zoom: 1.75 })).zoom).toBe(1.75);
    expect(readWalk(JSON.stringify({ walk: { zoom: "big" } })).zoom).toBe(1);
    expect(readWalk(JSON.stringify({ walk: { zoom: 99 } })).zoom).toBe(4);
    expect(startOver(fresh(), { ...right, zoom: 2 }).walk.zoom).toBe(2);
  });
});
