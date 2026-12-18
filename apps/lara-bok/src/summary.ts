import type { Graph } from "karta";

/** Default size bound of the running summary, in characters. */
export const DEFAULT_SUMMARY_CHARS = 3000;

/**
 * The concepts so far, for the next window, within maxChars. Each concept as
 * "title (kind): one_line" when all fit; else titles only; else the newest titles that fit.
 */
export function runningSummary(graph: Graph, maxChars: number = DEFAULT_SUMMARY_CHARS): string {
  const full = graph.concepts.map((c) => `- ${c.title} (${c.kind}): ${c.one_line}`).join("\n");
  if (full.length <= maxChars) return full;
  const titles = graph.concepts.map((c) => c.title);
  const kept: string[] = [];
  let size = 0;
  for (let i = titles.length - 1; i >= 0; i--) {
    const add = titles[i]!.length + (kept.length > 0 ? 2 : 0);
    if (size + add > maxChars) break;
    kept.unshift(titles[i]!);
    size += add;
  }
  return kept.join("; ");
}
