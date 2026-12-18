/**
 * Node ids for animation. Every node gets an id unique to its formula; carryIds gives a rewritten formula the ids
 * of the subterms that survive the rewrite, so morph can glide them.
 */
import { equalShape, type MathNode } from "kvot";

type Plain = Record<string, unknown>;

const isNode = (v: unknown): v is MathNode =>
  typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as Plain)["kind"] === "string";

/** A copy of the node with each node's id set by name(node, path); other fields are copied as they are. */
function renameAll(node: MathNode, path: string, name: (n: MathNode, path: string) => string): MathNode {
  const out: Plain = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "id") continue;
    out[key] = copyValue(value, path + "." + key, name);
  }
  out["id"] = name(node, path);
  return out as unknown as MathNode;
}

function copyValue(value: unknown, path: string, name: (n: MathNode, path: string) => string): unknown {
  if (Array.isArray(value)) return value.map((v, i) => copyValue(v, path + "." + i, name));
  if (isNode(value)) return renameAll(value, path, name);
  return value;
}

/** Every node gets the id prefix + its path; a prefix per formula keeps ids apart across formulas. */
export function withIds(tree: MathNode, prefix: string): MathNode {
  return renameAll(tree, "", (_n, path) => prefix + (path === "" ? "/" : path));
}

/** Child nodes in field order, nested arrays flattened. */
function childNodes(node: MathNode): MathNode[] {
  const out: MathNode[] = [];
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (isNode(v)) out.push(v);
  };
  for (const [key, value] of Object.entries(node)) if (key !== "id") visit(value);
  return out;
}

/** Nodes in pre-order: a parent before its children, children left to right. */
export function preorder(tree: MathNode): MathNode[] {
  const out: MathNode[] = [];
  const visit = (n: MathNode): void => {
    out.push(n);
    childNodes(n).forEach(visit);
  };
  visit(tree);
  return out;
}

/** For every node id, the ids of its whole subtree, itself included. */
export function subtreeIds(tree: MathNode): ReadonlyMap<string, ReadonlySet<string>> {
  const map = new Map<string, Set<string>>();
  const visit = (n: MathNode): Set<string> => {
    const own = new Set<string>(n.id === undefined ? [] : [n.id]);
    for (const c of childNodes(n)) for (const id of visit(c)) own.add(id);
    if (n.id !== undefined) map.set(n.id, own);
    return own;
  };
  visit(tree);
  return map;
}

/**
 * The tree to, with ids carried over from the tree from: each subterm of to that has the same shape as a subterm
 * of from (kvot's equalShape) takes that subterm's ids, largest subterms first, each subterm of from used once.
 * The rest get fresh ids under prefix. from should already have ids (see withIds).
 */
export function carryIds(from: MathNode, to: MathNode, prefix: string): MathNode {
  const candidates = preorder(from).filter((n) => n.kind !== "space");
  const ids = subtreeIds(from);
  const used = new Set<string>();
  const free = (n: MathNode): boolean => {
    const all = n.id === undefined ? undefined : ids.get(n.id);
    return all !== undefined && ![...all].some((id) => used.has(id));
  };
  const take = (n: MathNode): MathNode | undefined => {
    if (n.kind === "space") return undefined;
    const hit = candidates.find((c) => c.kind === n.kind && free(c) && equalShape(c, n));
    if (hit === undefined || hit.id === undefined) return undefined;
    for (const id of ids.get(hit.id) ?? []) used.add(id);
    return parallelIds(hit, n) ?? hit;
  };
  const visit = (n: MathNode, path: string): MathNode => {
    const hit = take(n);
    if (hit !== undefined) return hit;
    const out: Plain = {};
    for (const [key, value] of Object.entries(n)) {
      if (key === "id") continue;
      out[key] = mapNodes(value, path + "." + key, visit);
    }
    out["id"] = prefix + (path === "" ? "/" : path);
    return out as unknown as MathNode;
  };
  return visit(to, "");
}

function mapNodes(value: unknown, path: string, f: (n: MathNode, path: string) => MathNode): unknown {
  if (Array.isArray(value)) return value.map((v, i) => mapNodes(v, path + "." + i, f));
  if (isNode(value)) return f(value, path);
  return value;
}

/** dst with the ids of src copied node for node, or undefined when their fields do not line up one to one. */
function parallelIds(src: MathNode, dst: MathNode): MathNode | undefined {
  if (src.kind !== dst.kind || src.id === undefined) return undefined;
  const out: Plain = {};
  for (const [key, value] of Object.entries(dst)) {
    if (key === "id") continue;
    const copied = parallelValue((src as unknown as Plain)[key], value);
    if (copied === FAIL) return undefined;
    out[key] = copied;
  }
  out["id"] = src.id;
  return out as unknown as MathNode;
}

const FAIL = Symbol("fail");

function parallelValue(src: unknown, dst: unknown): unknown {
  if (Array.isArray(dst)) {
    if (!Array.isArray(src) || src.length !== dst.length) return FAIL;
    const out: unknown[] = [];
    for (let i = 0; i < dst.length; i += 1) {
      const v = parallelValue(src[i], dst[i]);
      if (v === FAIL) return FAIL;
      out.push(v);
    }
    return out;
  }
  if (isNode(dst)) return isNode(src) ? parallelIds(src, dst) ?? FAIL : FAIL;
  return dst;
}
