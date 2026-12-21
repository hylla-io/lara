import { describe, expect, test } from "bun:test";
import { parseGraph, toJson } from "./json.ts";
import { checkGraph } from "./check.ts";
import { linearAlgebra } from "./test-fixture.ts";

describe("versioned JSON", () => {
  test("a graph survives a round trip", () => {
    const g = linearAlgebra();
    const back = parseGraph(toJson(g));
    expect(back).toEqual({ ok: true, value: g });
  });

  const cases: { name: string; text: string; message: string }[] = [
    { name: "not JSON", text: "{", message: "the text is not JSON" },
    { name: "wrong format", text: '{"format":"other","version":1}', message: '(root): format is "other", expected "karta"' },
    { name: "newer version", text: '{"format":"karta","version":2}', message: "(root): version 2 is not supported; this reader knows version 1" },
  ];
  for (const c of cases) {
    test(`refuses: ${c.name}`, () => {
      const r = parseGraph(c.text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.faults[0]!.message).toContain(c.message);
    });
  }

  test("a problem's pointer to its local text survives a round trip, and a bad one is named", () => {
    const g = linearAlgebra();
    g.problems[0]!.local = { set: "lin", key: "2001#3", file: "../sets/lin.md", line: 12, heading: "Money puzzles" };
    expect(parseGraph(toJson(g))).toEqual({ ok: true, value: g });
    const bad = JSON.parse(toJson(g)) as { problems: { local: unknown }[] };
    bad.problems[0]!.local = { set: "lin", key: "2001#3", file: "../sets/lin.md", line: "12" };
    const r = parseGraph(JSON.stringify(bad));
    expect(r.ok ? [] : r.faults.map((f) => f.message)).toEqual(['lin/p1: "line" must be a number']);
  });

  test("a problem's book item survives a round trip, and a kind the books do not print is named", () => {
    const g = linearAlgebra();
    g.problems[0]!.item = { ref: "m1#ex-3", kind: "exercise", label: "Exercise 3", where: "section 1.1", added: true, figure: true };
    expect(parseGraph(toJson(g))).toEqual({ ok: true, value: g });
    const bad = JSON.parse(toJson(g)) as { problems: { item: Record<string, unknown> }[] };
    bad.problems[0]!.item.kind = "project";
    const r = parseGraph(JSON.stringify(bad));
    expect(r.ok ? [] : r.faults.map((f) => f.message)).toEqual(['lin/p1: "kind" is "project"; allowed: example, try-it, checkpoint, exercise']);
  });

  test("an item's context (the item it continues) survives a round trip, and one that is not text is named", () => {
    const g = linearAlgebra();
    g.problems[0]!.item = { ref: "m1#ex-4", kind: "exercise", label: "Exercise 4", where: "section 1.1", context: { label: "Exercise 3", text: "An invented cart moves at $v(t)=2t$." } };
    expect(parseGraph(toJson(g))).toEqual({ ok: true, value: g });
    const bad = JSON.parse(toJson(g)) as { problems: { item: { context: Record<string, unknown> } }[] };
    bad.problems[0]!.item.context.text = 3;
    const r = parseGraph(JSON.stringify(bad));
    expect(r.ok ? [] : r.faults.map((f) => f.message)).toEqual(['lin/p1: "text" must be a string']);
    const worse = JSON.parse(toJson(g)) as { problems: { item: { context: unknown } }[] };
    worse.problems[0]!.item.context = "Exercise 3";
    const r2 = parseGraph(JSON.stringify(worse));
    expect(r2.ok ? [] : r2.faults.map((f) => f.message)).toEqual(['lin/p1: "item.context" must be an object']);
  });

  test("a source's credit survives a round trip, and a credit field that is not text is named", () => {
    const g = linearAlgebra();
    const id = g.sources[0]!.id;
    g.sources[0] = { ...g.sources[0]!, licenceName: "Made-up Licence 1.0", licenceUrl: "https://example.org/licence", url: "https://example.org/book", publisher: "Test Press", changes: "Reworded." };
    expect(parseGraph(toJson(g))).toEqual({ ok: true, value: g });
    const bad = JSON.parse(toJson(g)) as { sources: Record<string, unknown>[] };
    bad.sources[0]!.url = 3;
    const r = parseGraph(JSON.stringify(bad));
    expect(r.ok ? [] : r.faults.map((f) => f.message)).toEqual([id + ': "url" must be a string']);
  });

  test("a figure block reads back as it was; one with no file or a file that is no picture's name is refused", () => {
    const g = linearAlgebra();
    g.problems[0]!.statement = [...g.problems[0]!.statement, { kind: "figure", file: "Figure_1_2.png", alt: "A line through the origin.", caption: "The line $y=2x$.", number: "1.2" }];
    expect(parseGraph(toJson(g))).toEqual({ ok: true, value: g });
    expect(checkGraph(g)).toEqual([]);
    const shapeless = JSON.parse(toJson(g)) as { problems: { statement: Record<string, unknown>[] }[] };
    delete shapeless.problems[0]!.statement.at(-1)!.file;
    const r = parseGraph(JSON.stringify(shapeless));
    expect(r.ok ? [] : r.faults.map((f) => f.message)).toEqual([g.problems[0]!.id + ' statement[' + (g.problems[0]!.statement.length - 1) + ']: "file" must be a string']);
    for (const file of ["../secret.png", "a/b.png", "page.html", ".hidden.png", "x..png"]) {
      const h = linearAlgebra();
      h.problems[0]!.statement = [{ kind: "figure", file, alt: "" }];
      expect(checkGraph(h).map((f) => f.code)).toEqual(["bad-figure"]);
    }
  });

  test("names the item and field of a bad shape", () => {
    const g = JSON.parse(toJson(linearAlgebra())) as Record<string, unknown>;
    const concepts = g.concepts as Record<string, unknown>[];
    concepts[1]!.kind = "lemma-ish";
    (concepts[2]!.deep as Record<string, unknown>[]).push({ kind: "video" });
    delete (g.edges as Record<string, unknown>[])[0]!.assertedBy;
    const r = parseGraph(JSON.stringify(g));
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(r.faults.map((f) => f.message)).toEqual([
        'lin/span: "kind" is "lemma-ish"; allowed: definition, theorem, technique, example, notation',
        'lin/basis deep[1]: "kind" is "video"; allowed: text, list, table, steps, math, quote, scene, figure',
        'edges[0]: "assertedBy" must be a non-empty list of asserters',
      ]);
  });

  test("checks the answer shape by its kind", () => {
    const g = JSON.parse(toJson(linearAlgebra())) as { problems: { answer: unknown }[] };
    g.problems[0]!.answer = { kind: "number", value: "3", check: { method: "tolerance" } };
    const r = parseGraph(JSON.stringify({ ...g }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.faults.map((f) => f.message)).toEqual(['lin/p1: "value" must be a number']);
  });
});
