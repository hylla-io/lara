import { expect, test } from "bun:test";
import { applyAdjustments, BUILTIN_HAND } from "handstil";
import { accepted, adjustmentWords, adviceState, previewNames, previewPair, previewText, refusedOnApply, rejected, undone } from "./advice.ts";

const plain = (adjustments: readonly Parameters<typeof adjustmentWords>[0][]) => adjustments.map((adjustment) => ({ adjustment, why: "" }));

test("each adjustment in plain words", () => {
  const cases: Array<[Parameters<typeof adjustmentWords>[0], string]> = [
    [{ glyph: "y", setting: "tail", change: 0.8 }, "For “y”: make the tail below the baseline 20% shorter."],
    [{ glyph: "a", setting: "spread", change: 0.5 }, "For “a”: let it vary 50% less."],
    [{ glyph: "a", setting: "slant", change: -3 }, "For “a”: lean it back 3 degrees."],
    [{ setting: "slant", change: -2 }, "Slant: 2 degrees less."],
    [{ setting: "jitter.starts", change: 0.01 }, "Jitter of starts: 0.01 em more."],
    [{ setting: "nonsense", change: 1 }, "Change “nonsense” by 1."],
    [{ glyph: "a", setting: "nonsense", change: 2 }, "For “a”: change “nonsense” by 2."],
  ];
  for (const [a, want] of cases) expect(adjustmentWords(a)).toBe(want);
});

test("a proposal the hand cannot take is refused with its reason; the rest wait for the person", () => {
  const s = adviceState({ proposals: plain([{ glyph: "y", setting: "tail", change: 0.8 }, { glyph: "a", setting: "tail", change: 0.8 }, { setting: "slant", change: 99 }]), explain: "e", hand: BUILTIN_HAND });
  expect(s.items.map((i) => i.status)).toEqual(["proposed", "refused", "refused"]);
  expect(s.items[1]!.problem).toContain("below the baseline");
});

test("accept, reject and the one undo", () => {
  let s = adviceState({ proposals: plain([{ glyph: "y", setting: "tail", change: 0.8 }, { setting: "slant", change: 1 }]), explain: "", hand: BUILTIN_HAND });
  s = accepted(s, 0);
  s = rejected(s, 1);
  expect(s.items.map((i) => i.status)).toEqual(["accepted", "rejected"]);
  expect(s.lastAccepted).toBe(0);
  expect(accepted(s, 1)).toBe(s);
  s = undone(s);
  expect(s.items[0]!.status).toBe("proposed");
  expect(s.lastAccepted).toBeNull();
  expect(undone(s)).toBe(s);
  expect(refusedOnApply(s, 0, "no").items[0]).toMatchObject({ status: "refused", problem: "no" });
});

test("the preview writes the same words before and after, and only the change differs", () => {
  expect(previewText({ glyph: "y", setting: "tail", change: 0.8 })).toBe("y yy y");
  const pair = previewPair(BUILTIN_HAND, { glyph: "y", setting: "tail", change: 0.5 }, 9);
  if ("problem" in pair) throw new Error(pair.problem);
  const low = (w: typeof pair.before): number => Math.max(...w.strokes.flatMap((s) => s.samples.map((q) => q.y)));
  expect(low(pair.after)).toBeLessThan(low(pair.before));
  const same = previewPair(applyAdjustments(BUILTIN_HAND, []).hand, { setting: "slant", change: 0 }, 9);
  if ("problem" in same) throw new Error(same.problem);
  expect(JSON.stringify(same.after.strokes)).toBe(JSON.stringify(same.before.strokes));
  expect(previewPair(BUILTIN_HAND, { glyph: "a", setting: "tail", change: 0.5 }, 1)).toHaveProperty("problem");
});

test("each item keeps the agent's reason beside its own words", () => {
  const s = adviceState({ proposals: [{ adjustment: { glyph: "y", setting: "tail", change: 0.8 }, why: "The tail reaches the next line." }], explain: "", hand: BUILTIN_HAND });
  expect(s.items[0]).toMatchObject({ why: "The tail reaches the next line.", status: "proposed" });
});

test("the before and after previews are named by what changed", () => {
  const names = (a: Parameters<typeof adjustmentWords>[0]) => previewNames(BUILTIN_HAND, applyAdjustments(BUILTIN_HAND, [a]).hand, a);
  expect(names({ glyph: "y", setting: "tail", change: 0.8 })).toEqual({ before: "The letter y before: tail 1.0", after: "The letter y after: tail 0.8" });
  expect(names({ glyph: "a", setting: "slant", change: -3 })).toEqual({ before: "The letter a before: slant 0.0", after: "The letter a after: slant -3.0" });
  const slant = BUILTIN_HAND.settings.slant;
  expect(names({ setting: "slant", change: 2 })).toEqual({ before: "Your hand before: slant " + (slant).toFixed(1), after: "Your hand after: slant " + (slant + 2).toFixed(1) });
  const v = names({ glyph: "a", setting: "variation.starts", change: 0.5 });
  expect(v.after).toBe("The letter a after: variation.starts " + (Number(v.before.split(" ").at(-1)) + 0.5).toFixed(1));
  const pair = previewPair(BUILTIN_HAND, { glyph: "y", setting: "tail", change: 0.8 }, 9);
  if ("problem" in pair) throw new Error(pair.problem);
  expect(pair.names.after).toBe("The letter y after: tail 0.8");
});
