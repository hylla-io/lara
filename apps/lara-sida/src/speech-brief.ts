/**
 * The speech line while listening, kept to one or two lines on a phone: the time, and in a few words where the voice
 * goes and about what this turn costs ("0:03 of 2:00", "to Together · about $0.0009"). The whole sentence of what is
 * sent where and the estimate (speech-data.ts goesLine and estimateLine) wait behind one tap. Pure.
 */
import { type FixerSpec, type ListenerSpec, listenerCost, turnCost } from "tal";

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

const usdWords = (usd: number): string => "$" + (usd < 0.01 ? String(Number(usd.toPrecision(2))) : usd.toFixed(usd < 1 ? 3 : 2));

/**
 * "to Together · about $0.0009": where the voice goes and about what a turn of the longest length costs, fixing
 * included ("+ fixing" when the fixer's price is not known yet). "" when nothing leaves this device (Apple
 * dictation). The cost is left out when it is free; where the words go to be fixed is in the whole line, on a tap.
 */
export function listeningBrief(listener: ListenerSpec, fixer: FixerSpec, maxSeconds: number, contextChars: number): string {
  const to = voiceShort(listener);
  if (to === "") return "";
  const cost = turnCost(listener, fixer, maxSeconds, contextChars);
  // A fixer whose price is not known yet: the listening's own estimate, "+ fixing".
  const heard = cost.usd === null ? listenerCost(listener, maxSeconds).usd : null;
  const price =
    cost.usd === null ? (heard === null ? "price not known" : "about " + usdWords(heard) + " + fixing") : cost.kind === "free" || cost.usd === 0 ? "" : cost.kind === "subscription" ? "no charge per call" : "about " + usdWords(cost.usd);
  return "to " + to + (price === "" ? "" : " · " + price);
}
