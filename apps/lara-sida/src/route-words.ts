/**
 * A line that says where something goes, told high first: the model in the line, the route (OpenRouter, the
 * companies that serve it) kept for a closed "Where it goes" under it. Pure.
 */

export interface RouteApart {
  /** The line without its route: "… goes to Qwen 3.8 27B. Your ink stays." */
  readonly head: string;
  /** The route as its own sentence, "Through OpenRouter, on Wafer and Together."; null when the line names none. */
  readonly route: string | null;
}

/**
 * Splits a line where its route starts, at " through …" or ", on …", up to the end of that sentence:
 * "… goes to Qwen 3.8 27B through OpenRouter, on Wafer. Your ink stays." is "… goes to Qwen 3.8 27B. Your ink stays."
 * with "Through OpenRouter, on Wafer." A line with no route is kept whole.
 */
export function routeApart(line: string): RouteApart {
  const m = /,? through |, on (?=\p{Lu})/u.exec(line);
  if (m === null) return { head: line, route: null };
  const rest = line.slice(m.index + m[0].length);
  const stop = rest.search(/\.(\s|$)/u);
  const words = (stop < 0 ? rest : rest.slice(0, stop)).trim();
  if (words === "") return { head: line, route: null };
  const lead = m[0].includes("through") ? "Through " : "On ";
  const after = stop < 0 ? "." : rest.slice(stop);
  return { head: line.slice(0, m.index) + after, route: lead + words + "." };
}
