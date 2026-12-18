import { describe, expect, test } from "bun:test";
import { parse, parseTolerant } from "./parse.ts";
import { equalShape } from "./shape.ts";
import { bare, must } from "./testing.ts";
import type { FencedNode } from "./tree.ts";

const row = (...items: unknown[]) => ({ kind: "row", items });
const id = (name: string) => ({ kind: "ident", name });
const num = (value: string) => ({ kind: "number", value });
const op = (o: string, cls = "bin") => ({ kind: "op", op: o, cls });
const mid = (role: string) => ({ kind: "op", op: "\\mid", cls: "rel", role });
const fence = (left: string, right: string, ...items: unknown[]) => ({ kind: "fenced", left, right, sized: false, body: row(...items) });
const abs = (...items: unknown[]) => fence("|", "|", ...items);
/** An absolute value written \\lvert ... \\rvert: the tree keeps that form. */
const xabs = (...items: unknown[]) => ({ ...abs(...items), explicit: "both" });
const norm = (...items: unknown[]) => fence("\\|", "\\|", ...items);

describe("a bar is read by its place", () => {
  const cases: [string, unknown][] = [
    ["\\{ x | x > 0 \\}", row(fence("\\{", "\\}", id("x"), mid("set"), id("x"), op(">", "rel"), num("0")))],
    ["\\{ x \\mid x > 0 \\}", row(fence("\\{", "\\}", id("x"), mid("set"), id("x"), op(">", "rel"), num("0")))],
    ["\\left\\{ x \\mid x > 0 \\right\\}", row({ kind: "fenced", left: "\\{", right: "\\}", sized: true, body: row(id("x"), mid("set"), id("x"), op(">", "rel"), num("0")) })],
    ["\\{ |x| : x > 0 \\}", row(fence("\\{", "\\}", abs(id("x")), op(":", "rel"), id("x"), op(">", "rel"), num("0")))],
    ["\\{ x | |x| < 1 \\}", row(fence("\\{", "\\}", id("x"), mid("set"), abs(id("x")), op("<", "rel"), num("1")))],
    ["P(A|B)", row(id("P"), fence("(", ")", id("A"), mid("given"), id("B")))],
    ["P(A \\mid B)", row(id("P"), fence("(", ")", id("A"), mid("given"), id("B")))],
    ["E[X|Y]", row(id("E"), fence("[", "]", id("X"), mid("given"), id("Y")))],
    ["f(x|\\theta)", row(id("f"), fence("(", ")", id("x"), mid("given"), { kind: "symbol", name: "theta" }))],
    ["\\Pr(A|B)", row({ kind: "func", name: "Pr" }, fence("(", ")", id("A"), mid("given"), id("B")))],
    ["P\\left(A \\middle| B\\right)", row(id("P"), { kind: "fenced", left: "(", right: ")", sized: true, body: row(id("A"), mid("given"), id("B")) })],
    ["P(|X| < 1)", row(id("P"), fence("(", ")", abs(id("X")), op("<", "rel"), num("1")))],
    ["a | b", row(id("a"), mid("divides"), id("b"))],
    ["a \\mid b", row(id("a"), mid("divides"), id("b"))],
    ["(a|b)", row(fence("(", ")", id("a"), mid("divides"), id("b")))],
    ["a | b + |c|", row(id("a"), mid("divides"), id("b"), op("+"), abs(id("c")))],
    ["|x|", row(abs(id("x")))],
    ["\\lvert x \\rvert", row(xabs(id("x")))],
    ["\\lvert x |", row({ ...abs(id("x")), explicit: "left" })],
    ["| x \\rvert", row({ ...abs(id("x")), explicit: "right" })],
    ["\\lVert x \\rVert", row({ ...norm(id("x")), explicit: "both" })],
    ["2|x|", row(num("2"), abs(id("x")))],
    ["|x| + |y|", row(abs(id("x")), op("+"), abs(id("y")))],
    ["||x|-1|", row(abs(abs(id("x")), op("-"), num("1")))],
    ["||x||", row(norm(id("x")))],
    ["\\|x\\|", row(norm(id("x")))],
    ["||x|| + ||y||", row(norm(id("x")), op("+"), norm(id("y")))],
    ["||a| + |b||", row(abs(abs(id("a")), op("+"), abs(id("b"))))],
    ["\\lvert a \\lvert b \\rvert c \\rvert", row(xabs(id("a"), xabs(id("b")), id("c")))],
  ];
  for (const [source, expected] of cases) {
    test(source, () => {
      const r = parse(source);
      expect(r.ok ? [] : r.errors.map((e) => e.message)).toEqual([]);
      if (r.ok) expect(bare(r.tree)).toEqual(expected);
    });
  }
});

describe("a truly ambiguous run of bars", () => {
  test("|a|b|c| reads as |a| b |c| with a doubt mark naming the nested reading", () => {
    const { tree, errors } = parseTolerant("|a|b|c|");
    expect(errors).toEqual([]);
    expect(tree.items.map((n) => n.kind)).toEqual(["fenced", "ident", "fenced"]);
    const first = tree.items[0] as FencedNode;
    expect(first.mark?.doubt).toBeGreaterThan(0);
    expect(first.mark?.doubt).toBeLessThan(1);
    const alternatives = first.mark?.alternatives ?? [];
    expect(alternatives).toHaveLength(1);
    const other = must(alternatives[0] ?? "");
    expect(equalShape(other, must("\\lvert a \\lvert b \\rvert c \\rvert"))).toBe(true);
  });

  test("a clear reading carries no mark", () => {
    const { tree } = parseTolerant("|x| + |y| = 2|z|");
    expect(JSON.stringify(tree)).not.toContain("mark");
  });
});
