/** Test helpers: not part of the public surface. */
import { parse } from "./parse.ts";
import type { MathNode, RowNode } from "./tree.ts";

/** The tree without ids and error offsets, for comparing structure in tests. */
export function bare(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(bare);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (k !== "id") out[k] = bare(v);
  return out;
}

/** Parse strictly or throw with the parser's message. */
export function must(source: string): RowNode {
  const r = parse(source);
  if (!r.ok) throw new Error(r.error.message + " at " + r.error.start + " in " + source);
  return r.tree;
}

export function ids(node: MathNode): string[] {
  const out: string[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (typeof v === "object" && v !== null) {
      const id = (v as { id?: unknown }).id;
      if (typeof id === "string") out.push(id);
      Object.values(v).forEach(visit);
    }
  };
  visit(node);
  return out;
}
