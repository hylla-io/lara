import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "../builtin.ts";
import { write } from "../write.ts";
import { DEFAULT_QUEUE } from "./queue.ts";
import { createTrainer, entryOf, step, type TrainerAction, type TrainerState } from "./state.ts";
import { loadTrainer, saveTrainer } from "./store.ts";
import { brokenEll, ell, scrawl } from "./test-samples.ts";

const run = (s: TrainerState, ...actions: TrainerAction[]): TrainerState => actions.reduce(step, s);
const start = () => createTrainer({ queue: ["l", "i", "y"] });
const three = (s: TrainerState) => run(s, { type: "add", sample: ell(1) }, { type: "add", sample: ell(2) }, { type: "add", sample: ell(3) });

describe("the queue", () => {
  test("digits, lower case, capitals, then signs and Greek letters", () => {
    const groups = DEFAULT_QUEUE.map((q) => q.group);
    expect(DEFAULT_QUEUE.slice(0, 11).map((q) => q.key).join("")).toBe("0123456789a");
    expect(groups.indexOf("upper")).toBe(36);
    expect(groups.lastIndexOf("greek")).toBe(groups.length - 1);
    expect(groups.indexOf("sign")).toBeLessThan(groups.indexOf("greek"));
    expect(DEFAULT_QUEUE.find((q) => q.key === "alpha")?.char).toBe("α");
    expect(DEFAULT_QUEUE.length).toBe(Object.keys(BUILTIN_HAND.glyphs).length);
  });
});

describe("collecting and fitting", () => {
  test("fits an ideal after three samples, not before", () => {
    const two = run(start(), { type: "add", sample: ell(1) }, { type: "add", sample: ell(2) });
    expect(entryOf(two).status).toBe("collecting");
    expect(entryOf(two).fitted).toBeUndefined();
    const s = step(two, { type: "add", sample: ell(3) });
    expect(entryOf(s).status).toBe("fitted");
    expect(entryOf(s).fitted!.paths.length).toBe(1);
    expect(Math.abs(entryOf(s).slant! - 8)).toBeLessThan(1.5);
    expect(s.notice).toContain("fitted");
  });

  test("removing a sample below three takes the ideal away", () => {
    const s = step(three(start()), { type: "remove", index: 0 });
    expect(entryOf(s).samples.length).toBe(2);
    expect(entryOf(s).fitted).toBeUndefined();
  });

  test("a step that cannot apply keeps the state and says why", () => {
    const s0 = start();
    const s = step(s0, { type: "accept" });
    expect(s.entries).toBe(s0.entries);
    expect(s.notice).toBe("Nothing to accept yet.");
    expect(step(s0, { type: "set", setting: "slant", value: 99 }).notice).toMatch(/^Not done: slant/);
  });
});

describe("the slip rule", () => {
  test("holds a sample far from the others, and the person may keep it", () => {
    const s = run(start(), { type: "add", sample: ell(1) }, { type: "add", sample: ell(2) }, { type: "add", sample: scrawl() });
    expect(s.pending?.verdict).toMatchObject({ slip: true, reason: "far" });
    expect(entryOf(s).samples.length).toBe(2);
    expect(step(s, { type: "add", sample: ell(3) }).notice).toBe("Keep or drop the held sample first.");
    const kept = step(s, { type: "keepSlip" });
    expect(kept.pending).toBeUndefined();
    expect(entryOf(kept).samples.length).toBe(3);
    const dropped = step(s, { type: "dropSlip" });
    expect(dropped.pending).toBeUndefined();
    expect(entryOf(dropped).samples.length).toBe(2);
  });

  test("a normal sample passes, a different stroke count is held, and the threshold is data", () => {
    const two = run(start(), { type: "add", sample: ell(1) }, { type: "add", sample: ell(2) });
    expect(step(two, { type: "add", sample: ell(3, { lean: 14, noise: 6 }) }).pending).toBeUndefined();
    expect(step(two, { type: "add", sample: brokenEll() }).pending?.verdict).toMatchObject({ reason: "strokes", expected: 1, got: 2 });
    const loose = { ...two, rules: { ...two.rules, slipThreshold: 10 } };
    expect(step(loose, { type: "add", sample: scrawl() }).pending).toBeUndefined();
  });

  test("with fewer samples than the rule needs, nothing is judged", () => {
    expect(run(start(), { type: "add", sample: ell(1) }, { type: "add", sample: scrawl() }).pending).toBeUndefined();
  });
});

describe("accept, redo and blend", () => {
  test("accept puts the ideal in the hand, learns the slant and moves on", () => {
    const fitted = three(start());
    const s = step(fitted, { type: "accept" });
    expect(s.hand.glyphs.l).toEqual([entryOf(fitted).fitted!]);
    expect(s.hand.settings.slant).toBeGreaterThan(6.5);
    expect(s.hand.settings.slant).toBeLessThan(10);
    expect(s.index).toBe(1);
    expect(entryOf(s, "l").status).toBe("accepted");
    expect(entryOf(s, "l").previous).toEqual(BUILTIN_HAND.glyphs.l!);
  });

  test("redo after accept restores the glyph and slant the hand had", () => {
    const accepted = step(three(start()), { type: "accept" });
    const s = run(accepted, { type: "previous" }, { type: "redo" });
    expect(s.hand.glyphs.l).toEqual(BUILTIN_HAND.glyphs.l!);
    expect(s.hand.settings.slant).toBe(BUILTIN_HAND.settings.slant);
    expect(s.entries.l).toBeUndefined();
  });

  test("blend moves the ideal toward one more sample and keeps it", () => {
    const accepted = run(three(start()), { type: "accept" }, { type: "previous" });
    const before = accepted.hand.glyphs.l![0]!;
    const s = step(accepted, { type: "blend", sample: ell(4, { lean: 20 }) });
    expect(entryOf(s).samples.length).toBe(4);
    expect(s.hand.glyphs.l![0]).not.toEqual(before);
    expect(s.hand.glyphs.l![0]).toEqual(entryOf(s).fitted!);
  });

  test("skip marks the character and moves on", () => {
    const s = step(start(), { type: "skip" });
    expect(s.index).toBe(1);
    expect(entryOf(s, "l").status).toBe("skipped");
  });
});

describe("settings, tool, seed and adjustments", () => {
  test("the pen and pencil switch and a tool setting land in the hand", () => {
    const s = run(start(), { type: "tool", kind: "pencil" }, { type: "set", setting: "tool.leadSharpness", value: 0.2 });
    expect(s.hand.settings.tool).toBe("pencil");
    expect(s.hand.tools?.pencil?.leadSharpness).toBe(0.2);
  });

  test("an adjustment applies and undo takes it back", () => {
    const s = step(start(), { type: "adjust", adjustments: [{ setting: "letterGap", change: 0.05 }] });
    expect(s.hand.settings.letterGap).toBeCloseTo(0.09, 9);
    expect(step(s, { type: "undoAdjust" }).hand.settings.letterGap).toBeCloseTo(0.04, 9);
  });

  test("a new seed writes another instance", () => {
    const s = start();
    const n = step(s, { type: "newSeed" });
    expect(n.seed).not.toBe(s.seed);
    expect(write("hello", n.hand, { seed: n.seed }).strokes).not.toEqual(write("hello", s.hand, { seed: s.seed }).strokes);
  });
});

describe("saving progress", () => {
  test("a saved and loaded session goes on, and the same seed writes the same", () => {
    const s = run(three(start()), { type: "accept" }, { type: "add", sample: ell(5) }, { type: "newSeed" });
    const back = loadTrainer(saveTrainer(s));
    expect(back.hand).toEqual(s.hand);
    expect(back.entries).toEqual(s.entries);
    expect(back.index).toBe(s.index);
    expect(back.seed).toBe(s.seed);
    const text = "l il y = 2";
    expect(write(text, back.hand, { seed: back.seed })).toEqual(write(text, s.hand, { seed: s.seed }));
    const more = run(back, { type: "add", sample: ell(6) }, { type: "add", sample: ell(7) });
    expect(entryOf(more).samples.length).toBe(3);
  });

  test("a bad file is refused with the field named", () => {
    const json = JSON.parse(saveTrainer(start()));
    expect(() => loadTrainer(JSON.stringify({ ...json, seed: -1 }))).toThrow(/seed/);
    expect(() => loadTrainer(JSON.stringify({ ...json, entries: { q: { status: "collecting", samples: [] } } }))).toThrow(/not in the queue/);
    expect(() => loadTrainer("{")).toThrow(/valid JSON/);
  });
});
