import { expect, test } from "bun:test";
import { badMath, mathAsText } from "./latex.ts";

test("finds math kvot cannot read and shows it as marked text", () => {
  const blocks = [
    { kind: "math" as const, latex: "\\cos^2 t = 1 - \\sin^2 t" },
    { kind: "math" as const, latex: "\\frac{1}{" },
    { kind: "text" as const, text: "\\frac{1}{" },
  ];
  expect(badMath(blocks)).toEqual([1]);
  expect(mathAsText(blocks)[1]).toEqual({ kind: "text", text: "\\frac{1}{", unparsedMath: true });
  expect(mathAsText(blocks)[0]).toEqual(blocks[0]!);
});
