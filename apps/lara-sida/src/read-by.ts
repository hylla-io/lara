/**
 * The converted card's quiet line of who read a section: "Read by <model> · $0.0002.", with who served it kept for
 * the closed "Where it goes" under it: "Served by Wafer." The model as the reader named it, who served it, and what
 * the reading cost (the repair round counted), each only when the reading said; never guessed.
 */
import { dollars, providerWords } from "./settings-data.ts";

export function readByWords(model: string, via?: string, cost?: number): { readonly line: string; readonly route: string | null } {
  const line = "Read by " + model + (cost !== undefined ? " · " + dollars(cost) : "") + ".";
  return { line, route: via !== undefined && via.trim() !== "" ? "Served by " + providerWords(via) + "." : null };
}
