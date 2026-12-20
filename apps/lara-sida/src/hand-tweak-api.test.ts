import { expect, test } from "bun:test";
import { BUILTIN_HAND } from "handstil";
import { parseTweakReply, tweakBody, tweakFailure } from "./hand-tweak-api.ts";

test("the request carries the words, the hand and the letter in view", () => {
  const b = JSON.parse(tweakBody("  more space  ", BUILTIN_HAND, "a")) as Record<string, unknown>;
  expect(b.say).toBe("more space");
  expect(b.glyph).toBe("a");
  expect((b.hand as { format: string }).format).toBe("handstil.hand");
  expect("glyph" in (JSON.parse(tweakBody("x", BUILTIN_HAND, null)) as object)).toBe(false);
});

test("an answer is read only when the hand takes every tweak in it", () => {
  const ok = parseTweakReply({ tweaks: [{ glyph: "a", tweak: "rounder", steps: 1 }], explain: "Rounder a.", cost: { usd: 0.01, calls: 1, unknownCalls: 0, kind: "reported" } }, BUILTIN_HAND);
  expect(ok).toEqual({ tweaks: [{ glyph: "a", tweak: "rounder", steps: 1 }], explain: "Rounder a.", cost: { usd: 0.01, calls: 1, unknownCalls: 0, kind: "reported" } });
  expect(parseTweakReply({ tweaks: [{ glyph: "a", tweak: "bolder", steps: 1 }], explain: "" }, BUILTIN_HAND)).toBeUndefined();
  expect(parseTweakReply({ tweaks: [], explain: "Nothing to change." }, BUILTIN_HAND)?.cost).toBeNull();
  expect(parseTweakReply(null, BUILTIN_HAND)).toBeUndefined();
});

test("each failure in one plain sentence; with no agent, the tools still work", () => {
  expect(tweakFailure(503, null)).toContain("The tools above still work.");
  expect(tweakFailure(404, null)).toContain("The tools above still work.");
  expect(tweakFailure(null, null)).toContain("cannot be reached");
  expect(tweakFailure(402, null)).toContain("spending limit");
  expect(tweakFailure(502, null)).toContain("Nothing was changed");
  expect(tweakFailure(400, { error: "bad-request", message: "say" })).toBe("Say what to change in a few words.");
});

test("the cost after an ask: cents as cents, less than a cent in words, never four decimals", async () => {
  const { tweakCostWords } = await import("./hand-tweak-api.ts");
  const c = (usd: number | null) => ({ usd, calls: 1, unknownCalls: 0, kind: "reported" as const });
  expect(tweakCostWords(c(0.0123))).toBe("This cost about $0.01.");
  expect(tweakCostWords(c(0.004))).toBe("This cost under a cent.");
  expect(tweakCostWords(c(0.004))).not.toMatch(/\$0\.0/);
  expect(tweakCostWords(null)).toBeNull();
});
