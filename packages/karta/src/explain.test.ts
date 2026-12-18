import { describe, expect, test } from "bun:test";
import { calculus, secondCalculus } from "./calculus-fixture.ts";
import { explain } from "./explain.ts";
import { joinSameAs, merge } from "./merge.ts";
import { concept, source } from "./test-fixture.ts";
import type { Graph } from "./types.ts";

const by = { by: "person" as const, id: "reader" };
const joined = (): Graph => {
  const r = merge({ a: calculus(), b: secondCalculus(), sameAs: [{ a: "calc/derivative", b: "an/differential-quotient", assertedBy: by }] });
  if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
  return r.value;
};
const ok = <T>(r: { ok: true; value: T } | { ok: false; faults: { message: string }[] }): T => {
  if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
  return r.value;
};

describe("explain", () => {
  test("gives a lesson page everything about one concept", () => {
    const e = ok(explain(joined(), "calc/derivative", ["calc/function"]));
    expect(e.concept.id).toBe("calc/derivative");
    expect(e.concept.aliases).toEqual(["differential quotient"]);
    expect(e.concept.depths).toEqual({ one_line: "What calc/derivative is.", short: "More about it.", deep: [{ kind: "text", text: "Detail." }] });
    expect(e.prerequisites).toEqual([
      { id: "calc/function", title: "function", one_line: "What calc/function is.", mastered: true },
      { id: "calc/limit", title: "limit", one_line: "What calc/limit is.", mastered: false },
    ]);
    expect(e.ready).toBe(false);
    expect(e.unlocks.map((u) => [u.id, u.readyAfter])).toEqual([["calc/chain-rule", true], ["calc/ftc", false]]);
    expect(e.problems.map((g) => [g.difficulty, g.problems.map((p) => p.id)])).toEqual([[2, ["calc/p-deriv"]], [4, ["calc/p-deriv-hard"]]]);
    expect(e.sources.map((s) => [s.sourceId, s.source?.title, s.spans.length])).toEqual([["calc", "Book calc", 1], ["an", "Book an", 1]]);
    expect(e.otherBooks.map((o) => [o.id, o.title, o.sources.map((s) => s.sourceId)])).toEqual([["an/differential-quotient", "differential quotient", ["an"]]]);
  });

  test("a concept is ready when every prerequisite is mastered, and an unlock is ready after it", () => {
    const e = ok(explain(calculus(), "calc/derivative", ["calc/function", "calc/limit", "calc/integral"]));
    expect(e.ready).toBe(true);
    expect(e.unlocks.every((u) => u.readyAfter)).toBe(true);
    expect(e.otherBooks).toEqual([]);
  });

  test("a nested join lists every original once, never the concept itself", () => {
    const g = joined();
    g.sources.push(source("third"));
    g.concepts.push(concept("third/slope", "third", { title: "slope of tangent" }));
    const again = ok(joinSameAs(g, [{ a: "calc/derivative", b: "third/slope", assertedBy: by }]));
    expect(ok(explain(again, "calc/derivative")).otherBooks.map((o) => o.id)).toEqual(["an/differential-quotient", "third/slope"]);
  });

  test("refuses an unknown concept", () => {
    const r = explain(calculus(), "calc/nope");
    expect(r.ok ? [] : r.faults.map((f) => f.code)).toEqual(["dangling-id"]);
  });
});
