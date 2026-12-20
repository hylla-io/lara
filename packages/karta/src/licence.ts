import type { Graph, Licence, Problem, Source } from "./types.ts";

/**
 * Licences under which quoted text may be shared. cc-by-nc and cc-by-nc-sa allow it for
 * non-commercial use only; the -sa licences ask that adaptations keep the same licence.
 */
const SHAREABLE: ReadonlySet<Licence> = new Set<Licence>(["public-domain", "cc-by", "cc-by-sa", "cc-by-nc", "cc-by-nc-sa", "apache-2.0"]);

export function licenceAllowsRedistribution(licence: Licence): boolean {
  return SHAREABLE.has(licence);
}

/** A source may share its text only when it says so and its licence allows it. */
export function sourceMayShare(source: Source): boolean {
  return source.redistributable && licenceAllowsRedistribution(source.licence);
}

/** A problem inherits the licence of its span's source; with no span or no source it is "unknown". */
export function problemLicence(graph: Graph, problem: Problem): Licence {
  if (!problem.span) return "unknown";
  const source = graph.sources.find((s) => s.id === problem.span?.source);
  return source ? source.licence : "unknown";
}
