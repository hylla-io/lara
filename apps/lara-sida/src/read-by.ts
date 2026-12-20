/**
 * The converted card's one quiet line of who read a section and what it cost, told high: "Read by Qwen 3.8 27B · under
 * a cent." The model is said as a person reads it (never its id), the cost in plain words (never "$0.0002"); who served
 * it waits for the closed "Where it goes" under it: "Served by Wafer." Each part only when the reading said; never guessed.
 */
import { modelWords, plainCost, providerWords } from "lara-delat";

export function readByWords(model: string, via?: string, cost?: number): { readonly line: string; readonly route: string | null } {
  const line = "Read by " + modelWords(model) + (cost !== undefined ? " · " + plainCost(cost) : "") + ".";
  return { line, route: via !== undefined && via.trim() !== "" ? "Served by " + providerWords(via) + "." : null };
}
