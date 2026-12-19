import { expect, test } from "bun:test";
import { nameForms } from "./explainer.ts";

test("a name's forms: case, punctuation and a leading article left out; singular and plural both", () => {
  const cases: [string, string[]][] = [
    ["span", ["span", "spans"]],
    ["Spans", ["spans", "span"]],
    ["The basis", ["basis", "bases"]],
    ["matrices", ["matrices", "matrix"]],
    ["Linear map.", ["linear map", "linear maps"]],
    ["eigenvalues", ["eigenvalues", "eigenvalue"]],
    ["series", ["series", "sery"]],
    ["", []],
  ];
  for (const [name, forms] of cases) expect({ name, forms: nameForms(name).sort() }).toEqual({ name, forms: [...forms].sort() });
});
