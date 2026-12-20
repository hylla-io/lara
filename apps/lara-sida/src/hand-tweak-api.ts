/**
 * "Tell the agent", the page's side of POST /api/hand/tweak: the request (the person's words, the
 * hand as the page holds it, the letter in view), the answer read as handstil tweaks the hand
 * takes, and plain words for what went wrong. A missing route (404) or no agent (503) is a normal
 * answer: the manual tools still work, and the box says so.
 */
import { checkTweaks, type Hand, type Tweak } from "handstil";
import type { CostView } from "lara-delat";
import { serverError } from "./server-words.ts";
import { asCost, costWords } from "./tutor-data.ts";

export const API_HAND_TWEAK = "/api/hand/tweak";
export const MAX_TWEAK_SAY = 1000;

export function tweakBody(say: string, hand: Hand, glyph: string | null): string {
  return JSON.stringify({ say: say.trim().slice(0, MAX_TWEAK_SAY), hand, ...(glyph !== null ? { glyph } : {}) });
}

export interface TweakReply {
  readonly tweaks: readonly Tweak[];
  readonly explain: string;
  readonly cost: CostView | null;
}

/** The answer, when every tweak in it is one this hand takes; undefined otherwise. */
export function parseTweakReply(value: unknown, hand: Hand): TweakReply | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const o = value as Record<string, unknown>;
  if (!Array.isArray(o.tweaks) || checkTweaks(hand, o.tweaks).length > 0) return undefined;
  const tweaks = (o.tweaks as Record<string, unknown>[]).map((t): Tweak => ({ glyph: typeof t.glyph === "string" ? t.glyph : null, tweak: t.tweak as Tweak["tweak"], steps: t.steps as number }));
  return { tweaks, explain: typeof o.explain === "string" ? o.explain.replace(/\s+/g, " ").trim().slice(0, 600) : "", cost: asCost(o.cost) };
}

/**
 * What one ask cost, after it: "This cost about $0.02.", and a cost under a cent said so in words ("This cost under a
 * cent."), never as $0.0040. Null when nothing was counted.
 */
export function tweakCostWords(c: CostView | null): string | null {
  return costWords(c)?.replace(/about (?:less than \$0\.01|\$0\.00\d*)/, "under a cent") ?? null;
}

/** One plain sentence for a tweak request that did not work. */
export function tweakFailure(status: number | null, body: unknown): string {
  if (status === null) return "Lära on your Mac cannot be reached right now. The tools above still work.";
  if (status === 404) return "Lära on your Mac cannot take changes in words yet. The tools above still work.";
  if (status === 503) return "No agent model is set up in Settings, so this box cannot ask one. The tools above still work.";
  if (status === 402) return "The spending limit for today is reached. Nothing was charged for this.";
  if (status === 502) return "The agent did not give a usable answer. Nothing was changed. Try other words.";
  if (status === 400 && serverError(body) === "bad-request") return "Say what to change in a few words.";
  return "That did not work. Nothing was changed.";
}
