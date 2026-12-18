import { describe, expect, test } from "bun:test";
import { checkJson, type JsonSchema } from "./schema.ts";

const person: JsonSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    age: { type: "integer" },
    tags: { type: "array", items: { type: "string", enum: ["a", "b"] } },
    note: { type: ["string", "null"] },
  },
  required: ["name"],
  additionalProperties: false,
};

describe("checkJson", () => {
  const cases: { name: string; value: unknown; problems: string[] }[] = [
    { name: "fits", value: { name: "x", age: 3, tags: ["a"], note: null }, problems: [] },
    { name: "missing required", value: { age: 3 }, problems: ['$: missing required property "name"'] },
    { name: "wrong type", value: { name: 1 }, problems: ["$.name: expected string, got number"] },
    { name: "integer vs float", value: { name: "x", age: 1.5 }, problems: ["$.age: expected integer, got number"] },
    { name: "bad enum in items", value: { name: "x", tags: ["a", "c"] }, problems: ["$.tags[1]: not one of the allowed values"] },
    { name: "extra property", value: { name: "x", z: 1 }, problems: ['$: unexpected property "z"'] },
    { name: "array is not object", value: [], problems: ["$: expected object, got array"] },
    { name: "null is not object", value: null, problems: ["$: expected object, got null"] },
  ];
  for (const c of cases) {
    test(c.name, () => expect(checkJson(person, c.value)).toEqual(c.problems));
  }
});
