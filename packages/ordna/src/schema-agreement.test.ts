import { describe, expect, test } from "bun:test";
import { replySchema, toolDefinitions } from "./model.ts";
import { example, mutations, read, toJsonSchema } from "./spec.ts";
import { schemaAccepts } from "./test-schema.ts";
import { ACTION, ACTIONS, REPLY } from "./vocabulary.ts";

const readerAccepts = (v: unknown): boolean => {
  const problems: { path: string; reason: string }[] = [];
  read(REPLY, v, "", problems);
  return problems.length === 0;
};
const schema = replySchema();

describe("the schema and the reader come from one table and agree", () => {
  for (const [i, a] of ACTIONS.entries()) {
    const name = a.props.do.value;
    for (const form of ["min", "max"] as const) {
      const action = example(ACTION, form, i);
      test(name + " " + form + ": the example fits both", () => {
        expect((action as { do: string }).do).toBe(name);
        const reply = { actions: [action] };
        expect(schemaAccepts(schema, reply)).toBe(true);
        expect(readerAccepts(reply)).toBe(true);
      });
      test(name + " " + form + ": every one-place mutation is refused by both", () => {
        const muts = mutations(ACTION, action, "actions[0]");
        expect(muts.length).toBeGreaterThan(3);
        const disagree = muts.filter((m) => schemaAccepts(schema, { actions: [m.value] }) !== readerAccepts({ actions: [m.value] }));
        expect(disagree.map((m) => m.path + " " + m.what)).toEqual([]);
        const accepted = muts.filter((m) => readerAccepts({ actions: [m.value] }));
        expect(accepted.map((m) => m.path + " " + m.what)).toEqual([]);
      });
    }
  }

  test("the reply's own limits: no actions, too many, an unknown action", () => {
    const one = example(ACTION, "min", 0);
    for (const bad of [{ actions: [] }, { actions: Array.from({ length: 41 }, () => one) }, { actions: [{ do: "explode" }] }, { actions: [one], extra: 1 }, {}]) {
      expect(schemaAccepts(schema, bad)).toBe(false);
      expect(readerAccepts(bad)).toBe(false);
    }
  });

  test("one leniency, on purpose: the reader takes an optional field left out; the strict schema wants it as null", () => {
    const reply = { actions: [{ do: "newPage" }] };
    expect(readerAccepts(reply)).toBe(true);
    expect(schemaAccepts(schema, reply)).toBe(false);
    expect(schemaAccepts(schema, { actions: [{ do: "newPage", name: null }] })).toBe(true);
  });

  test("the schema is strict-mode ready: every object lists all its fields as required and allows no others", () => {
    const walk = (s: unknown): void => {
      if (Array.isArray(s)) return s.forEach(walk);
      if (typeof s !== "object" || s === null) return;
      const o = s as Record<string, unknown>;
      if (o.type === "object") {
        expect(o.additionalProperties).toBe(false);
        expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties as object).sort());
      }
      Object.values(o).forEach(walk);
    };
    walk(schema);
  });

  test("each tool's parameters are its action without do, and take the same values", () => {
    const tools = toolDefinitions();
    expect(tools.map((t) => t.function.name)).toEqual(ACTIONS.map((a) => a.props.do.value));
    for (const [i, t] of tools.entries()) {
      const { do: _do, ...args } = example(ACTION, "max", i) as Record<string, unknown>;
      expect(schemaAccepts(t.function.parameters, args)).toBe(true);
      expect(schemaAccepts(t.function.parameters, { ...args, do: "x" })).toBe(false);
    }
  });

  test("toJsonSchema writes only the keywords strict structured output takes", () => {
    const text = JSON.stringify(toJsonSchema(REPLY));
    for (const k of ["oneOf", "allOf", "const", "$ref", "format", "prefixItems"]) expect(text).not.toContain('"' + k + '"');
  });
});
