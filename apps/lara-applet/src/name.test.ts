import { expect, test } from "bun:test";
import { nameProblem } from "./name.ts";

test("the name rule: a lower-case letter, then up to 31 of a-z, 0-9 or -", () => {
  const cases: [string, boolean][] = [
    ["lara", true],
    ["a", true],
    ["a-1", true],
    ["a" + "b".repeat(31), true],
    ["a" + "b".repeat(32), false],
    ["", false],
    ["1lara", false],
    ["-lara", false],
    ["Lara", false],
    ["la_ra", false],
    ["la ra", false],
    ["lära", false],
  ];
  for (const [name, ok] of cases) expect({ name, ok: nameProblem(name) === null }).toEqual({ name, ok });
});
