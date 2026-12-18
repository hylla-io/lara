import { expect, test } from "bun:test";
import { parse, type MathNode } from "kvot";
import { carryIds, preorder, subtreeIds, withIds } from "./ids.ts";

const tree = (tex: string): MathNode => {
  const r = parse(tex);
  if (!r.ok) throw new Error(r.error.message);
  return r.tree;
};
const idOf = (t: MathNode, pick: (n: MathNode) => boolean): string[] => preorder(t).filter(pick).map((n) => n.id ?? "");

test("withIds gives every node a unique id under the prefix", () => {
  const t = withIds(tree("x^2 + 2x + 1"), "a");
  const ids = preorder(t).map((n) => n.id);
  expect(ids.every((id) => id?.startsWith("a"))).toBe(true);
  expect(new Set(ids).size).toBe(ids.length);
});

test("subtreeIds holds a node and everything under it", () => {
  const t = withIds(tree("(x+1)^2"), "b");
  const fenced = idOf(t, (n) => n.kind === "fenced")[0] ?? "";
  const xs = idOf(t, (n) => n.kind === "ident");
  expect(subtreeIds(t).get(fenced)?.has(xs[0] ?? "?")).toBe(true);
});

test("carryIds keeps the ids of subterms that survive a rewrite", () => {
  const from = withIds(tree("x^2 + 2x + 1"), "a");
  const to = carryIds(from, tree("(x+1)^2"), "b");
  const fromX = idOf(from, (n) => n.kind === "ident");
  const toX = idOf(to, (n) => n.kind === "ident");
  expect(toX).toEqual([fromX[0] ?? "?"]);
  const fromNums = preorder(from).filter((n) => n.kind === "number").map((n) => [n.kind === "number" ? n.value : "", n.id]);
  const toNums = preorder(to).filter((n) => n.kind === "number").map((n) => [n.kind === "number" ? n.value : "", n.id]);
  // the exponent 2 keeps the exponent's id, and the 1 keeps the 1's
  expect(toNums).toEqual([fromNums.find((p) => p[0] === "1") ?? [], fromNums.find((p) => p[0] === "2") ?? []]);
  const fresh = idOf(to, (n) => n.kind === "fenced");
  expect(fresh[0]?.startsWith("b")).toBe(true);
});

test("a whole surviving subterm keeps its ids, and each subterm of from is used once", () => {
  const from = withIds(tree("\\frac{a}{b} + c"), "a");
  const to = carryIds(from, tree("c + \\frac{a}{b} + c"), "b");
  const fracFrom = idOf(from, (n) => n.kind === "frac");
  expect(idOf(to, (n) => n.kind === "frac")).toEqual(fracFrom);
  const cs = preorder(to).filter((n) => n.kind === "ident" && n.name === "c").map((n) => n.id ?? "");
  expect(cs.filter((id) => id.startsWith("a")).length).toBe(1);
  expect(cs.filter((id) => id.startsWith("b")).length).toBe(1);
});
