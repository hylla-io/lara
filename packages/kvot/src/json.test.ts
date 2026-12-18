import { describe, expect, test } from "bun:test";
import { doubts, withDoubt } from "./doubt.ts";
import { KVOT_JSON_VERSION, fromJson, toJson } from "./json.ts";
import { must } from "./testing.ts";
import type { MathNode } from "./tree.ts";

function marked(): MathNode {
  const tree = must("\\frac{a}{b} + 1");
  const frac = tree.items[0];
  if (frac?.kind !== "frac") throw new Error("no fraction");
  const num = withDoubt(frac.num, { doubt: 0.7, alternatives: ["\\alpha", "o"] });
  return { ...tree, items: [{ ...frac, num }, ...tree.items.slice(1)] };
}

describe("json", () => {
  test("round trip keeps the tree, ids and doubt marks", () => {
    const tree = marked();
    const data = toJson(tree);
    expect(data.version).toBe(KVOT_JSON_VERSION);
    const back = fromJson(JSON.stringify(data));
    expect(back).toEqual({ ok: true, tree });
    if (back.ok) expect(doubts(back.tree).map((d) => d.mark)).toEqual([{ doubt: 0.7, alternatives: ["\\alpha", "o"] }]);
  });

  test("toJson copies, so later edits do not leak", () => {
    const tree = must("x");
    const data = toJson(tree);
    expect(data.tree).not.toBe(tree);
    expect(data.tree).toEqual(tree);
  });

  const bad: [string, unknown, string, string][] = [
    ["not JSON", "{", "not valid JSON", "$"],
    ["wrong format", { format: "other", version: 1, tree: {} }, "expected format kvot-math", "$.format"],
    ["future version", { format: "kvot-math", version: 2, tree: {} }, "unsupported version 2", "$.version"],
    ["unknown kind", { format: "kvot-math", version: 1, tree: { kind: "row", items: [{ kind: "blob" }] } }, "unknown kind blob", "$.tree.items[0].kind"],
    ["doubt out of range", { format: "kvot-math", version: 1, tree: { kind: "ident", name: "x", mark: { doubt: 1.5 } } }, "doubt must be a number from 0 to 1", "$.tree.mark.doubt"],
    ["bad alternatives", { format: "kvot-math", version: 1, tree: { kind: "ident", name: "x", mark: { doubt: 0.1, alternatives: [1] } } }, "alternatives must be strings", "$.tree.mark.alternatives"],
    ["group body not a row", { format: "kvot-math", version: 1, tree: { kind: "group", body: { kind: "ident", name: "x" } } }, "expected a row", "$.tree.body"],
    ["bad bar role", { format: "kvot-math", version: 1, tree: { kind: "op", op: "\\mid", cls: "rel", role: "maybe" } }, "unknown role", "$.tree.role"],
    ["bad matrix env", { format: "kvot-math", version: 1, tree: { kind: "matrix", env: "tabular", rows: [] } }, "unknown env", "$.tree.env"],
  ];
  for (const [name, input, message, path] of bad) {
    test("rejects " + name, () => {
      expect(fromJson(input)).toEqual({ ok: false, message, path });
    });
  }
});

describe("doubt", () => {
  test("withDoubt clamps to 0..1 and leaves the original alone", () => {
    const x = must("x").items[0];
    if (!x) throw new Error("no x");
    expect(withDoubt(x, { doubt: 3 }).mark).toEqual({ doubt: 1 });
    expect(withDoubt(x, { doubt: -1 }).mark).toEqual({ doubt: 0 });
    expect(x.mark).toBeUndefined();
  });

  test("doubts lists marked nodes at or above a threshold", () => {
    const tree = marked();
    expect(doubts(tree, { atLeast: 0.5 })).toHaveLength(1);
    expect(doubts(tree, { atLeast: 0.8 })).toHaveLength(0);
  });
});
