/** Structural equality: ids, doubt marks, spacing and redundant braces do not count. */
import type { MathNode } from "./tree.ts";

/** explicit is how a bar was written, not what it means: serialise may write a plain bar explicitly to keep its reading. */
const IGNORED_KEYS = new Set(["id", "mark", "start", "end", "explicit"]);

/** The node with groups spliced into their rows, spaces dropped and one-item rows collapsed. */
function normal(node: MathNode): unknown {
  if (node.kind === "row" || node.kind === "group") {
    const items = flatItems(node.kind === "row" ? node.items : node.body.items);
    return items.length === 1 ? items[0] : { kind: "row", items };
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (IGNORED_KEYS.has(key)) continue;
    out[key] = normalValue(value);
  }
  return out;
}

function flatItems(items: readonly MathNode[]): unknown[] {
  const out: unknown[] = [];
  for (const item of items) {
    if (item.kind === "space") continue;
    const n = normal(item);
    if (isRow(n)) out.push(...n.items);
    else out.push(n);
  }
  return out;
}

const isRow = (v: unknown): v is { kind: "row"; items: unknown[] } =>
  typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "row";

function normalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalValue);
  if (typeof value === "object" && value !== null && "kind" in value) return normal(value as MathNode);
  return value;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return deepEqual(ka, kb) && ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** True when two trees have the same structure. */
export function equalShape(a: MathNode, b: MathNode): boolean {
  return deepEqual(normal(a), normal(b));
}
