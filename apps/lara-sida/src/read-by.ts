/**
 * The converted card's quiet line of who read a section: "Read by <model> via <provider> · $0.0002." The model as
 * the reader named it, who served it, and what the reading cost (the repair round counted), each only when the
 * reading said; never guessed.
 */
import { dollars } from "./settings-data.ts";

export function readByWords(model: string, via?: string, cost?: number): string {
  return "Read by " + model + (via !== undefined && via !== "" ? " via " + via : "") + (cost !== undefined ? " · " + dollars(cost) : "") + ".";
}
