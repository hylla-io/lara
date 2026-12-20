/**
 * The speech line while listening, kept to one or two lines on a phone: the time, and in a few words where the voice
 * goes and about what this turn costs ("0:03 of 2:00", "to Together · about $0.0009"). The whole sentence of what is
 * sent where and the estimate (speech-data.ts goesLine and estimateLine) wait behind one tap. Pure.
 */
import { APPLE_DICTATION, type CostPart, type FixerSpec, type ListenerSpec, listenerCost, turnCost } from "tal";

/** m:ss, as tal's mic says the time. */
export const clockWords = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

/** "Listening 0:03 of 2:00." */
export const listeningWords = (elapsedMs: number, maxSeconds: number): string => "Listening " + clockWords(elapsedMs) + " of " + clockWords(maxSeconds * 1000) + ".";

/** Where the voice goes, in one or two words: the company that listens. */
export function voiceShort(listener: ListenerSpec): string {
  const host = listener.endpoint?.host;
  if (host === undefined) return "";
  return host === "openrouter.ai" ? "Together" : host === "api.openai.com" ? "OpenAI" : host;
}

/** A cost as a person says it: "free", "under a cent", "about $0.03". Never "$0.0000". */
export const centsWords = (usd: number): string => (usd <= 0 ? "free" : usd < 0.01 ? "under a cent" : "about $" + usd.toFixed(2));

/**
 * "to Together · under a cent": where the voice goes and about what a turn of the longest length costs, fixing
 * included (", plus fixing" when the fixer's price is not known yet). "" when nothing leaves this device (Apple
 * dictation). The cost is left out when it is free; where the words go to be fixed is in the whole line, on a tap.
 */
export function listeningBrief(listener: ListenerSpec, fixer: FixerSpec, maxSeconds: number, contextChars: number): string {
  const to = voiceShort(listener);
  if (to === "") return "";
  const cost = turnCost(listener, fixer, maxSeconds, contextChars);
  // A fixer whose price is not known yet: the listening's own estimate, ", plus fixing".
  const heard = cost.usd === null ? listenerCost(listener, maxSeconds).usd : null;
  const price =
    cost.usd === null ? (heard === null ? "price not known" : centsWords(heard) + ", plus fixing") : cost.kind === "free" || cost.usd === 0 ? "" : cost.kind === "subscription" ? "no charge per call" : centsWords(cost.usd);
  return "to " + to + (price === "" ? "" : " · " + price);
}

/**
 * With no microphone, while the keyboard's dictation types: who fixes the words and about what that costs, as one
 * quiet tap ("fixed by DeepSeek V4.1 Flash · price not known"); the whole line waits behind it. "" when nothing is fixed.
 */
export function dictateBrief(fixerName: string, fixer: FixerSpec, maxSeconds: number, contextChars: number): string {
  if (fixerName === "") return "";
  const cost = turnCost(APPLE_DICTATION, fixer, maxSeconds, contextChars);
  const price = cost.usd === null ? "price not known" : cost.kind === "subscription" ? "no charge per call" : cost.kind === "free" || cost.usd === 0 ? "" : centsWords(cost.usd);
  return "fixed by " + fixerName + (price === "" ? "" : " · " + price);
}

/** What a finished turn cost, said once in plain words: "Under a cent.", "Free.", "Cost not known."; "" when nothing was charged or known. */
export function doneCostWords(parts: readonly CostPart[]): string {
  if (parts.length === 0) return "";
  if (parts.some((c) => c.usd === null)) return "Cost not known.";
  const usd = parts.reduce((n, c) => n + (c.usd ?? 0), 0);
  if (usd === 0) return parts.some((c) => c.kind === "subscription") ? "No charge (subscription)." : "Free.";
  const w = centsWords(usd);
  return w.charAt(0).toUpperCase() + w.slice(1) + ".";
}
