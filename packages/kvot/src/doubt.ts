/** Doubt marks: how a handwriting reader says what it is unsure of. */
import { childrenOf, type DoubtMark, type MathNode } from "./tree.ts";

/** A copy of the node carrying the mark; doubt is clamped to 0..1. */
export function withDoubt<N extends MathNode>(node: N, mark: DoubtMark): N {
  const doubt = Math.min(1, Math.max(0, mark.doubt));
  return { ...node, mark: { doubt, ...(mark.alternatives ? { alternatives: [...mark.alternatives] } : {}) } };
}

export interface DoubtEntry {
  readonly node: MathNode;
  readonly mark: DoubtMark;
}

/** Every marked node in reading order, at or above a threshold. */
export function doubts(tree: MathNode, options: { readonly atLeast?: number } = {}): DoubtEntry[] {
  const atLeast = options.atLeast ?? 0;
  const out: DoubtEntry[] = [];
  const visit = (node: MathNode): void => {
    if (node.mark && node.mark.doubt >= atLeast) out.push({ node, mark: node.mark });
    childrenOf(node).forEach(visit);
  };
  visit(tree);
  return out;
}
